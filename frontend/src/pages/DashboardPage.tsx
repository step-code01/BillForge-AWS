import { FormEvent, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link, useParams } from "react-router-dom";
import {
  AlertTriangle,
  Archive,
  CheckCircle2,
  Download,
  ExternalLink,
  FileSpreadsheet,
  Mail,
  Play,
  Plus,
  Send,
  ShieldCheck,
  UploadCloud,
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
  listBatches,
  requestUploadUrl,
  uploadCsvToPresignedUrl,
} from "../api/client";
import { SAMPLE_15_CSV, generateSyntheticDemoCsv } from "../utils/sampleCsv";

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
  } else if (status === "FAILED" || status === "COMPLETED_WITH_ERRORS") {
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
  const { batchId: routeBatchId } = useParams<{ batchId: string }>();
  const [activeBatchId, setActiveBatchId] = useState<string>(routeBatchId || "");
  const [batch, setBatch] = useState<BatchRecord | null>(null);
  const [invoices, setInvoices] = useState<InvoiceRecord[]>([]);
  const [emailLogs, setEmailLogs] = useState<EmailLogRecord[]>([]);
  const [activeTab, setActiveTab] = useState<"invoices" | "emails">("invoices");
  const [statusFilter, setStatusFilter] = useState<string>("ALL");
  const [searchQuery, setSearchQuery] = useState("");
  const [isDragging, setIsDragging] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [notice, setNotice] = useState<string>("");
  const [errorMsg, setErrorMsg] = useState<string>("");

  // Upload-time automated SES / mailing-list configuration
  const [autoEmail, setAutoEmail] = useState(false);
  const [mailingListInput, setMailingListInput] = useState("");

  // On-demand mailing-list dispatch drawer
  const [showDispatchForm, setShowDispatchForm] = useState(false);
  const [dispatchListInput, setDispatchListInput] = useState("");
  const [sendToBuyers, setSendToBuyers] = useState(true);
  const [dispatching, setDispatching] = useState(false);

  const fileInputRef = useRef<HTMLInputElement>(null);
  const ingestDialogRef = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    if (routeBatchId) {
      setActiveBatchId(routeBatchId);
      setActiveTab("invoices");
      setStatusFilter("ALL");
      setSearchQuery("");
      setShowDispatchForm(false);
      setDispatchListInput("");
      setNotice("");
      setErrorMsg("");
      return;
    }
    listBatches()
      .then((all) => {
        if (all.length > 0 && !activeBatchId) {
          setActiveBatchId(all[0].batch_id);
        }
      })
      .catch(() => {});
  }, [routeBatchId, activeBatchId]);

  const refreshBatch = useCallback(async (id: string) => {
    if (!id) return;
    try {
      const data = await getBatchDetail(id);
      if (data.batch) {
        setBatch(data.batch);
        setInvoices(data.invoices || []);
        setEmailLogs(data.email_logs || []);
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
    if (!activeBatchId) return;
    refreshBatch(activeBatchId);
  }, [activeBatchId, refreshBatch]);

  useEffect(() => {
    if (!activeBatchId) return;
    const shouldPoll =
      !batch || batch.status === "PROCESSING" || batch.status === "PENDING_UPLOAD";
    if (!shouldPoll) return;
    const timer = window.setInterval(() => {
      refreshBatch(activeBatchId);
    }, 1200);
    return () => window.clearInterval(timer);
  }, [activeBatchId, batch, refreshBatch]);

  async function handleCsvUpload(filename: string, content: Blob | string) {
    setErrorMsg("");
    setUploading(true);
    setNotice("Issuing S3 Pre-Signed PUT URL...");
    try {
      const presigned = await requestUploadUrl(filename, {
        auto_email: autoEmail,
        mailing_list: mailingListInput,
      });
      await uploadCsvToPresignedUrl(presigned.upload_url, content);
      ingestDialogRef.current?.close();
      setNotice(`Batch ${presigned.batch_id} uploaded to S3. Parallel SQS workers running.`);
      setBatch(null);
      setInvoices([]);
      setEmailLogs([]);
      setActiveTab("invoices");
      setStatusFilter("ALL");
      setSearchQuery("");
      setShowDispatchForm(false);
      setDispatchListInput(presigned.mailing_list.join(", "));
      setActiveBatchId(presigned.batch_id);
      window.dispatchEvent(new Event("billforge:batches-updated"));
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Batch ingestion failed");
      setNotice("");
    } finally {
      setUploading(false);
    }
  }

  function handleFileSelected(file: File | undefined) {
    if (!file) return;
    if (!file.name.toLowerCase().endsWith(".csv")) {
      setErrorMsg("Please select a valid .csv billing file.");
      return;
    }
    handleCsvUpload(file.name, file);
  }

  function handleDownloadSampleCsv() {
    const blob = new Blob([SAMPLE_15_CSV], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "sample_invoices_15.csv";
    a.click();
    URL.revokeObjectURL(url);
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
          <span>Operations</span>
          <span className="breadcrumb-sep">/</span>
          <span>Batches</span>
          {activeBatchId && (
            <>
              <span className="breadcrumb-sep">/</span>
              <span className="breadcrumb-current mono">{activeBatchId}</span>
            </>
          )}
        </div>

        <div className="btn-row">
          <button type="button" className="btn" onClick={handleDownloadSampleCsv}>
            <FileSpreadsheet size={14} aria-hidden="true" />
            Sample CSV
          </button>
          <button
            type="button"
            className="btn"
            disabled={uploading}
            onClick={() =>
              handleCsvUpload("demo_batch_25.csv", generateSyntheticDemoCsv(25))
            }
          >
            <Play size={14} aria-hidden="true" />
            25-Row Demo
          </button>
          <button
            type="button"
            className="btn btn-primary"
            onClick={() => ingestDialogRef.current?.showModal()}
          >
            <Plus size={14} aria-hidden="true" />
            Ingest CSV
          </button>
        </div>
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

        {!activeBatchId ? (
          <div className="empty-state">
            <h1 className="page-heading">No Active Invoice Batch</h1>
            <p className="sub-meta" style={{ margin: "0.4rem auto 1.1rem", maxWidth: "48ch" }}>
              Ingest a GST billing CSV to fan out PDF generation across AWS SQS workers, or run
              the 25-row demo batch.
            </p>
            <div className="btn-row" style={{ justifyContent: "center" }}>
              <button
                type="button"
                className="btn btn-primary"
                onClick={() => ingestDialogRef.current?.showModal()}
              >
                <Plus size={14} aria-hidden="true" />
                Ingest CSV
              </button>
              <button
                type="button"
                className="btn"
                disabled={uploading}
                onClick={() =>
                  handleCsvUpload("demo_batch_25.csv", generateSyntheticDemoCsv(25))
                }
              >
                <Play size={14} aria-hidden="true" />
                Run 25-Row Demo
              </button>
            </div>
          </div>
        ) : (
          <>
            <div className="batch-header">
              <div className="batch-title-wrap">
                <h1 className="page-heading mono">{activeBatchId}</h1>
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
                    type="button"
                    className="btn"
                    disabled={exporting}
                    onClick={handleExportAuditCsv}
                  >
                    <FileSpreadsheet size={14} aria-hidden="true" />
                    Audit CSV
                  </button>
                  <button
                    type="button"
                    className="btn"
                    onClick={() => setShowDispatchForm((prev) => !prev)}
                  >
                    <Mail size={14} aria-hidden="true" />
                    Dispatch Mail
                  </button>
                </div>
              )}
            </div>

            {batch?.errors && batch.errors.length > 0 && (
              <div
                className={`alert-bar ${batch.status === "FAILED" ? "is-error" : "is-warning"}`}
                role="alert"
                style={{ alignItems: "flex-start" }}
              >
                <AlertTriangle size={15} aria-hidden="true" style={{ flexShrink: 0, marginTop: "2px" }} />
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
                  Awaiting S3 <span className="mono">ObjectCreated</span> event &rarr; Batch
                  Ingest Lambda...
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
                      className={`progress-fill ${
                        batch.status === "COMPLETED" ? "is-complete" : ""
                      }`}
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
                        {(["ALL", "COMPLETED", "QUEUED", "FAILED"] as const).map((st) => (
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
                              <tr key={inv.invoice_id}>
                                <th scope="row">
                                  <div>{inv.invoice_number}</div>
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
                                  {inv.render_ms ? `${inv.render_ms} ms` : "—"}
                                </td>
                                <td data-label="PDF Status">
                                  <StatusPill status={inv.status} />
                                  {inv.status === "FAILED" && inv.error_message && (
                                    <div className="sub-meta" style={{ marginTop: "0.2rem" }}>
                                      {inv.error_message}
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
                                      disabled={inv.status !== "COMPLETED"}
                                      onClick={() => handleDownloadPdf(inv.invoice_id)}
                                    >
                                      <Download size={12} aria-hidden="true" />
                                      PDF
                                    </button>
                                    <Link
                                      className="btn btn-xs"
                                      to={`/verify/${inv.invoice_id}?sig=${encodeURIComponent(
                                        inv.verification_sig || "",
                                      )}`}
                                    >
                                      <ShieldCheck size={12} aria-hidden="true" />
                                      Verify
                                      <ExternalLink size={11} aria-hidden="true" />
                                    </Link>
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
                      No emails dispatched for this batch yet. Click <strong>Dispatch Mail</strong>{" "}
                      above to send PDFs or a mailing-list digest.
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
          </>
        )}
      </div>

      {/* Native <dialog> for CSV Ingestion */}
      <dialog
        ref={ingestDialogRef}
        aria-labelledby="ingest-dialog-title"
        className="modal-dialog"
        onClick={(e) => {
          if (e.target === ingestDialogRef.current) {
            ingestDialogRef.current.close();
          }
        }}
      >
        <div className="modal-header">
          <h2 id="ingest-dialog-title" className="modal-title">
            Ingest GST Billing CSV
          </h2>
          <button
            type="button"
            className="btn btn-xs"
            aria-label="Close dialog"
            onClick={() => ingestDialogRef.current?.close()}
          >
            <X size={14} aria-hidden="true" />
          </button>
        </div>

        <div className="modal-body form-stack">
          <div
            className={`dropzone ${isDragging ? "is-dragging" : ""}`}
            onDragOver={(e) => {
              e.preventDefault();
              setIsDragging(true);
            }}
            onDragLeave={() => setIsDragging(false)}
            onDrop={(e) => {
              e.preventDefault();
              setIsDragging(false);
              handleFileSelected(e.dataTransfer.files?.[0]);
            }}
          >
            <UploadCloud size={24} aria-hidden="true" />
            <p style={{ margin: "0.4rem 0 0.25rem", fontWeight: 600 }}>
              Drop CSV file here or browse from disk
            </p>
            <p className="sub-meta" style={{ margin: "0 0 0.85rem" }}>
              Uploads directly to private S3 via a 300s Pre-Signed PUT URL.
            </p>
            <input
              ref={fileInputRef}
              id="csv-file-input"
              type="file"
              accept=".csv,text/csv"
              className="visually-hidden"
              onChange={(e) => {
                handleFileSelected(e.target.files?.[0]);
                e.target.value = "";
              }}
            />
            <button
              type="button"
              className="btn btn-primary"
              disabled={uploading}
              onClick={() => fileInputRef.current?.click()}
            >
              {uploading ? "Uploading..." : "Select CSV File"}
            </button>
          </div>

          <label className="checkbox-row">
            <input
              type="checkbox"
              checked={autoEmail}
              onChange={(e) => setAutoEmail(e.target.checked)}
            />
            <span>Auto-email invoice PDFs &amp; mailing-list digest via Amazon SES</span>
          </label>

          {autoEmail && (
            <div className="field">
              <label htmlFor="upload-mailing-list">Finance / Audit Mailing List</label>
              <input
                id="upload-mailing-list"
                name="mailing_list"
                type="text"
                placeholder="treasurer@club.edu, audit@company.in"
                autoCorrect="off"
                autoCapitalize="none"
                spellCheck={false}
                value={mailingListInput}
                onChange={(e) => setMailingListInput(e.target.value)}
              />
            </div>
          )}
        </div>
      </dialog>
    </div>
  );
}
