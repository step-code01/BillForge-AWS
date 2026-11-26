import {
  createContext,
  FormEvent,
  ReactNode,
  useCallback,
  useContext,
  useRef,
  useState,
} from "react";
import { useNavigate } from "react-router-dom";
import {
  AlertTriangle,
  FileSpreadsheet,
  Play,
  Rocket,
  UploadCloud,
  X,
} from "lucide-react";
import { requestUploadUrl, uploadCsvToPresignedUrl } from "../api/client";
import { useAuth } from "./AuthContext";
import { PreflightResult, preflightParseCsv } from "../utils/csvPreflight";
import { generateSyntheticDemoCsv, SAMPLE_15_CSV } from "../utils/sampleCsv";

interface CreateBatchModalContextValue {
  openCreateBatchModal: () => void;
  closeCreateBatchModal: () => void;
}

const CreateBatchModalContext = createContext<CreateBatchModalContextValue | null>(null);

function formatInr(val: number): string {
  return new Intl.NumberFormat("en-IN", {
    style: "currency",
    currency: "INR",
    maximumFractionDigits: 2,
  }).format(val);
}

export function CreateBatchModalProvider({ children }: { children: ReactNode }) {
  const navigate = useNavigate();
  const { isAdmin } = useAuth();
  const dialogRef = useRef<HTMLDialogElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const [filename, setFilename] = useState("");
  const [csvText, setCsvText] = useState("");
  const [preflight, setPreflight] = useState<PreflightResult | null>(null);
  const [isDragging, setIsDragging] = useState(false);

  const [deliveryMode, setDeliveryMode] = useState<"s3_only" | "ses_auto">("s3_only");
  const [mailingListInput, setMailingListInput] = useState("");
  const [launching, setLaunching] = useState(false);
  const [errorMsg, setErrorMsg] = useState("");

  const resetForm = useCallback(() => {
    setFilename("");
    setCsvText("");
    setPreflight(null);
    setIsDragging(false);
    setDeliveryMode("s3_only");
    setMailingListInput("");
    setLaunching(false);
    setErrorMsg("");
  }, []);

  const closeCreateBatchModal = useCallback(() => {
    dialogRef.current?.close();
    resetForm();
  }, [resetForm]);

  const openCreateBatchModal = useCallback(() => {
    resetForm();
    dialogRef.current?.showModal();
  }, [resetForm]);

  function loadCsvSource(name: string, content: string) {
    setErrorMsg("");
    setFilename(name);
    setCsvText(content);
    setPreflight(preflightParseCsv(content));
  }

  async function handleFileSelected(file: File | undefined) {
    if (!file) return;
    const text = await file.text();
    loadCsvSource(file.name, text);
  }

  function handleDownloadSample() {
    const blob = new Blob([SAMPLE_15_CSV], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "sample_invoices_15.csv";
    a.click();
    URL.revokeObjectURL(url);
  }

  async function handleLaunch(e: FormEvent) {
    e.preventDefault();
    if (!isAdmin || !preflight || preflight.validCount === 0 || !csvText) return;
    setErrorMsg("");
    setLaunching(true);
    try {
      const presigned = await requestUploadUrl(filename || "batch.csv", {
        auto_email: deliveryMode === "ses_auto",
        mailing_list: deliveryMode === "ses_auto" ? mailingListInput : "",
      });
      await uploadCsvToPresignedUrl(presigned.upload_url, csvText);
      window.dispatchEvent(new Event("billforge:batches-updated"));
      const targetBatchId = presigned.batch_id;
      closeCreateBatchModal();
      navigate(`/batches/${targetBatchId}`);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Failed to launch batch job");
      setLaunching(false);
    }
  }

  const canLaunch = Boolean(isAdmin && !launching && preflight && preflight.validCount > 0);

  return (
    <CreateBatchModalContext.Provider value={{ openCreateBatchModal, closeCreateBatchModal }}>
      {children}

      <dialog
        ref={dialogRef}
        aria-labelledby="create-batch-dialog-title"
        className="modal-dialog modal-dialog-wide"
        onCancel={(e) => {
          e.preventDefault();
          closeCreateBatchModal();
        }}
        onClick={(e) => {
          if (e.target === dialogRef.current) {
            closeCreateBatchModal();
          }
        }}
      >
        <div className="modal-header">
          <div>
            <h2 id="create-batch-dialog-title" className="modal-title">
              Create Batch Invoice Job
            </h2>
            <div className="sub-meta">
              Preflight GST CSV locally, configure Amazon SES delivery, and stream directly to S3.
            </div>
          </div>
          <div className="btn-row">
            <button type="button" className="btn btn-xs" onClick={handleDownloadSample}>
              <FileSpreadsheet size={12} aria-hidden="true" />
              Sample CSV
            </button>
            <button
              type="button"
              className="btn btn-xs"
              aria-label="Close create batch modal"
              onClick={closeCreateBatchModal}
            >
              <X size={14} aria-hidden="true" />
            </button>
          </div>
        </div>

        <form onSubmit={handleLaunch} className="modal-body create-batch-modal-body">
          {!isAdmin && (
            <div className="alert-bar is-warning" role="alert" style={{ marginBottom: 0 }}>
              <AlertTriangle size={15} aria-hidden="true" />
              <span>
                Signed in with read-only Auditor role. Batch creation is restricted to Admin
                accounts.
              </span>
            </div>
          )}

          {errorMsg && (
            <div className="alert-bar is-error" role="alert" style={{ marginBottom: 0 }}>
              <AlertTriangle size={15} aria-hidden="true" />
              <span>{errorMsg}</span>
            </div>
          )}

          {/* Step 1: Source Billing CSV */}
          <section className="surface-card" aria-labelledby="modal-step-source-heading">
            <div className="section-card-header">
              <span className="section-num tabular">1</span>
              <div>
                <h3 id="modal-step-source-heading" className="section-card-title">
                  Source Billing CSV &amp; Preflight Validation
                </h3>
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
                  void handleFileSelected(e.dataTransfer.files?.[0]);
                }}
              >
                <UploadCloud size={20} aria-hidden="true" />
                <p style={{ margin: "0.3rem 0 0.2rem", fontWeight: 600 }}>
                  {filename ? (
                    <>
                      Loaded: <span className="mono">{filename}</span>
                    </>
                  ) : (
                    "Drop your GST CSV here, select a file, or load a sample dataset"
                  )}
                </p>
                <p className="sub-meta" style={{ margin: "0 0 0.75rem" }}>
                  Required: invoice_number, seller_gstin, buyer_email, quantity, unit_price,
                  tax_type (INTRA/INTER), gst_rate
                </p>
                <input
                  ref={fileInputRef}
                  id="modal-csv-file-input"
                  type="file"
                  accept=".csv,text/csv"
                  className="visually-hidden"
                  onChange={(e) => {
                    void handleFileSelected(e.target.files?.[0]);
                    e.target.value = "";
                  }}
                />
                <div className="btn-row" style={{ justifyContent: "center" }}>
                  <button
                    type="button"
                    className="btn btn-primary btn-xs"
                    onClick={() => fileInputRef.current?.click()}
                  >
                    {filename ? "Change CSV File" : "Select CSV File"}
                  </button>
                  <button
                    type="button"
                    className="btn btn-xs"
                    onClick={() => loadCsvSource("sample_invoices_15.csv", SAMPLE_15_CSV)}
                  >
                    <FileSpreadsheet size={12} aria-hidden="true" />
                    Load 15-Row Sample
                  </button>
                  <button
                    type="button"
                    className="btn btn-xs"
                    onClick={() =>
                      loadCsvSource("demo_batch_25.csv", generateSyntheticDemoCsv(25))
                    }
                  >
                    <Play size={12} aria-hidden="true" />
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
                          {preflight.errors.slice(0, 6).map((err, idx) => (
                            <li key={`${err.row}-${idx}`}>
                              <span className="mono">Row {err.row}:</span> {err.error}
                            </li>
                          ))}
                        </ul>
                      </div>
                    </div>
                  )}

                  {preflight.previewRows.length > 0 && (
                    <div
                      tabIndex={0}
                      role="region"
                      aria-label="CSV preflight preview"
                      className="table-wrapper"
                      style={{ maxBlockSize: "190px", overflowY: "auto" }}
                    >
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
                  )}
                </>
              )}
            </div>
          </section>

          {/* Step 2: Delivery & Amazon SES */}
          <section className="surface-card" aria-labelledby="modal-step-delivery-heading">
            <div className="section-card-header">
              <span className="section-num tabular">2</span>
              <div>
                <h3 id="modal-step-delivery-heading" className="section-card-title">
                  Delivery &amp; Mailing List (Amazon SES)
                </h3>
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
                      name="modal_delivery_mode"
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
                      name="modal_delivery_mode"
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
                  <label htmlFor="modal-mailing-list">Finance / Audit Mailing List (optional)</label>
                  <input
                    id="modal-mailing-list"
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
          </section>

          <div className="form-footer">
            <button type="button" className="btn" onClick={closeCreateBatchModal}>
              Cancel
            </button>
            <button type="submit" className="btn btn-primary" disabled={!canLaunch}>
              <Rocket size={14} aria-hidden="true" />
              {launching ? "Uploading to S3..." : "Launch Batch Job"}
            </button>
          </div>
        </form>
      </dialog>
    </CreateBatchModalContext.Provider>
  );
}

export function useCreateBatchModal(): CreateBatchModalContextValue {
  const ctx = useContext(CreateBatchModalContext);
  if (!ctx) {
    throw new Error("useCreateBatchModal must be used inside CreateBatchModalProvider");
  }
  return ctx;
}
