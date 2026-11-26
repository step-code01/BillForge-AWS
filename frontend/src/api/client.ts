export interface AuthUser {
  email: string;
  role: "Admin" | "Auditor" | string;
  groups: string[];
}

export interface BatchRecord {
  batch_id: string;
  filename: string;
  s3_key: string;
  status: "PENDING_UPLOAD" | "PROCESSING" | "COMPLETED" | "COMPLETED_WITH_ERRORS" | "FAILED";
  total_count: number;
  completed_count: number;
  failed_count: number;
  error_count: number;
  total_billed: string;
  total_render_ms: number;
  auto_email?: boolean;
  mailing_list?: string[];
  errors?: Array<{ row: number; error: string }>;
  created_at: string;
}

export interface InvoiceRecord {
  invoice_id: string;
  batch_id: string;
  invoice_number: string;
  issue_date: string;
  due_date: string;
  seller_name: string;
  seller_gstin: string;
  buyer_name: string;
  buyer_email: string;
  buyer_gstin: string;
  buyer_address: string;
  item_description: string;
  hsn_sac: string;
  quantity: string;
  unit_price: string;
  tax_type: "INTRA" | "INTER";
  gst_rate: string;
  cgst_amount: string;
  sgst_amount: string;
  igst_amount: string;
  subtotal: string;
  tax_amount: string;
  total_amount: string;
  currency: string;
  status: "QUEUED" | "COMPLETED" | "FAILED" | "REVOKED";
  email_status?: "NOT_SENT" | "SENT" | "SIMULATED" | "FAILED";
  s3_key?: string;
  pdf_sha256?: string;
  render_ms?: number;
  generated_at?: string;
  revoked_at?: string;
  revoke_reason?: string;
  error_message?: string;
  verification_sig?: string;
  verification_sig_prefix?: string;
}

export interface EmailLogRecord {
  log_id: string;
  batch_id: string;
  invoice_id: string;
  recipient: string;
  kind: "INVOICE_PDF" | "BATCH_DIGEST";
  subject: string;
  status: "SENT" | "SIMULATED" | "FAILED";
  detail: string;
  sent_at: string;
}

export interface UploadUrlResponse {
  batch_id: string;
  filename: string;
  s3_key: string;
  upload_url: string;
  auto_email: boolean;
  mailing_list: string[];
  expires_in: number;
}

export interface VerifyResponse {
  status: "VERIFIED" | "TAMPERED" | "NOT_FOUND" | "REVOKED";
  verified: boolean;
  invoice_id: string;
  message: string;
  invoice?: InvoiceRecord;
}

const API_BASE = (import.meta.env.VITE_API_BASE_URL || "http://localhost:8000").replace(
  /\/+$/,
  "",
);

const AUTH_TOKEN_KEY = "billforge-auth-token";

export function getAuthToken(): string {
  try {
    return localStorage.getItem(AUTH_TOKEN_KEY) || "";
  } catch {
    return "";
  }
}

export function setAuthToken(token: string): void {
  try {
    localStorage.setItem(AUTH_TOKEN_KEY, token);
  } catch {
    // Ignore storage errors
  }
}

export function clearAuthToken(): void {
  try {
    localStorage.removeItem(AUTH_TOKEN_KEY);
  } catch {
    // Ignore storage errors
  }
}

async function apiJson<T>(path: string, init?: RequestInit): Promise<T> {
  const token = getAuthToken();
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    ...(init?.headers as Record<string, string> | undefined),
  };
  if (token && !headers.Authorization && !headers.authorization) {
    headers.Authorization = `Bearer ${token}`;
  }

  const res = await fetch(`${API_BASE}${path}`, {
    ...init,
    headers,
  });

  if (res.status === 401 && path !== "/api/auth/login") {
    clearAuthToken();
    window.dispatchEvent(new Event("billforge:auth-expired"));
  }

  const data = await res.json();
  if (!res.ok && res.status !== 404) {
    throw new Error(data.error || data.message || `Request failed (${res.status})`);
  }
  return data as T;
}

