import { FormEvent, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link, useParams } from "react-router-dom";
import {
  AlertTriangle,
  Archive,
  Ban,
  CheckCircle2,
  Copy,
  Download,
  ExternalLink,
  Eye,
  FileSpreadsheet,
  Mail,
  MoreHorizontal,
  Plus,
  Send,
  ShieldCheck,
  X,
} from "lucide-react";
import {
  BatchRecord,
  EmailLogRecord,
  InvoiceRecord,
  dispatchBatchEmails,
  getBatchAuditCsvUrl,
  getBatchDetail,
  getBatchZipUrl,
  getInvoiceDownloadUrl,
  revokeInvoice,
} from "../api/client";
import { useAuth } from "../context/AuthContext";
import { useCreateBatchModal } from "../context/CreateBatchModalContext";
import { SidebarReopenButton } from "../context/SidebarContext";

function formatInr(val: string | number): string {
  return new Intl.NumberFormat("en-IN", {
    style: "currency",
    currency: "INR",
    maximumFractionDigits: 2,
  }).format(Number(val || 0));
}

function StatusPill({ status }: { status: string }) {
  let cls = "";
  let dot = "";
  if (status === "COMPLETED" || status === "SENT") {
    cls = "is-success";
    dot = "dot-success";
  } else if (
    status === "FAILED" ||
    status === "COMPLETED_WITH_ERRORS" ||
    status === "REVOKED"
  ) {
    cls = "is-danger";
    dot = "dot-danger";
  } else if (status === "SIMULATED" || status === "PROCESSING" || status === "QUEUED") {
    cls = "is-warning";
    dot = "dot-warning";
  }

  return (
    <span className={`status-pill ${cls}`}>
      <span className={`status-dot ${dot}`} aria-hidden="true" />
      <span>{status}</span>
    </span>
  );
}

