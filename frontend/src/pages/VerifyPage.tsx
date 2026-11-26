import { FormEvent, useEffect, useRef, useState } from "react";
import { useNavigate, useParams, useSearchParams } from "react-router-dom";
import {
  AlertOctagon,
  CheckCircle2,
  FileCheck,
  Search,
  ShieldAlert,
  ShieldCheck,
  Upload,
} from "lucide-react";
import { VerifyResponse, verifyInvoice } from "../api/client";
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

  const [pdfHash, setPdfHash] = useState<string>("");
  const [checkedFileName, setCheckedFileName] = useState<string>("");
  const pdfInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    setLookupId(routeInvoiceId || "");
    setLookupSig(sigFromUrl);
    setPdfHash("");
    setCheckedFileName("");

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

  const expectedPdfHash = result?.invoice?.pdf_sha256 || "";
  const pdfMatch = Boolean(pdfHash && expectedPdfHash && pdfHash === expectedPdfHash);

  return (
    <div>
      <div className="page-header">
        <div>
          <span className="fig-label">FIG 03 &middot; HMAC-SHA256 + CLIENT WEB CRYPTO AUDIT</span>
          <h1 className="page-title">Invoice Authenticity Certificate</h1>
          <p className="page-subtitle">
            O(1) DynamoDB ledger lookup via API Gateway, paired with zero-upload browser SHA-256
            binary verification against the authoritative PDF digest.
          </p>
        </div>
      </div>

      <section className="card" aria-labelledby="lookup-heading">
        <h2 id="lookup-heading" className="section-heading">
          <Search size={17} aria-hidden="true" />
          Inspect Ledger Record
        </h2>
        <form onSubmit={handleManualSubmit} className="form-row">
          <div className="field">
            <label htmlFor="verify-invoice-id">Invoice ID</label>
            <input
              id="verify-invoice-id"
              name="invoice_id"
              type="text"
              required
              placeholder="e.g. INV-A1B2C3D4"
              autoCorrect="off"
              autoCapitalize="none"
              spellCheck={false}
              value={lookupId}
              onChange={(e) => setLookupId(e.target.value)}
            />
          </div>
          <div className="field">
            <label htmlFor="verify-sig">HMAC Signature (from QR Payload)</label>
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
            <ShieldCheck size={16} aria-hidden="true" />
            Verify Proof
          </button>
        </form>
      </section>

      {error && (
        <div className="alert-box alert-error" role="alert">
          <ShieldAlert size={18} aria-hidden="true" />
          <span>{error}</span>
        </div>
      )}

      {loading && (
        <section className="card">
          <p className="page-subtitle">Validating cryptographic signature against DynamoDB...</p>
        </section>
      )}

      {result && !loading && (
        <section className="card" aria-labelledby="certificate-heading">
          <h2 id="certificate-heading" className="visually-hidden">
            Verification Result
          </h2>

          {result.status === "VERIFIED" && (
            <div className="verify-banner verified" role="status">
              <CheckCircle2 size={26} aria-hidden="true" />
              <div>
                <strong style={{ fontSize: "1.05rem", letterSpacing: "-0.01em" }}>
                  Cryptographic Proof Verified &middot; 0 Discrepancies
                </strong>
                <p style={{ margin: "0.2rem 0 0", fontSize: "0.9rem" }}>{result.message}</p>
              </div>
            </div>
          )}

          {result.status === "TAMPERED" && (
            <div className="verify-banner tampered" role="alert">
              <AlertOctagon size={26} aria-hidden="true" />
              <div>
                <strong style={{ fontSize: "1.05rem", letterSpacing: "-0.01em" }}>
                  Tamper Warning &middot; HMAC Signature Mismatch
                </strong>
                <p style={{ margin: "0.2rem 0 0", fontSize: "0.9rem" }}>{result.message}</p>
              </div>
            </div>
          )}

          {result.status === "NOT_FOUND" && (
            <div className="verify-banner not-found" role="alert">
              <ShieldAlert size={26} aria-hidden="true" />
              <div>
                <strong style={{ fontSize: "1.05rem", letterSpacing: "-0.01em" }}>
                  Ledger Record Not Found
                </strong>
                <p style={{ margin: "0.2rem 0 0", fontSize: "0.9rem" }}>{result.message}</p>
              </div>
            </div>
          )}

          {result.invoice && (
            <>
              <div className="kv-grid">
                <div className="kv-item">
                  <div className="kv-label">Invoice Number &amp; ID</div>
                  <div className="kv-val">
                    <strong>{result.invoice.invoice_number}</strong>{" "}
                    <span className="chip-mono">{result.invoice.invoice_id}</span>
                  </div>
                </div>
                <div className="kv-item">
                  <div className="kv-label">Seller (GSTIN)</div>
                  <div className="kv-val">
                    <div>{result.invoice.seller_name}</div>
                    <span className="chip-mono" style={{ marginTop: "0.2rem" }}>
                      {result.invoice.seller_gstin}
                    </span>
                  </div>
                </div>
                <div className="kv-item">
                  <div className="kv-label">Recipient (GSTIN)</div>
                  <div className="kv-val">
                    <div>{result.invoice.buyer_name}</div>
                    <span className="chip-mono" style={{ marginTop: "0.2rem" }}>
                      {result.invoice.buyer_gstin}
                    </span>
                  </div>
                </div>
                <div className="kv-item">
                  <div className="kv-label">Issue / Due Date</div>
                  <div className="kv-val tabular">
                    {result.invoice.issue_date} &rarr; {result.invoice.due_date}
                  </div>
                </div>
                <div className="kv-item">
                  <div className="kv-label">Taxable Value + GST</div>
                  <div className="kv-val tabular">
                    {formatInr(result.invoice.subtotal)} + {formatInr(result.invoice.tax_amount)} (
                    {result.invoice.tax_type} {result.invoice.gst_rate}%)
                  </div>
                </div>
                <div className="kv-item">
                  <div className="kv-label">Grand Total</div>
                  <div className="kv-val tabular" style={{ fontSize: "1.15rem", fontWeight: 600 }}>
                    {formatInr(result.invoice.total_amount)}
                  </div>
                </div>
                <div className="kv-item" style={{ gridColumn: "1 / -1" }}>
                  <div className="kv-label">Authoritative PDF SHA-256 Digest (DynamoDB)</div>
                  <div className="kv-val">
                    <span className="chip-mono" style={{ wordBreak: "break-all" }}>
                      {result.invoice.pdf_sha256 || "Pending worker completion"}
                    </span>
                  </div>
                </div>
              </div>

              {result.invoice.pdf_sha256 && (
                <div
                  style={{
                    marginBlockStart: "1.35rem",
                    paddingTop: "1.15rem",
                    borderTop: "1px solid var(--border)",
                  }}
                >
                  <h3 className="section-heading">
                    <FileCheck size={17} aria-hidden="true" />
                    PDF Binary Integrity Check (Browser Web Crypto)
                  </h3>
                  <p className="page-subtitle" style={{ marginBottom: "0.85rem" }}>
                    Select the received PDF file to compute its SHA-256 digest locally in your
                    browser and compare byte-for-byte against the DynamoDB record.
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
                  <button
                    type="button"
                    className="btn"
                    onClick={() => pdfInputRef.current?.click()}
                  >
                    <Upload size={15} aria-hidden="true" />
                    Verify Received PDF File
                  </button>

                  {pdfHash && (
                    <div
                      className={`alert-box ${pdfMatch ? "alert-success" : "alert-error"}`}
                      role="status"
                      style={{ marginTop: "0.9rem" }}
                    >
                      {pdfMatch ? (
                        <CheckCircle2 size={18} aria-hidden="true" />
                      ) : (
                        <AlertOctagon size={18} aria-hidden="true" />
                      )}
                      <div>
                        <strong>
                          {pdfMatch
                            ? `SHA-256 Digest Match · 0 Discrepancies (${checkedFileName})`
                            : `SHA-256 Mismatch · File Altered After Issuance (${checkedFileName})`}
                        </strong>
                        <div style={{ marginTop: "0.25rem" }}>
                          <span className="chip-mono" style={{ wordBreak: "break-all" }}>
                            Computed: {pdfHash}
                          </span>
                        </div>
                      </div>
                    </div>
                  )}
                </div>
              )}
            </>
          )}
        </section>
      )}
    </div>
  );
}
