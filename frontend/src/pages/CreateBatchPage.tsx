import { FormEvent, useRef, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import {
  AlertTriangle,
  FileSpreadsheet,
  Play,
  Rocket,
  UploadCloud,
} from "lucide-react";
import { requestUploadUrl, uploadCsvToPresignedUrl } from "../api/client";
import { useAuth } from "../context/AuthContext";
import { SidebarReopenButton } from "../context/SidebarContext";
import { PreflightResult, preflightParseCsv } from "../utils/csvPreflight";
import { SAMPLE_15_CSV, generateSyntheticDemoCsv } from "../utils/sampleCsv";

function formatInr(val: number): string {
  return new Intl.NumberFormat("en-IN", {
    style: "currency",
    currency: "INR",
    maximumFractionDigits: 2,
  }).format(val);
}

export default function CreateBatchPage() {
  const navigate = useNavigate();
  const { isAdmin } = useAuth();
  const fileInputRef = useRef<HTMLInputElement>(null);

  const [filename, setFilename] = useState<string>("");
  const [csvText, setCsvText] = useState<string>("");
  const [preflight, setPreflight] = useState<PreflightResult | null>(null);
  const [isDragging, setIsDragging] = useState(false);

  const [deliveryMode, setDeliveryMode] = useState<"s3_only" | "ses_auto">("s3_only");
  const [mailingListInput, setMailingListInput] = useState("");
  const [launching, setLaunching] = useState(false);
  const [errorMsg, setErrorMsg] = useState("");

  function loadCsvSource(name: string, content: string) {
    setErrorMsg("");
    setFilename(name);
    setCsvText(content);
    setPreflight(preflightParseCsv(content));
  }

  async function handleFileSelected(file: File | undefined) {
    if (!file) return;
    if (!file.name.toLowerCase().endsWith(".csv")) {
      setErrorMsg("Please select a valid .csv billing file.");
      return;
    }
    const text = await file.text();
    loadCsvSource(file.name, text);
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

  async function handleLaunch(e: FormEvent) {
    e.preventDefault();
    if (!preflight || preflight.validCount === 0 || !csvText) return;
    setErrorMsg("");
    setLaunching(true);
    try {
      const presigned = await requestUploadUrl(filename || "batch.csv", {
        auto_email: deliveryMode === "ses_auto",
        mailing_list: deliveryMode === "ses_auto" ? mailingListInput : "",
      });
      await uploadCsvToPresignedUrl(presigned.upload_url, csvText);
      window.dispatchEvent(new Event("billforge:batches-updated"));
      navigate(`/batches/${presigned.batch_id}`);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Failed to launch batch job");
      setLaunching(false);
    }
  }

  const canLaunch = Boolean(isAdmin && !launching && preflight && preflight.validCount > 0);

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
          <span className="breadcrumb-current">Create Batch</span>
        </div>

        <button type="button" className="btn" onClick={handleDownloadSampleCsv}>
          <FileSpreadsheet size={14} aria-hidden="true" />
          Download Sample CSV
        </button>
      </header>

      <div className="workspace-body" style={{ maxInlineSize: "920px" }}>
        <div className="batch-header">
          <div>
            <h1 className="page-heading">Create Batch Invoice Job</h1>
            <p className="sub-meta" style={{ margin: "0.2rem 0 0" }}>
              Validate your GST billing CSV locally, configure Amazon SES delivery, and launch
              asynchronous S3 &rarr; SQS &rarr; Lambda processing.
            </p>
          </div>
        </div>

        {!isAdmin && (
          <div className="alert-bar is-warning" role="alert">
            <AlertTriangle size={15} aria-hidden="true" />
            <span>
              Signed in with read-only Auditor role. Batch creation is restricted to Admin accounts.
            </span>
          </div>
        )}

        {errorMsg && (
          <div className="alert-bar is-error" role="alert">
            <AlertTriangle size={15} aria-hidden="true" />
            <span>{errorMsg}</span>
          </div>
        )}

        <form onSubmit={handleLaunch} className="form-stack">
          {/* Section 1: Source CSV & Client-Side Preflight */}
          <section className="surface-card" aria-labelledby="step-source-heading">
            <div className="section-card-header">
              <span className="section-num tabular">1</span>
              <div>
                <h2 id="step-source-heading" className="section-card-title">
                  Source Billing CSV &amp; Preflight Validation
                </h2>
                <div className="sub-meta">
                  Inspect rows and GST totals before uploading to private Amazon S3.
                </div>
              </div>
            </div>

            <div className="surface-padded form-stack">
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
                <UploadCloud size={22} aria-hidden="true" />
                <p style={{ margin: "0.35rem 0 0.2rem", fontWeight: 600 }}>
                  {filename ? (
                    <>
                      Loaded: <span className="mono">{filename}</span>
                    </>
                  ) : (
                    "Drop your GST CSV here, select a file, or load a sample dataset"
                  )}
                </p>
                <p className="sub-meta" style={{ margin: "0 0 0.85rem" }}>
                  Required: invoice_number, seller_gstin, buyer_email, quantity, unit_price,
                  tax_type (INTRA/INTER), gst_rate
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
                <div className="btn-row" style={{ justifyContent: "center" }}>
                  <button
                    type="button"
                    className="btn btn-primary"
                    onClick={() => fileInputRef.current?.click()}
                  >
                    {filename ? "Change CSV File" : "Select CSV File"}
                  </button>
                  <button
                    type="button"
                    className="btn"
                    onClick={() => loadCsvSource("sample_invoices_15.csv", SAMPLE_15_CSV)}
                  >
                    <FileSpreadsheet size={13} aria-hidden="true" />
                    Load 15-Row Sample
                  </button>
                  <button
                    type="button"
                    className="btn"
                    onClick={() =>
                      loadCsvSource("demo_batch_25.csv", generateSyntheticDemoCsv(25))
                    }
                  >
                    <Play size={13} aria-hidden="true" />
                    Generate 25-Row Demo
                  </button>
                </div>
              </div>

              {preflight && (
                <>
                  <div className="kpi-panel" style={{ marginBottom: 0 }}>
                    <div className="kpi-strip">
                      <div className="kpi-cell">
                        <div className="kpi-label">Valid Rows</div>
                        <div className="kpi-value tabular">{preflight.validCount}</div>
                      </div>
                      <div className="kpi-cell">
                        <div className="kpi-label">Skipped Rows</div>
                        <div className="kpi-value tabular">{preflight.errorCount}</div>
                      </div>
                      <div className="kpi-cell">
                        <div className="kpi-label">Estimated GST</div>
                        <div className="kpi-value tabular">{formatInr(preflight.estimatedTax)}</div>
                      </div>
                      <div className="kpi-cell">
                        <div className="kpi-label">Estimated Gross</div>
                        <div className="kpi-value tabular">
                          {formatInr(preflight.estimatedTotal)}
                        </div>
                      </div>
                    </div>
                  </div>

                  {preflight.errors.length > 0 && (
                    <div
                      className={`alert-bar ${
                        preflight.validCount === 0 ? "is-error" : "is-warning"
                      }`}
                      role="alert"
                      style={{ marginBottom: 0, alignItems: "flex-start" }}
                    >
                      <AlertTriangle
                        size={15}
                        aria-hidden="true"
                        style={{ flexShrink: 0, marginTop: "2px" }}
                      />
                      <div>
                        <strong>Preflight Validation Issues ({preflight.errorCount})</strong>
                        <ul className="error-list">
                          {preflight.errors.map((err, idx) => (
                            <li key={`${err.row}-${idx}`}>
                              <span className="mono">Row {err.row}:</span> {err.error}
                            </li>
                          ))}
                        </ul>
                      </div>
                    </div>
                  )}

                  {preflight.previewRows.length > 0 && (
                    <div className="surface-card">
                      <div
                        className="sub-meta"
                        style={{
                          padding: "0.45rem 0.85rem",
                          borderBottom: "1px solid var(--border)",
                          fontWeight: 600,
                        }}
                      >
                        Preview (first {preflight.previewRows.length} of {preflight.validCount}{" "}
                        valid rows)
                      </div>
                      <div className="table-wrapper">
                        <table className="data-table">
                          <thead>
                            <tr>
                              <th scope="col">Invoice #</th>
                              <th scope="col">Recipient</th>
                              <th scope="col">Regime</th>
                              <th scope="col" className="num-col">
                                Est. Total
                              </th>
                            </tr>
                          </thead>
                          <tbody>
                            {preflight.previewRows.map((row) => (
                              <tr key={row.invoice_number}>
                                <th scope="row" className="mono">
                                  {row.invoice_number}
                                </th>
                                <td data-label="Recipient">{row.buyer_name}</td>
                                <td data-label="Regime" className="tabular">
                                  {row.tax_type} ({row.gst_rate}%)
                                </td>
                                <td data-label="Est. Total" className="num-col tabular">
                                  {formatInr(row.total_amount)}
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
            </div>
          </section>

          {/* Section 2: Delivery & Amazon SES */}
          <section className="surface-card" aria-labelledby="step-delivery-heading">
            <div className="section-card-header">
              <span className="section-num tabular">2</span>
              <div>
                <h2 id="step-delivery-heading" className="section-card-title">
                  Delivery &amp; Mailing List (Amazon SES)
                </h2>
                <div className="sub-meta">
                  Choose whether workers only archive PDFs in S3 or also dispatch emails.
                </div>
              </div>
            </div>

            <div className="surface-padded form-stack">
              <fieldset className="radio-fieldset">
                <legend className="visually-hidden">Delivery method</legend>
                <div className="radio-grid">
                  <label
                    className={`radio-card ${deliveryMode === "s3_only" ? "is-selected" : ""}`}
                  >
                    <input
                      type="radio"
                      name="delivery_mode"
                      value="s3_only"
                      checked={deliveryMode === "s3_only"}
                      onChange={() => setDeliveryMode("s3_only")}
                    />
                    <div>
                      <div style={{ fontWeight: 600 }}>Private S3 Storage Only</div>
                      <div className="sub-meta">
                        Store encrypted PDFs in S3 for Pre-Signed URL &amp; batch ZIP download.
                      </div>
                    </div>
                  </label>

                  <label
                    className={`radio-card ${deliveryMode === "ses_auto" ? "is-selected" : ""}`}
                  >
                    <input
                      type="radio"
                      name="delivery_mode"
                      value="ses_auto"
                      checked={deliveryMode === "ses_auto"}
                      onChange={() => setDeliveryMode("ses_auto")}
                    />
                    <div>
                      <div style={{ fontWeight: 600 }}>Auto-Email via Amazon SES</div>
                      <div className="sub-meta">
                        Attach each PDF to buyer emails and send a completion digest to a mailing
                        list.
                      </div>
                    </div>
                  </label>
                </div>
              </fieldset>

              {deliveryMode === "ses_auto" && (
                <div className="field">
                  <label htmlFor="create-mailing-list">
                    Finance / Audit Mailing List (optional)
                  </label>
                  <input
                    id="create-mailing-list"
                    name="mailing_list"
                    type="text"
                    placeholder="treasurer@club.edu, audit@company.in"
                    autoCorrect="off"
                    autoCapitalize="none"
                    spellCheck={false}
                    value={mailingListInput}
                    onChange={(e) => setMailingListInput(e.target.value)}
                  />
                  <span className="sub-meta">
                    Comma-separated addresses receive a batch digest once all SQS workers finish.
                  </span>
                </div>
              )}
            </div>
          </section>

          <div className="form-footer">
            <Link to="/" className="btn">
              Cancel
            </Link>
            <button type="submit" className="btn btn-primary" disabled={!canLaunch}>
              <Rocket size={14} aria-hidden="true" />
              {launching ? "Uploading to S3..." : "Launch Batch Job"}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