export default function DashboardPage() {
  const { batchId = "" } = useParams<{ batchId: string }>();
  const { isAdmin } = useAuth();
  const { openCreateBatchModal } = useCreateBatchModal();
  const [batch, setBatch] = useState<BatchRecord | null>(null);
  const [invoices, setInvoices] = useState<InvoiceRecord[]>([]);
  const [emailLogs, setEmailLogs] = useState<EmailLogRecord[]>([]);
  const [activeTab, setActiveTab] = useState<"invoices" | "emails">("invoices");
  const [statusFilter, setStatusFilter] = useState<string>("ALL");
  const [searchQuery, setSearchQuery] = useState("");
  const [exporting, setExporting] = useState(false);
  const [notice, setNotice] = useState<string>("");
  const [errorMsg, setErrorMsg] = useState<string>("");

  const [showDispatchForm, setShowDispatchForm] = useState(false);
  const [dispatchListInput, setDispatchListInput] = useState("");
  const [sendToBuyers, setSendToBuyers] = useState(true);
  const [dispatching, setDispatching] = useState(false);

  const [revokeTarget, setRevokeTarget] = useState<InvoiceRecord | null>(null);
  const [revokeReason, setRevokeReason] = useState("Duplicate or cancelled invoice");
  const [revoking, setRevoking] = useState(false);

  const [inspectedInvoice, setInspectedInvoice] = useState<InvoiceRecord | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string>("");
  const [previewLoading, setPreviewLoading] = useState(false);
  const [previewError, setPreviewError] = useState<string>("");
  const [copiedInspectUrl, setCopiedInspectUrl] = useState(false);

  const actionsTriggerRef = useRef<HTMLButtonElement>(null);
  const actionsMenuRef = useRef<HTMLDivElement>(null);
  const revokeDialogRef = useRef<HTMLDialogElement>(null);
  const inspectorDialogRef = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    setBatch(null);
    setInvoices([]);
    setEmailLogs([]);
    setActiveTab("invoices");
    setStatusFilter("ALL");
    setSearchQuery("");
    setShowDispatchForm(false);
    setDispatchListInput("");
    setNotice("");
    setErrorMsg("");
    setInspectedInvoice(null);
    setPreviewUrl("");
    setPreviewLoading(false);
    setPreviewError("");
    setCopiedInspectUrl(false);
    inspectorDialogRef.current?.close();
  }, [batchId]);

  const refreshBatch = useCallback(async (id: string) => {
    if (!id) return;
    try {
      const data = await getBatchDetail(id);
      if (data.batch) {
        setBatch(data.batch);
        setInvoices(data.invoices || []);
        setEmailLogs(data.email_logs || []);
        setInspectedInvoice((prev) =>
          prev
            ? (data.invoices || []).find((item) => item.invoice_id === prev.invoice_id) || prev
            : null,
        );
        if (data.batch.mailing_list && data.batch.mailing_list.length > 0) {
          setDispatchListInput((prev) => prev || data.batch.mailing_list!.join(", "));
        }
        if (data.batch.status !== "PROCESSING" && data.batch.status !== "PENDING_UPLOAD") {
          window.dispatchEvent(new Event("billforge:batches-updated"));
        }
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Failed to load batch status");
    }
  }, []);

  useEffect(() => {
    if (!batchId) return;
    refreshBatch(batchId);
  }, [batchId, refreshBatch]);

  useEffect(() => {
    if (!batchId) return;
    const shouldPoll =
      !batch || batch.status === "PROCESSING" || batch.status === "PENDING_UPLOAD";
    if (!shouldPoll) return;
    const timer = window.setInterval(() => {
      refreshBatch(batchId);
    }, 1200);
    return () => window.clearInterval(timer);
  }, [batchId, batch, refreshBatch]);

  // Fallback positioning for browsers lacking CSS Anchor Positioning
  useEffect(() => {
    const menuEl = actionsMenuRef.current;
    if (!menuEl) return;
    const onToggle = (evt: Event) => {
      const toggleEvt = evt as ToggleEvent;
      if (
        toggleEvt.newState === "open" &&
        typeof CSS !== "undefined" &&
        !CSS.supports("position-area", "block-end") &&
        actionsTriggerRef.current
      ) {
        const triggerRect = actionsTriggerRef.current.getBoundingClientRect();
        const menuRect = menuEl.getBoundingClientRect();
        const top =
          triggerRect.bottom + 6 + menuRect.height > window.innerHeight
            ? Math.max(8, triggerRect.top - menuRect.height - 6)
            : triggerRect.bottom + 6;
        const left = Math.max(
          8,
          Math.min(window.innerWidth - menuRect.width - 8, triggerRect.right - menuRect.width),
        );
        menuEl.style.top = `${top}px`;
        menuEl.style.left = `${left}px`;
      }
    };
    menuEl.addEventListener("toggle", onToggle);
    return () => menuEl.removeEventListener("toggle", onToggle);
  }, [batch?.completed_count]);

  function closeActionsMenu() {
    const menu = actionsMenuRef.current as (HTMLDivElement & { hidePopover?: () => void }) | null;
    menu?.hidePopover?.();
  }

  async function handleDownloadPdf(invoiceId: string) {
    setErrorMsg("");
    try {
      const res = await getInvoiceDownloadUrl(invoiceId);
      window.open(res.download_url, "_blank", "noopener,noreferrer");
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Could not obtain Pre-Signed PDF URL");
    }
  }

  async function handleExportZip() {
    if (!batch) return;
    setErrorMsg("");
    setExporting(true);
    try {
      const res = await getBatchZipUrl(batch.batch_id);
      setNotice(`Exported ${res.filename} (${res.invoice_count} PDFs + audit_manifest.csv).`);
      window.open(res.download_url, "_blank", "noopener,noreferrer");
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Failed to bundle batch ZIP archive");
    } finally {
      setExporting(false);
    }
  }

  async function handleExportAuditCsv() {
    if (!batch) return;
    closeActionsMenu();
    setErrorMsg("");
    setExporting(true);
    try {
      const res = await getBatchAuditCsvUrl(batch.batch_id);
      setNotice(`Exported ${res.filename} (${res.invoice_count} ledger records).`);
      window.open(res.download_url, "_blank", "noopener,noreferrer");
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Failed to export audit CSV");
    } finally {
      setExporting(false);
    }
  }

  async function handleCopyBatchLink() {
    closeActionsMenu();
    try {
      await navigator.clipboard.writeText(window.location.href);
      setNotice(`Copied link for ${batchId} to clipboard.`);
    } catch {
      // Ignore clipboard failure
    }
  }

  async function handleManualDispatch(e: FormEvent) {
    e.preventDefault();
    if (!batch) return;
    if (!sendToBuyers && !dispatchListInput.trim()) {
      setErrorMsg("Enter at least one mailing-list address or enable buyer PDF emails.");
      return;
    }
    setErrorMsg("");
    setDispatching(true);
    try {
      const res = await dispatchBatchEmails(batch.batch_id, {
        mailing_list: dispatchListInput,
        send_to_buyers: sendToBuyers,
      });
      setNotice(`Dispatched ${res.dispatched_count} email(s) for ${batch.batch_id}.`);
      setShowDispatchForm(false);
      setActiveTab("emails");
      await refreshBatch(batch.batch_id);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Email dispatch failed");
    } finally {
      setDispatching(false);
    }
  }

  function openRevokeModal(inv: InvoiceRecord) {
    setRevokeTarget(inv);
    setRevokeReason("Duplicate or cancelled invoice");
    revokeDialogRef.current?.showModal();
  }

  function closeInvoiceInspector() {
    inspectorDialogRef.current?.close();
    setInspectedInvoice(null);
    setPreviewUrl("");
    setPreviewLoading(false);
    setPreviewError("");
    setCopiedInspectUrl(false);
  }

  async function openInvoiceInspector(inv: InvoiceRecord) {
    setInspectedInvoice(inv);
    setPreviewUrl("");
    setPreviewError("");
    setCopiedInspectUrl(false);
    inspectorDialogRef.current?.showModal();

    if ((inv.status === "COMPLETED" || inv.status === "REVOKED") && inv.s3_key) {
      setPreviewLoading(true);
      try {
        const res = await getInvoiceDownloadUrl(inv.invoice_id, { inline: true });
        setPreviewUrl(res.download_url);
      } catch (err) {
        setPreviewError(
          err instanceof Error ? err.message : "Could not load inline PDF preview",
        );
      } finally {
        setPreviewLoading(false);
      }
    }
  }

  async function handleCopyInspectVerifyUrl() {
    if (!inspectedInvoice) return;
    const verifyUrl = `${window.location.origin}/verify/${inspectedInvoice.invoice_id}?sig=${encodeURIComponent(
      inspectedInvoice.verification_sig || "",
    )}`;
    try {
      await navigator.clipboard.writeText(verifyUrl);
      setCopiedInspectUrl(true);
      window.setTimeout(() => setCopiedInspectUrl(false), 1800);
    } catch {
      setErrorMsg("Clipboard write denied; copy the URL from the Verify page instead.");
    }
  }

  async function handleConfirmRevoke(e: FormEvent) {
    e.preventDefault();
    if (!revokeTarget) return;
    setErrorMsg("");
    setRevoking(true);
    try {
      await revokeInvoice(revokeTarget.invoice_id, revokeReason.trim() || "Revoked by organizer");
      revokeDialogRef.current?.close();
      setNotice(`Revoked invoice ${revokeTarget.invoice_number} (${revokeTarget.invoice_id}).`);
      setRevokeTarget(null);
      if (batch) {
        await refreshBatch(batch.batch_id);
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Failed to revoke invoice");
    } finally {
      setRevoking(false);
    }
  }

  const filteredInvoices = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return invoices.filter((inv) => {
      if (statusFilter !== "ALL" && inv.status !== statusFilter) return false;
      if (!q) return true;
      return (
        inv.invoice_number.toLowerCase().includes(q) ||
        inv.invoice_id.toLowerCase().includes(q) ||
        inv.buyer_name.toLowerCase().includes(q) ||
        inv.buyer_email.toLowerCase().includes(q)
      );
    });
  }, [invoices, searchQuery, statusFilter]);

  const avgRenderMs =
    batch && batch.completed_count > 0
      ? Math.round((batch.total_render_ms || 0) / batch.completed_count)
      : 0;

  const progressPct =
    batch && batch.total_count > 0
      ? Math.min(
          100,
          Math.round(((batch.completed_count + batch.failed_count) / batch.total_count) * 100),
        )
      : 0;

  const canDispatchMail = sendToBuyers || dispatchListInput.trim().length > 0;

  return (
    <div>
      <header className="topbar">
        <div className="breadcrumb">
          <SidebarReopenButton />
          <span>BillForge</span>
          <span className="breadcrumb-sep">/</span>
          <Link to="/batches" style={{ color: "inherit", textDecoration: "none" }}>
            Batches
          </Link>
          <span className="breadcrumb-sep">/</span>
          <span className="breadcrumb-current mono">{batchId}</span>
        </div>

        {isAdmin && (
          <button type="button" className="btn btn-primary" onClick={openCreateBatchModal}>
            <Plus size={14} aria-hidden="true" />
            Create Batch
          </button>
        )}
      </header>

      <div className="workspace-body">
        <div aria-live="polite">
          {notice && (
            <div className="alert-bar is-success">
              <CheckCircle2 size={15} aria-hidden="true" />
              <span>{notice}</span>
            </div>
          )}
        </div>
        <div aria-live="assertive">
          {errorMsg && (
            <div className="alert-bar is-error" role="alert">
              <AlertTriangle size={15} aria-hidden="true" />
              <span>{errorMsg}</span>
            </div>
          )}
        </div>

        <div className="batch-header">
          <div className="batch-title-wrap">
            <h1 className="page-heading mono">{batchId}</h1>
            {batch && <StatusPill status={batch.status} />}
            {batch && (
              <span className="sub-meta mono">
                {batch.filename} &middot; {batch.created_at}
              </span>
            )}
          </div>

          {batch && batch.completed_count > 0 && (
            <div className="btn-row">
              <button
                type="button"
                className="btn btn-primary"
                disabled={exporting}
                onClick={handleExportZip}
              >
                <Archive size={14} aria-hidden="true" />
                Export ZIP
              </button>

              <button
                ref={actionsTriggerRef}
                type="button"
                className="btn popover-trigger"
                aria-controls="batch-actions-menu"
                {...({
                  popovertarget: "batch-actions-menu",
                  popovertargetaction: "toggle",
                } as Record<string, string>)}
              >
                <MoreHorizontal size={14} aria-hidden="true" />
                Actions
              </button>

              <div
                ref={actionsMenuRef}
                id="batch-actions-menu"
                className="popover-menu"
                role="menu"
                aria-label="Batch actions"
                {...({ popover: "auto" } as Record<string, string>)}
              >
                <button
                  type="button"
                  role="menuitem"
                  className="popover-item"
                  disabled={exporting}
                  onClick={handleExportAuditCsv}
                >
                  <FileSpreadsheet size={14} aria-hidden="true" />
                  <span>Export Audit CSV</span>
                </button>
                <button
                  type="button"
                  role="menuitem"
                  className="popover-item"
                  disabled={!isAdmin}
                  title={isAdmin ? undefined : "Admin role required to dispatch email"}
                  onClick={() => {
                    closeActionsMenu();
                    setShowDispatchForm((prev) => !prev);
                  }}
                >
                  <Mail size={14} aria-hidden="true" />
                  <span>
                    {showDispatchForm
                      ? "Hide Dispatch Mail"
                      : isAdmin
                        ? "Dispatch Mail..."
                        : "Dispatch Mail (Admin only)"}
                  </span>
                </button>
                <button
                  type="button"
                  role="menuitem"
                  className="popover-item"
                  onClick={handleCopyBatchLink}
                >
                  <Copy size={14} aria-hidden="true" />
                  <span>Copy Batch Link</span>
                </button>
                {isAdmin && (
                  <>
                    <div className="popover-sep" role="separator" />
                    <button
                      type="button"
                      role="menuitem"
                      className="popover-item"
                      onClick={() => {
                        closeActionsMenu();
                        openCreateBatchModal();
                      }}
                    >
                      <Plus size={14} aria-hidden="true" />
                      <span>New Batch Job</span>
                    </button>
                  </>
                )}
              </div>
            </div>
          )}
        </div>

        {batch?.errors && batch.errors.length > 0 && (
          <div
            className={`alert-bar ${batch.status === "FAILED" ? "is-error" : "is-warning"}`}
            role="alert"
            style={{ alignItems: "flex-start" }}
          >
            <AlertTriangle
              size={15}
              aria-hidden="true"
              style={{ flexShrink: 0, marginTop: "2px" }}
            />
            <div>
              <strong>
                CSV Validation Errors ({batch.errors.length} skipped row
                {batch.errors.length === 1 ? "" : "s"})
              </strong>
              <ul className="error-list">
                {batch.errors.map((err, idx) => (
                  <li key={`${err.row}-${idx}`}>
                    <span className="mono">Row {err.row}:</span> {err.error}
                  </li>
                ))}
              </ul>
            </div>
          </div>
        )}

        {!batch || batch.status === "PENDING_UPLOAD" ? (
          <div className="surface-card surface-padded">
            <p className="sub-meta" style={{ margin: 0 }}>
              Awaiting S3 <span className="mono">ObjectCreated</span> event &rarr; Batch Ingest
              Lambda...
            </p>
          </div>
        ) : (
          <>
            <div className="kpi-panel">
              <div className="kpi-strip">
                <div className="kpi-cell">
                  <div className="kpi-label">
                    <span>Processed PDFs</span>
                    <span className="tabular">{progressPct}%</span>
                  </div>
                  <div className="kpi-value tabular">
                    {batch.completed_count} / {batch.total_count}
                  </div>
                </div>
                <div className="kpi-cell">
                  <div className="kpi-label">Failed / DLQ</div>
                  <div className="kpi-value tabular">{batch.failed_count}</div>
                </div>
                <div className="kpi-cell">
                  <div className="kpi-label">Avg Worker Render</div>
                  <div className="kpi-value tabular">{avgRenderMs} ms</div>
                </div>
                <div className="kpi-cell">
                  <div className="kpi-label">Gross Billed</div>
                  <div className="kpi-value tabular">{formatInr(batch.total_billed)}</div>
                </div>
              </div>
              <div
                className="progress-track"
                role="progressbar"
                aria-label="Batch invoice processing progress"
                aria-valuenow={progressPct}
                aria-valuemin={0}
                aria-valuemax={100}
              >
                <div
                  className={`progress-fill ${batch.status === "COMPLETED" ? "is-complete" : ""}`}
                  style={{ inlineSize: `${progressPct}%` }}
                />
              </div>
            </div>

            <section className="surface-card" aria-label="Batch records">
              {showDispatchForm && (
                <form onSubmit={handleManualDispatch} className="inline-drawer">
                  <div className="form-row">
                    <div className="field">
                      <label htmlFor="dispatch-mailing-list">
                        Finance / Audit Mailing List
                      </label>
                      <input
                        id="dispatch-mailing-list"
                        name="dispatch_mailing_list"
                        type="text"
                        placeholder="treasurer@club.edu, audit@company.in"
                        autoCorrect="off"
                        autoCapitalize="none"
                        spellCheck={false}
                        value={dispatchListInput}
                        onChange={(e) => setDispatchListInput(e.target.value)}
                      />
                    </div>
                    <label className="checkbox-row" style={{ paddingBottom: "0.45rem" }}>
                      <input
                        type="checkbox"
                        checked={sendToBuyers}
                        onChange={(e) => setSendToBuyers(e.target.checked)}
                      />
                      <span>Email PDF to each buyer</span>
                    </label>
                    <button
                      type="submit"
                      className="btn btn-primary"
                      disabled={dispatching || !canDispatchMail}
                    >
                      <Send size={13} aria-hidden="true" />
                      {dispatching ? "Sending..." : "Send Dispatch"}
                    </button>
                  </div>
                  {!canDispatchMail && (
                    <div className="sub-meta" style={{ marginTop: "0.45rem" }}>
                      Enter mailing-list recipients or select buyer PDF delivery to dispatch.
                    </div>
                  )}
                </form>
              )}

              <div className="tab-header">
                <div className="tab-bar" role="tablist" aria-label="Batch views">
                  <button
                    type="button"
                    role="tab"
                    aria-selected={activeTab === "invoices"}
                    className="tab-btn tabular"
                    onClick={() => setActiveTab("invoices")}
                  >
                    Invoices ({invoices.length})
                  </button>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={activeTab === "emails"}
                    className="tab-btn tabular"
                    onClick={() => setActiveTab("emails")}
                  >
                    Email Log ({emailLogs.length})
                  </button>
                </div>

                {activeTab === "invoices" && (
                  <div className="filter-bar">
                    {(["ALL", "COMPLETED", "QUEUED", "FAILED", "REVOKED"] as const).map((st) => (
                      <button
                        key={st}
                        type="button"
                        className="filter-pill"
                        aria-pressed={statusFilter === st}
                        onClick={() => setStatusFilter(st)}
                      >
                        {st === "ALL" ? "All" : st.charAt(0) + st.slice(1).toLowerCase()}
                      </button>
                    ))}
                    <search>
                      <label htmlFor="invoice-search" className="visually-hidden">
                        Filter invoices
                      </label>
                      <input
                        id="invoice-search"
                        type="search"
                        className="search-input"
                        placeholder="Filter invoice #, ID, buyer..."
                        value={searchQuery}
                        onChange={(e) => setSearchQuery(e.target.value)}
                      />
                    </search>
                  </div>
                )}
              </div>

              {activeTab === "invoices" ? (
                filteredInvoices.length === 0 ? (
                  <div style={{ padding: "1.5rem" }} className="sub-meta">
                    No invoices match the current filter.
                  </div>
                ) : (
                  <div
                    tabIndex={0}
                    role="region"
                    aria-labelledby="invoice-table-caption"
                    className="table-wrapper"
                  >
                    <table className="data-table">
                      <caption id="invoice-table-caption" className="visually-hidden">
                        Generated GST invoices for batch {batch.batch_id}
                      </caption>
                      <thead>
                        <tr>
                          <th scope="col">Invoice</th>
                          <th scope="col">Recipient</th>
                          <th scope="col">Tax Regime</th>
                          <th scope="col" className="num-col">
                            Grand Total
                          </th>
                          <th scope="col" className="num-col">
                            Render
                          </th>
                          <th scope="col">PDF Status</th>
                          <th scope="col">Email</th>
                          <th scope="col" className="num-col">
                            Actions
                          </th>
                        </tr>
                      </thead>
                      <tbody>
                        {filteredInvoices.map((inv) => (
                          <tr
                            key={inv.invoice_id}
                            className="row-clickable"
                            onClick={(e) => {
                              if ((e.target as HTMLElement).closest("button, a")) return;
                              void openInvoiceInspector(inv);
                            }}
                          >
                            <th scope="row">
                              <button
                                type="button"
                                className="row-link-btn"
                                onClick={() => void openInvoiceInspector(inv)}
                              >
                                {inv.invoice_number}
                              </button>
                              <div className="mono sub-meta">{inv.invoice_id}</div>
                            </th>
                            <td data-label="Recipient">
                              <div>{inv.buyer_name}</div>
                              <div className="sub-meta">{inv.buyer_email}</div>
                            </td>
                            <td data-label="Tax Regime" className="tabular">
                              {inv.tax_type === "INTRA" ? "CGST+SGST" : "IGST"} ({inv.gst_rate}%)
                            </td>
                            <td data-label="Grand Total" className="num-col tabular">
                              <strong>{formatInr(inv.total_amount)}</strong>
                            </td>
                            <td data-label="Render" className="num-col tabular">
                              {inv.render_ms ? `${inv.render_ms} ms` : "-"}
                            </td>
                            <td data-label="PDF Status">
                              <StatusPill status={inv.status} />
                              {inv.status === "FAILED" && inv.error_message && (
                                <div className="sub-meta" style={{ marginTop: "0.2rem" }}>
                                  {inv.error_message}
                                </div>
                              )}
                              {inv.status === "REVOKED" && inv.revoke_reason && (
                                <div className="sub-meta" style={{ marginTop: "0.2rem" }}>
                                  {inv.revoke_reason}
                                </div>
                              )}
                            </td>
                            <td data-label="Email">
                              <StatusPill status={inv.email_status || "NOT_SENT"} />
                            </td>
                            <td data-label="Actions" className="num-col">
                              <div className="btn-row" style={{ justifyContent: "flex-end" }}>
                                <button
                                  type="button"
                                  className="btn btn-xs"
                                  onClick={() => void openInvoiceInspector(inv)}
                                >
                                  <Eye size={12} aria-hidden="true" />
                                  Inspect
                                </button>
                                <button
                                  type="button"
                                  className="btn btn-xs"
                                  disabled={
                                    !inv.s3_key ||
                                    (inv.status !== "COMPLETED" && inv.status !== "REVOKED")
                                  }
                                  onClick={() => handleDownloadPdf(inv.invoice_id)}
                                >
                                  <Download size={12} aria-hidden="true" />
                                  PDF
                                </button>
                              </div>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )
              ) : emailLogs.length === 0 ? (
                <div style={{ padding: "1.5rem" }} className="sub-meta">
                  No emails dispatched for this batch yet. Open <strong>Actions</strong> &rarr;{" "}
                  <strong>Dispatch Mail...</strong> to send PDFs or a mailing-list digest.
                </div>
              ) : (
                <div
                  tabIndex={0}
                  role="region"
                  aria-labelledby="mail-log-caption"
                  className="table-wrapper"
                >
                  <table className="data-table">
                    <caption id="mail-log-caption" className="visually-hidden">
                      Email dispatch log for batch {batch.batch_id}
                    </caption>
                    <thead>
                      <tr>
                        <th scope="col">Recipient</th>
                        <th scope="col">Kind</th>
                        <th scope="col">Status</th>
                        <th scope="col">Detail</th>
                        <th scope="col" className="num-col">
                          Sent At
                        </th>
                      </tr>
                    </thead>
                    <tbody>
                      {emailLogs.map((log) => (
                        <tr key={log.log_id}>
                          <th scope="row">{log.recipient}</th>
                          <td data-label="Kind" className="mono">
                            {log.kind}
                          </td>
                          <td data-label="Status">
                            <StatusPill status={log.status} />
                          </td>
                          <td data-label="Detail" className="detail-muted">
                            {log.detail}
                          </td>
                          <td data-label="Sent At" className="num-col mono tabular">
                            {log.sent_at}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </section>
          </>
        )}
      </div>

      <dialog
        ref={revokeDialogRef}
        aria-labelledby="revoke-dialog-title"
        className="modal-dialog"
        onClick={(e) => {
          if (e.target === revokeDialogRef.current) {
            revokeDialogRef.current.close();
          }
        }}
      >
        <div className="modal-header">
          <h2 id="revoke-dialog-title" className="modal-title">
            Revoke Invoice {revokeTarget?.invoice_number}
          </h2>
          <button
            type="button"
            className="btn btn-xs"
            aria-label="Close dialog"
            onClick={() => revokeDialogRef.current?.close()}
          >
            <X size={14} aria-hidden="true" />
          </button>
        </div>

        <form onSubmit={handleConfirmRevoke} className="modal-body form-stack">
          <p className="sub-meta" style={{ margin: 0 }}>
            Revoking <span className="mono">{revokeTarget?.invoice_id}</span> marks it invalid in
            DynamoDB. Anyone scanning its QR code will see a REVOKED notice.
          </p>
          <div className="field">
            <label htmlFor="revoke-reason-input">Revocation Reason</label>
            <input
              id="revoke-reason-input"
              name="reason"
              type="text"
              required
              maxLength={300}
              value={revokeReason}
              onChange={(e) => setRevokeReason(e.target.value)}
            />
          </div>
          <div className="form-footer">
            <button
              type="button"
              className="btn"
              onClick={() => revokeDialogRef.current?.close()}
            >
              Cancel
            </button>
            <button type="submit" className="btn btn-primary" disabled={revoking}>
              <Ban size={13} aria-hidden="true" />
              {revoking ? "Revoking..." : "Confirm Revoke"}
            </button>
          </div>
        </form>
      </dialog>

      <dialog
        ref={inspectorDialogRef}
        aria-labelledby="inspector-dialog-title"
        className="modal-dialog modal-dialog-wide"
        onCancel={(e) => {
          e.preventDefault();
          closeInvoiceInspector();
        }}
        onClick={(e) => {
          if (e.target === inspectorDialogRef.current) {
            closeInvoiceInspector();
          }
        }}
      >
        <div className="modal-header">
          <div style={{ display: "flex", alignItems: "center", gap: "0.65rem", flexWrap: "wrap" }}>
            <h2 id="inspector-dialog-title" className="modal-title">
              {inspectedInvoice?.invoice_number || "Invoice Inspector"}
            </h2>
            {inspectedInvoice && (
              <>
                <span className="mono sub-meta">{inspectedInvoice.invoice_id}</span>
                <StatusPill status={inspectedInvoice.status} />
              </>
            )}
          </div>
          <button
            type="button"
            className="btn btn-xs"
            aria-label="Close invoice inspector"
            onClick={closeInvoiceInspector}
          >
            <X size={14} aria-hidden="true" />
          </button>
        </div>

        {inspectedInvoice && (
          <div className="modal-body inspector-body">
            <div className="inspector-actions" role="toolbar" aria-label="Invoice actions">
              <button
                type="button"
                className="btn btn-primary btn-xs"
                disabled={
                  !inspectedInvoice.s3_key ||
                  (inspectedInvoice.status !== "COMPLETED" &&
                    inspectedInvoice.status !== "REVOKED")
                }
                onClick={() => handleDownloadPdf(inspectedInvoice.invoice_id)}
              >
                <Download size={12} aria-hidden="true" />
                Download PDF
              </button>

              <Link
                className="btn btn-xs"
                to={`/verify/${inspectedInvoice.invoice_id}?sig=${encodeURIComponent(
                  inspectedInvoice.verification_sig || "",
                )}`}
                onClick={closeInvoiceInspector}
              >
                <ShieldCheck size={12} aria-hidden="true" />
                Open Verify Page
                <ExternalLink size={11} aria-hidden="true" />
              </Link>

              <button
                type="button"
                className="btn btn-xs"
                onClick={handleCopyInspectVerifyUrl}
              >
                {copiedInspectUrl ? (
                  <>
                    <CheckCircle2 size={12} aria-hidden="true" />
                    Copied URL
                  </>
                ) : (
                  <>
                    <Copy size={12} aria-hidden="true" />
                    Copy Verify URL
                  </>
                )}
              </button>

              <button
                type="button"
                className="btn btn-xs"
                disabled={!isAdmin || inspectedInvoice.status !== "COMPLETED"}
                title={isAdmin ? undefined : "Admin role required to revoke invoices"}
                onClick={() => openRevokeModal(inspectedInvoice)}
              >
                <Ban size={12} aria-hidden="true" />
                {isAdmin ? "Revoke Invoice" : "Revoke (Admin only)"}
              </button>
            </div>

            <div className="inspector-meta-strip">
              <div>
                <div className="meta-label">Recipient</div>
                <div className="meta-value">{inspectedInvoice.buyer_name}</div>
                <div className="sub-meta">{inspectedInvoice.buyer_email}</div>
              </div>
              <div>
                <div className="meta-label">Tax Regime</div>
                <div className="meta-value tabular">
                  {inspectedInvoice.tax_type === "INTRA" ? "CGST+SGST" : "IGST"} (
                  {inspectedInvoice.gst_rate}%)
                </div>
              </div>
              <div>
                <div className="meta-label">Grand Total</div>
                <div className="meta-value tabular">
                  <strong>{formatInr(inspectedInvoice.total_amount)}</strong>
                </div>
              </div>
              <div>
                <div className="meta-label">SHA-256 Digest</div>
                <div className="meta-value mono tabular">
                  {inspectedInvoice.pdf_sha256
                    ? `${inspectedInvoice.pdf_sha256.slice(0, 16)}...`
                    : "-"}
                </div>
              </div>
            </div>

            {inspectedInvoice.status === "REVOKED" && (
              <div className="inspector-alert">
                <AlertTriangle size={14} aria-hidden="true" />
                <span>
                  Revoked{inspectedInvoice.revoke_reason ? `: ${inspectedInvoice.revoke_reason}` : "."}
                </span>
              </div>
            )}

            <div className="pdf-preview-shell">
              {previewLoading ? (
                <div className="pdf-preview-empty">Loading inline PDF preview...</div>
              ) : previewError ? (
                <div className="pdf-preview-empty">{previewError}</div>
              ) : previewUrl ? (
                <iframe
                  title={`PDF preview for ${inspectedInvoice.invoice_number}`}
                  src={previewUrl}
                  className="pdf-preview-frame"
                />
              ) : (
                <div className="pdf-preview-empty">
                  PDF preview is unavailable while invoice status is {inspectedInvoice.status}.
                </div>
              )}
            </div>
          </div>
        )}
      </dialog>
    </div>
  );
}
