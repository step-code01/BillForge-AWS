import { FormEvent, useEffect, useRef, useState } from "react";
import { useNavigate, useParams, useSearchParams } from "react-router-dom";
import {
  AlertOctagon,
  Check,
  CheckCircle2,
  Copy,
  FileCheck,
  Search,
  ShieldAlert,
  ShieldCheck,
  Upload,
} from "lucide-react";
import { VerifyResponse, verifyInvoice } from "../api/client";
import { SidebarReopenButton } from "../context/SidebarContext";
import { sha256File } from "../utils/crypto";

function formatInr(val: string | number): string {
  return new Intl.NumberFormat("en-IN", {
    style: "currency",
    currency: "INR",
    maximumFractionDigits: 2,
  }).format(Number(val || 0));
}

export default function VerifyPage() {
  const { invoiceId: routeInvoiceId } = useParams<{ invoiceId: string }>();
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();

  const sigFromUrl = searchParams.get("sig") || "";
  const [lookupId, setLookupId] = useState(routeInvoiceId || "");
  const [lookupSig, setLookupSig] = useState(sigFromUrl);
  const [result, setResult] = useState<VerifyResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [copiedUrl, setCopiedUrl] = useState(false);

  const [pdfHash, setPdfHash] = useState<string>("");
  const [checkedFileName, setCheckedFileName] = useState<string>("");
  const pdfInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    setLookupId(routeInvoiceId || "");
    setLookupSig(sigFromUrl);
    setPdfHash("");
    setCheckedFileName("");
    setCopiedUrl(false);

    if (!routeInvoiceId) {
      setResult(null);
      return;
    }

    setLoading(true);
    setError("");
    verifyInvoice(routeInvoiceId, sigFromUrl)
      .then((res) => setResult(res))
      .catch((err) => setError(err instanceof Error ? err.message : "Verification failed"))
      .finally(() => setLoading(false));
  }, [routeInvoiceId, sigFromUrl]);

  function handleManualSubmit(e: FormEvent) {
    e.preventDefault();
    const id = lookupId.trim();
    if (!id) return;
    const qs = lookupSig.trim() ? `?sig=${encodeURIComponent(lookupSig.trim())}` : "";
    navigate(`/verify/${encodeURIComponent(id)}${qs}`);
  }

  async function handlePdfTamperFile(file: File | undefined) {
    if (!file) return;
    setCheckedFileName(file.name);
    const digest = await sha256File(file);
    setPdfHash(digest);
  }

  async function handleCopyVerifyUrl() {
    try {
      await navigator.clipboard.writeText(window.location.href);
      setCopiedUrl(true);
      window.setTimeout(() => setCopiedUrl(false), 1800);
    } catch {
      // Ignore clipboard failure
    }
  }

  const expectedPdfHash = result?.invoice?.pdf_sha256 || "";
  const pdfMatch = Boolean(pdfHash && expectedPdfHash && pdfHash === expectedPdfHash);

  return (
    <div>
      <header className="topbar">
        <div className="breadcrumb">
          <SidebarReopenButton />
          <span>BillForge</span>
          <span className="breadcrumb-sep">/</span>
          <span className="breadcrumb-current">QR Verify</span>
          {routeInvoiceId && (
            <>
              <span className="breadcrumb-sep">/</span>
              <span className="breadcrumb-current mono">{routeInvoiceId}</span>
            </>
          )}
        </div>
        {routeInvoiceId && (
          <button type="button" className="btn" onClick={handleCopyVerifyUrl}>
            {copiedUrl ? <Check size={13} aria-hidden="true" /> : <Copy size={13} aria-hidden="true" />}
            {copiedUrl ? "Copied URL" : "Copy Verify URL"}
          </button>
        )}
      </header>

      <div className="workspace-body">
        <div className="batch-header">
          <div>
            <h1 className="page-heading">Cryptographic Invoice Verification</h1>
            <p className="sub-meta" style={{ margin: "0.2rem 0 0" }}>
              O(1) DynamoDB ledger lookup via API Gateway + zero-upload browser SHA-256 binary
              verification.
            </p>
          </div>
        </div>

        <div className="verify-layout">
          <div className="form-stack">
            <section className="surface-card surface-padded" aria-labelledby="lookup-heading">
              <h2
                id="lookup-heading"
                style={{ margin: "0 0 0.8rem", fontSize: "14px", fontWeight: 600 }}
              >
                <Search
                  size={14}
                  aria-hidden="true"
                  style={{ verticalAlign: "-2px", marginRight: "6px" }}
                />
                Ledger Lookup
              </h2>
              <form onSubmit={handleManualSubmit} className="form-stack">
                <div className="field">
                  <label htmlFor="verify-invoice-id">Invoice ID</label>
                  <input
                    id="verify-invoice-id"
                    name="invoice_id"
                    type="text"
                    required
                    placeholder="INV-A1B2C3D4"
                    autoCorrect="off"
                    autoCapitalize="none"
                    spellCheck={false}
                    value={lookupId}
                    onChange={(e) => setLookupId(e.target.value)}
                  />
                </div>
                <div className="field">
                  <label htmlFor="verify-sig">HMAC-SHA256 Signature</label>
                  <input
                    id="verify-sig"
                    name="sig"
                    type="text"
                    placeholder="32-char hex digest"
                    autoCorrect="off"
                    autoCapitalize="none"
                    spellCheck={false}
                    value={lookupSig}
                    onChange={(e) => setLookupSig(e.target.value)}
                  />
                </div>
                <button type="submit" className="btn btn-primary" disabled={loading}>
                  <ShieldCheck size={14} aria-hidden="true" />
                  Verify Proof
                </button>
              </form>
            </section>

            {result?.invoice?.pdf_sha256 && (
              <section className="surface-card surface-padded" aria-labelledby="tamper-heading">
                <h2
                  id="tamper-heading"
                  style={{ margin: "0 0 0.45rem", fontSize: "14px", fontWeight: 600 }}
                >
                  <FileCheck
                    size={14}
                    aria-hidden="true"
                    style={{ verticalAlign: "-2px", marginRight: "6px" }}
                  />
                  PDF Binary Integrity Check
                </h2>
                <p className="sub-meta" style={{ margin: "0 0 0.85rem" }}>
                  Computes SHA-256 locally via Web Crypto API and compares against DynamoDB.
                </p>
                <input
                  ref={pdfInputRef}
                  id="pdf-tamper-input"
                  type="file"
                  accept="application/pdf,.pdf"
                  className="visually-hidden"
                  onChange={(e) => {
                    handlePdfTamperFile(e.target.files?.[0]);
                    e.target.value = "";
                  }}
                />
                <div className="btn-row">
                  <button
                    type="button"
                    className="btn"
                    onClick={() => pdfInputRef.current?.click()}
                  >
                    <Upload size={13} aria-hidden="true" />
                    Select PDF File
                  </button>
                  {pdfHash && (
                    <button
                      type="button"
                      className="btn"
                      onClick={() => {
                        setPdfHash("");
                        setCheckedFileName("");
                      }}
                    >
                      Clear
                    </button>
                  )}
                </div>

                {pdfHash && (
                  <div
                    className={`alert-bar ${pdfMatch ? "is-success" : "is-error"}`}
                    role="status"
                    style={{ marginTop: "0.85rem", marginBottom: 0, alignItems: "flex-start" }}
                  >
                    {pdfMatch ? (
                      <CheckCircle2
                        size={16}
                        aria-hidden="true"
                        style={{ flexShrink: 0, marginTop: "2px" }}
                      />
                    ) : (
                      <AlertOctagon
                        size={16}
                        aria-hidden="true"
                        style={{ flexShrink: 0, marginTop: "2px" }}
                      />
                    )}
                    <div style={{ minInlineSize: 0 }}>
                      <strong>
                        {pdfMatch
                          ? `SHA-256 Match · 0 Discrepancies (${checkedFileName})`
                          : `SHA-256 Mismatch · File Modified (${checkedFileName})`}
                      </strong>
                      <div className="mono" style={{ wordBreak: "break-all", marginTop: "0.2rem" }}>
                        {pdfHash}
                      </div>
                    </div>
                  </div>
                )}
              </section>
            )}
          </div>

          <div>
            {error && (
              <div className="alert-bar is-error" role="alert">
                <ShieldAlert size={16} aria-hidden="true" />
                <span>{error}</span>
              </div>
            )}

            {loading && (
              <div className="surface-card surface-padded">
                <span className="sub-meta">Querying DynamoDB ledger...</span>
              </div>
            )}

            {!result && !loading && !error && (
              <div className="empty-state">
                <p className="sub-meta" style={{ margin: 0 }}>
                  Enter an Invoice ID or open a QR verification URL to inspect its cryptographic
                  certificate.
                </p>
              </div>
            )}

            {result && !loading && (
              <section className="surface-card surface-padded" aria-labelledby="cert-heading">
                <h2 id="cert-heading" className="visually-hidden">
                  Verification Certificate
                </h2>

                {result.status === "VERIFIED" && (
                  <div className="alert-bar is-success" role="status">
                    <CheckCircle2 size={17} aria-hidden="true" />
                    <div>
                      <strong>Cryptographic Proof Verified &middot; 0 Discrepancies</strong>
                      <div style={{ fontSize: "12px" }}>{result.message}</div>
                    </div>
                  </div>
                )}

                {result.status === "TAMPERED" && (
                  <div className="alert-bar is-error" role="alert">
                    <AlertOctagon size={17} aria-hidden="true" />
                    <div>
                      <strong>Tamper Warning &middot; HMAC Signature Mismatch</strong>
                      <div style={{ fontSize: "12px" }}>{result.message}</div>
                    </div>
                  </div>
                )}

                {result.status === "REVOKED" && (
                  <div className="alert-bar is-error" role="alert">
                    <AlertOctagon size={17} aria-hidden="true" />
                    <div>
                      <strong>Invoice Revoked by Issuer</strong>
                      <div style={{ fontSize: "12px" }}>
                        {result.message}
                        {result.invoice?.revoke_reason
                          ? ` Reason: ${result.invoice.revoke_reason}`
                          : ""}
                        {result.invoice?.revoked_at
                          ? ` (${result.invoice.revoked_at})`
                          : ""}
                      </div>
                    </div>
                  </div>
                )}

                {result.status === "NOT_FOUND" && (
                  <div className="alert-bar" role="alert">
                    <ShieldAlert size={17} aria-hidden="true" />
                    <div>
                      <strong>Ledger Record Not Found</strong>
                      <div style={{ fontSize: "12px" }}>{result.message}</div>
                    </div>
                  </div>
                )}

                {result.invoice && (
                  <div className="kv-table">
                    <div className="kv-cell">
                      <div className="kv-label">Invoice Number</div>
                      <div className="kv-value">
                        {result.invoice.invoice_number}{" "}
                        <span className="mono sub-meta">({result.invoice.invoice_id})</span>
                      </div>
                    </div>
                    <div className="kv-cell">
                      <div className="kv-label">Issue / Due Date</div>
                      <div className="kv-value tabular">
                        {result.invoice.issue_date} &rarr; {result.invoice.due_date}
                      </div>
                    </div>
                    <div className="kv-cell">
                      <div className="kv-label">Seller</div>
                      <div className="kv-value">
                        <div>{result.invoice.seller_name}</div>
                        <div className="mono sub-meta">{result.invoice.seller_gstin}</div>
                      </div>
                    </div>
                    <div className="kv-cell">
                      <div className="kv-label">Recipient</div>
                      <div className="kv-value">
                        <div>{result.invoice.buyer_name}</div>
                        <div className="mono sub-meta">{result.invoice.buyer_gstin}</div>
                      </div>
                    </div>
                    <div className="kv-cell">
                      <div className="kv-label">Tax Breakdown</div>
                      <div className="kv-value tabular">
                        {formatInr(result.invoice.subtotal)} + {formatInr(result.invoice.tax_amount)}{" "}
                        ({result.invoice.tax_type} {result.invoice.gst_rate}%)
                      </div>
                    </div>
                    <div className="kv-cell">
                      <div className="kv-label">Grand Total</div>
                      <div className="kv-value tabular" style={{ fontWeight: 600 }}>
                        {formatInr(result.invoice.total_amount)}
                      </div>
                    </div>
                    <div className="kv-cell full-span" style={{ borderBlockEnd: 0 }}>
                      <div className="kv-label">Authoritative PDF SHA-256 Digest (DynamoDB)</div>
                      <div className="kv-value mono" style={{ marginTop: "0.25rem" }}>
                        {result.invoice.pdf_sha256 || "Pending worker completion"}
                      </div>
                    </div>
                  </div>
                )}
              </section>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