export async function getHealth(): Promise<{
  status: string;
  mode: string;
  ses_configured?: boolean;
  auth_provider?: string;
}> {
  return apiJson("/api/health");
}

export async function loginApi(
  email: string,
  password: string,
): Promise<{ token: string; user: AuthUser; auth_provider: string }> {
  const res = await apiJson<{ token: string; user: AuthUser; auth_provider: string }>(
    "/api/auth/login",
    {
      method: "POST",
      body: JSON.stringify({ email, password }),
    },
  );
  setAuthToken(res.token);
  return res;
}

export async function getCurrentUser(): Promise<{ user: AuthUser; auth_provider: string }> {
  return apiJson("/api/auth/me");
}

export async function requestUploadUrl(
  filename: string,
  options?: { auto_email?: boolean; mailing_list?: string },
): Promise<UploadUrlResponse> {
  return apiJson("/api/batches/upload-url", {
    method: "POST",
    body: JSON.stringify({
      filename,
      auto_email: Boolean(options?.auto_email),
      mailing_list: options?.mailing_list || "",
    }),
  });
}

export async function uploadCsvToPresignedUrl(
  uploadUrl: string,
  csvContent: Blob | string,
): Promise<void> {
  const res = await fetch(uploadUrl, {
    method: "PUT",
    headers: {
      "Content-Type": "text/csv",
    },
    body: csvContent,
  });
  if (!res.ok) {
    throw new Error(`Direct S3 upload failed with HTTP ${res.status}`);
  }
}

export async function listBatches(): Promise<BatchRecord[]> {
  const data = await apiJson<{ batches: BatchRecord[] }>("/api/batches");
  return data.batches;
}

export async function getBatchDetail(batchId: string): Promise<{
  batch: BatchRecord;
  invoices: InvoiceRecord[];
  email_logs: EmailLogRecord[];
}> {
  return apiJson(`/api/batches/${encodeURIComponent(batchId)}`);
}

export async function getInvoiceDownloadUrl(
  invoiceId: string,
  options?: { inline?: boolean },
): Promise<{ download_url: string; filename: string; expires_in: number }> {
  const qs = options?.inline ? "?inline=1" : "";
  return apiJson(`/api/invoices/${encodeURIComponent(invoiceId)}/download${qs}`);
}

export async function getBatchZipUrl(
  batchId: string,
): Promise<{ download_url: string; filename: string; invoice_count: number; expires_in: number }> {
  return apiJson(`/api/batches/${encodeURIComponent(batchId)}/download-zip`);
}

export async function getBatchAuditCsvUrl(
  batchId: string,
): Promise<{ download_url: string; filename: string; invoice_count: number; expires_in: number }> {
  return apiJson(`/api/batches/${encodeURIComponent(batchId)}/audit-csv`);
}

export async function dispatchBatchEmails(
  batchId: string,
  payload: { mailing_list?: string; send_to_buyers?: boolean },
): Promise<{ batch_id: string; dispatched_count: number; logs: EmailLogRecord[] }> {
  return apiJson(`/api/batches/${encodeURIComponent(batchId)}/dispatch-emails`, {
    method: "POST",
    body: JSON.stringify(payload),
  });
}

export async function revokeInvoice(
  invoiceId: string,
  reason: string,
): Promise<{ invoice_id: string; status: string; revoked_at: string; revoke_reason: string }> {
  return apiJson(`/api/invoices/${encodeURIComponent(invoiceId)}/revoke`, {
    method: "POST",
    body: JSON.stringify({ reason }),
  });
}

export async function verifyInvoice(
  invoiceId: string,
  sig?: string,
): Promise<VerifyResponse> {
  const qs = sig ? `?sig=${encodeURIComponent(sig)}` : "";
  return apiJson(`/api/verify/${encodeURIComponent(invoiceId)}${qs}`);
}
