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
  Send,
  ShieldCheck,
  UploadCloud,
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
  let tone = "status-info";
  if (status === "COMPLETED" || status === "SENT") {
    tone = "status-success";
  } else if (status === "FAILED" || status === "COMPLETED_WITH_ERRORS") {
    tone = "status-danger";
  } else if (status === "SIMULATED" || status === "NOT_SENT") {
    tone = "status-warning";
  }

  return (
    <span className={`status-pill ${tone}`}>
      <span className="status-dot" aria-hidden="true" />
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
  const [searchQuery, setSearchQuery] = useState("");
  const [isDragging, setIsDragging] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [statusMessage, setStatusMessage] = useState<string>("");
  const [errorMsg, setErrorMsg] = useState<string>("");

  // Upload-time automated SES / mailing-list configuration
  const [autoEmail, setAutoEmail] = useState(false);
  const [mailingListInput, setMailingListInput] = useState("");

  // On-demand mailing-list dispatch drawer state
  const [showDispatchForm, setShowDispatchForm] = useState(false);
  const [dispatchListInput, setDispatchListInput] = useState("");
  const [sendToBuyers, setSendToBuyers] = useState(true);
  const [dispatching, setDispatching] = useState(false);

  const fileInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (routeBatchId) {
      setActiveBatchId(routeBatchId);
      return;
    }
    listBatches()
      .then((all) => {
        if (all.length > 0 && !activeBatchId) {
          setActiveBatchId(all[0].batch_id);
        }
      })
      .catch(() => {
        // Ignore initial load error if backend is offline
      });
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
    setStatusMessage("Issuing time-limited S3 Pre-Signed PUT URL...");
    try {
      const presigned = await requestUploadUrl(filename, {
        auto_email: autoEmail,
        mailing_list: mailingListInput,
      });
      setStatusMessage(`Streaming ${presigned.filename} directly to private S3...`);
      await uploadCsvToPresignedUrl(presigned.upload_url, content);
      setStatusMessage(
        `Ingested ${presigned.batch_id}. SQS workers are rendering PDFs & QR proofs in parallel.`,
      );
      setBatch(null);
      setInvoices([]);
      setEmailLogs([]);
      setActiveBatchId(presigned.batch_id);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Batch ingestion failed");
      setStatusMessage("");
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
    setErrorMsg("");
    setDispatching(true);
    try {
      const res = await dispatchBatchEmails(batch.batch_id, {
        mailing_list: dispatchListInput,
        send_to_buyers: sendToBuyers,
      });
      setStatusMessage(
        `Dispatched ${res.dispatched_count} email notification(s) for ${batch.batch_id}.`,
      );
      setShowDispatchForm(false);
      await refreshBatch(batch.batch_id);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Email dispatch failed");
    } finally {
      setDispatching(false);
    }
  }

  const filteredInvoices = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return invoices;
    return invoices.filter(
      (inv) =>
        inv.invoice_number.toLowerCase().includes(q) ||
        inv.invoice_id.toLowerCase().includes(q) ||
        inv.buyer_name.toLowerCase().includes(q) ||
        inv.seller_name.toLowerCase().includes(q),
    );
  }, [invoices, searchQuery]);

  const avgRenderMs =
    batch && batch.completed_count > 0
      ? Math.round((batch.total_render_ms || 0) / batch.completed_count)
      : 0;

  return (
    <div>
      <div className="page-header">
        <div>
          <span className="fig-label">FIG 01 &middot; S3 &rarr; INGEST &rarr; SQS &rarr; LAMBDA &rarr; SES</span>
          <h1 className="page-title">Batch GST Invoice Engine</h1>
          <p className="page-subtitle">
            Stream billing CSVs directly into private Amazon S3 via Pre-Signed PUT URLs. SQS
            fans out parallel Lambda workers to render GST PDFs, record SHA-256 ledger digests, and
            dispatch automated emails.
          </p>
        </div>
        <div className="btn-row">
          <button type="button" className="btn" onClick={handleDownloadSampleCsv}>
            <FileSpreadsheet size={16} aria-hidden="true" />
            Sample CSV (15)
          </button>
          <button
            type="button"
            className="btn btn-primary"
            disabled={uploading}
            onClick={() =>
              handleCsvUpload("demo_batch_25.csv", generateSyntheticDemoCsv(25))
            }
          >
            <Play size={16} aria-hidden="true" />
            Run 25-Invoice Demo
          </button>
        </div>
      </div>

      <section className="card" aria-labelledby="upload-heading">
        <h2 id="upload-heading" className="section-heading">
          <UploadCloud size={18} aria-hidden="true" />
          Ingest GST Batch
        </h2>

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
          <UploadCloud size={30} aria-hidden="true" />
          <p className="dropzone-title">Drop your GST billing CSV here to start batch ingestion</p>
          <p className="dropzone-hint">
            Columns: <span className="chip-mono">invoice_number</span>{" "}
            <span className="chip-mono">seller_gstin</span>{" "}
            <span className="chip-mono">buyer_email</span>{" "}
            <span className="chip-mono">tax_type (INTRA/INTER)</span>{" "}
            <span className="chip-mono">gst_rate</span>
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
            Select CSV File
          </button>
        </div>

        <div className="dispatch-panel">
          <label className="checkbox-row">
            <input
              type="checkbox"
              checked={autoEmail}
              onChange={(e) => setAutoEmail(e.target.checked)}
            />
            <span>
              Auto-email invoice PDFs to buyers and send a completion digest to mailing list (Amazon SES)
            </span>
          </label>
          {autoEmail && (
            <div className="field" style={{ marginBlockStart: "0.75rem" }}>
              <label htmlFor="upload-mailing-list">Finance / Audit Mailing List (optional)</label>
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
              <span className="field-hint">
                Comma-separated emails receive a batch digest once all workers complete.
              </span>
            </div>
          )}
        </div>

        <div aria-live="polite">
          {statusMessage && (
            <div className="alert-box alert-info">
              <CheckCircle2 size={16} aria-hidden="true" />
              <span>{statusMessage}</span>
            </div>
          )}
        </div>
        <div aria-live="assertive">
          {errorMsg && (
            <div className="alert-box alert-error" role="alert">
              <AlertTriangle size={16} aria-hidden="true" />
              <span>{errorMsg}</span>
            </div>
          )}
        </div>
      </section>

      {activeBatchId && (
        <section className="card" aria-labelledby="batch-monitor-heading">
          <div className="table-toolbar">
            <div>
              <span className="fig-label">LIVE BATCH LEDGER</span>
              <h2 id="batch-monitor-heading" className="section-heading" style={{ margin: "0.2rem 0 0" }}>
                Batch <span className="chip-mono">{activeBatchId}</span>
                {batch && <StatusPill status={batch.status} />}
              </h2>
            </div>

            {batch && batch.completed_count > 0 && (
              <div className="btn-row">
                <button
                  type="button"
                  className="btn btn-sm btn-primary"
                  disabled={exporting}
                  onClick={handleExportZip}
                >
                  <Archive size={14} aria-hidden="true" />
                  Export Batch Archive (ZIP)
                </button>
                <button
                  type="button"
                  className="btn btn-sm"
                  disabled={exporting}
                  onClick={handleExportAuditCsv}
                >
                  <FileSpreadsheet size={14} aria-hidden="true" />
                  Audit CSV
                </button>
                <button
                  type="button"
                  className="btn btn-sm"
                  onClick={() => setShowDispatchForm((prev) => !prev)}
                >
                  <Mail size={14} aria-hidden="true" />
                  Dispatch Emails
                </button>
              </div>
            )}
          </div>

          {showDispatchForm && batch && (
            <form onSubmit={handleManualDispatch} className="dispatch-panel" style={{ marginBottom: "1rem" }}>
              <div className="form-row">
                <div className="field">
                  <label htmlFor="dispatch-mailing-list">Mailing List Recipients</label>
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
                <label className="checkbox-row" style={{ paddingBottom: "0.55rem" }}>
                  <input
                    type="checkbox"
                    checked={sendToBuyers}
                    onChange={(e) => setSendToBuyers(e.target.checked)}
                  />
                  <span>Also email each buyer PDF</span>
                </label>
                <button type="submit" className="btn btn-primary" disabled={dispatching}>
                  <Send size={15} aria-hidden="true" />
                  {dispatching ? "Sending..." : "Send Now"}
                </button>
              </div>
            </form>
          )}

          {!batch || batch.status === "PENDING_UPLOAD" ? (
            <p className="page-subtitle">
              Awaiting S3 <span className="chip-mono">ObjectCreated</span> event &rarr; Batch
              Ingest Lambda...
            </p>
          ) : (
            <>
              <div className="progress-block">
                <div className="progress-header">
                  <span>
                    Source: <span className="chip-mono">{batch.filename}</span>
                  </span>
                  <span className="tabular">
                    {batch.completed_count + batch.failed_count} / {batch.total_count} processed
                  </span>
                </div>
                <progress
                  className="batch-progress"
                  value={batch.completed_count + batch.failed_count}
                  max={Math.max(1, batch.total_count)}
                  aria-label="Batch invoice generation progress"
                />
              </div>

              <div className="stats-grid">
                <div className="stat-card">
                  <div className="stat-label">Completed PDFs</div>
                  <div className="stat-value tabular">
                    {batch.completed_count} / {batch.total_count}
                  </div>
                </div>
                <div className="stat-card">
                  <div className="stat-label">Failed / DLQ</div>
                  <div className="stat-value tabular">{batch.failed_count}</div>
                </div>
                <div className="stat-card">
                  <div className="stat-label">Avg Render Latency</div>
                  <div className="stat-value tabular">{avgRenderMs} ms</div>
                </div>
                <div className="stat-card">
                  <div className="stat-label">Total Batch Value</div>
                  <div className="stat-value tabular">{formatInr(batch.total_billed)}</div>
                </div>
              </div>

              <div className="table-toolbar">
                <search>
                  <label htmlFor="invoice-search" className="visually-hidden">
                    Filter invoices by number, ID, buyer, or seller
                  </label>
                  <input
                    id="invoice-search"
                    type="search"
                    className="search-input"
                    placeholder="Filter by invoice #, ID, buyer..."
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                  />
                </search>
                <span className="page-subtitle tabular" style={{ margin: 0 }}>
                  Showing {filteredInvoices.length} of {invoices.length} invoices
                </span>
              </div>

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
                      <th scope="col">Grand Total</th>
                      <th scope="col">Render</th>
                      <th scope="col">PDF Status</th>
                      <th scope="col">Email</th>
                      <th scope="col">Actions</th>
                    </tr>
                  </thead>
                  <tbody>
                    {filteredInvoices.map((inv) => (
                      <tr key={inv.invoice_id}>
                        <th scope="row">
                          <div>{inv.invoice_number}</div>
                          <span className="chip-mono" style={{ marginTop: "0.2rem" }}>
                            {inv.invoice_id}
                          </span>
                        </th>
                        <td data-label="Recipient">
                          <div>{inv.buyer_name}</div>
                          <div style={{ fontSize: "0.78rem", color: "#425466" }}>
                            {inv.buyer_email}
                          </div>
                        </td>
                        <td data-label="Tax Regime" className="tabular">
                          {inv.tax_type === "INTRA" ? "CGST+SGST" : "IGST"} ({inv.gst_rate}%)
                        </td>
                        <td data-label="Grand Total" className="tabular">
                          <strong>{formatInr(inv.total_amount)}</strong>
                        </td>
                        <td data-label="Render" className="tabular">
                          {inv.render_ms ? `${inv.render_ms} ms` : "—"}
                        </td>
                        <td data-label="PDF Status">
                          <StatusPill status={inv.status} />
                        </td>
                        <td data-label="Email">
                          <StatusPill status={inv.email_status || "NOT_SENT"} />
                        </td>
                        <td data-label="Actions">
                          <div className="btn-row">
                            <button
                              type="button"
                              className="btn btn-sm"
                              disabled={inv.status !== "COMPLETED"}
                              onClick={() => handleDownloadPdf(inv.invoice_id)}
                            >
                              <Download size={13} aria-hidden="true" />
                              PDF
                            </button>
                            <Link
                              className="btn btn-sm"
                              to={`/verify/${inv.invoice_id}?sig=${encodeURIComponent(
                                inv.verification_sig || "",
                              )}`}
                            >
                              <ShieldCheck size={13} aria-hidden="true" />
                              Verify
                              <ExternalLink size={12} aria-hidden="true" />
                            </Link>
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              {emailLogs.length > 0 && (
                <div style={{ marginBlockStart: "1.35rem" }}>
                  <h3 className="section-heading">
                    <Mail size={17} aria-hidden="true" />
                    Email Dispatch Log ({emailLogs.length})
                  </h3>
                  <div
                    tabIndex={0}
                    role="region"
                    aria-labelledby="mail-log-caption"
                    className="table-wrapper"
                  >
                    <table className="data-table">
                      <caption id="mail-log-caption" className="visually-hidden">
                        Amazon SES and outbox email dispatch log for batch {batch.batch_id}
                      </caption>
                      <thead>
                        <tr>
                          <th scope="col">Recipient</th>
                          <th scope="col">Type</th>
                          <th scope="col">Status</th>
                          <th scope="col">Detail</th>
                          <th scope="col">Sent At</th>
                        </tr>
                      </thead>
                      <tbody>
                        {emailLogs.map((log) => (
                          <tr key={log.log_id}>
                            <th scope="row">{log.recipient}</th>
                            <td data-label="Type">
                              <span className="chip-mono">{log.kind}</span>
                            </td>
                            <td data-label="Status">
                              <StatusPill status={log.status} />
                            </td>
                            <td data-label="Detail" style={{ color: "#425466" }}>
                              {log.detail}
                            </td>
                            <td data-label="Sent At" className="mono tabular" style={{ fontSize: "0.78rem" }}>
                              {log.sent_at}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}
            </>
          )}
        </section>
      )}
    </div>
  );
}
