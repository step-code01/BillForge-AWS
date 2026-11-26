import { useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { AlertTriangle, Archive, ArrowRight, ExternalLink, Plus, ShieldCheck } from "lucide-react";
import { BatchRecord, getBatchZipUrl, listBatches } from "../api/client";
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

function BatchStatusPill({ status }: { status: string }) {
  let cls = "";
  let dot = "";
  if (status === "COMPLETED") {
    cls = "is-success";
    dot = "dot-success";
  } else if (status === "FAILED" || status === "COMPLETED_WITH_ERRORS") {
    cls = "is-danger";
    dot = "dot-danger";
  } else {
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

export default function OverviewPage() {
  const { isAdmin } = useAuth();
  const { openCreateBatchModal } = useCreateBatchModal();
  const [batches, setBatches] = useState<BatchRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  useEffect(() => {
    listBatches()
      .then((data) => setBatches(data))
      .catch((err) => setError(err instanceof Error ? err.message : "Failed to load workspace"))
      .finally(() => setLoading(false));
  }, []);

  const stats = useMemo(() => {
    let totalPdfs = 0;
    let totalMs = 0;
    let totalBilled = 0;
    for (const b of batches) {
      totalPdfs += b.completed_count || 0;
      totalMs += b.total_render_ms || 0;
      totalBilled += Number(b.total_billed || 0);
    }
    return {
      totalBatches: batches.length,
      totalPdfs,
      avgRenderMs: totalPdfs > 0 ? Math.round(totalMs / totalPdfs) : 0,
      totalBilled,
    };
  }, [batches]);

  async function handleQuickZip(batchId: string) {
    setError("");
    try {
      const res = await getBatchZipUrl(batchId);
      window.open(res.download_url, "_blank", "noopener,noreferrer");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to export ZIP archive");
    }
  }

  const recent = batches.slice(0, 6);

  return (
    <div>
      <header className="topbar">
        <div className="breadcrumb">
          <SidebarReopenButton />
          <span>BillForge</span>
          <span className="breadcrumb-sep">/</span>
          <span className="breadcrumb-current">Overview</span>
        </div>

        <div className="btn-row">
          <Link to="/verify" className="btn">
            <ShieldCheck size={14} aria-hidden="true" />
            Verify Invoice
          </Link>
          {isAdmin && (
            <button type="button" className="btn btn-primary" onClick={openCreateBatchModal}>
              <Plus size={14} aria-hidden="true" />
              Create Batch
            </button>
          )}
        </div>
      </header>

      <div className="workspace-body">
        <div className="batch-header">
          <div>
            <h1 className="page-heading">Console Overview</h1>
            <p className="sub-meta" style={{ margin: "0.2rem 0 0" }}>
              Event-driven batch GST invoicing across S3, SQS, Lambda, DynamoDB, and SES.
            </p>
          </div>
        </div>

        {error && (
          <div className="alert-bar is-error" role="alert">
            <AlertTriangle size={15} aria-hidden="true" />
            <span>{error}</span>
          </div>
        )}

        <div className="kpi-panel">
          <div className="kpi-strip">
            <div className="kpi-cell">
              <div className="kpi-label">Total Batches</div>
              <div className="kpi-value tabular">{stats.totalBatches}</div>
            </div>
            <div className="kpi-cell">
              <div className="kpi-label">PDFs Issued</div>
              <div className="kpi-value tabular">{stats.totalPdfs}</div>
            </div>
            <div className="kpi-cell">
              <div className="kpi-label">Avg Worker Render</div>
              <div className="kpi-value tabular">{stats.avgRenderMs} ms</div>
            </div>
            <div className="kpi-cell">
              <div className="kpi-label">Cumulative Billed</div>
              <div className="kpi-value tabular">{formatInr(stats.totalBilled)}</div>
            </div>
          </div>
        </div>

        <section className="surface-card" aria-labelledby="recent-batches-heading">
          <div className="tab-header">
            <h2
              id="recent-batches-heading"
              style={{ margin: 0, fontSize: "13.5px", fontWeight: 600 }}
            >
              Recent Batch Executions
            </h2>
            {batches.length > 0 && (
              <Link to="/batches" className="btn btn-xs">
                View all
                <ArrowRight size={12} aria-hidden="true" />
              </Link>
            )}
          </div>

          {loading ? (
            <div style={{ padding: "1.5rem" }} className="sub-meta">
              Loading workspace ledger...
            </div>
          ) : recent.length === 0 ? (
            <div style={{ padding: "2.5rem 1.5rem", textAlign: "center" }}>
              <p className="sub-meta" style={{ margin: "0 0 1rem" }}>
                No invoice batches have been run yet. Create a batch to validate a GST CSV and fan
                out PDF rendering across AWS workers.
              </p>
              <Link to="/batches/new" className="btn btn-primary">
                <Plus size={14} aria-hidden="true" />
                Create Batch
              </Link>
            </div>
          ) : (
            <div
              tabIndex={0}
              role="region"
              aria-labelledby="overview-batches-caption"
              className="table-wrapper"
            >
              <table className="data-table">
                <caption id="overview-batches-caption" className="visually-hidden">
                  Recent batch invoice jobs
                </caption>
                <thead>
                  <tr>
                    <th scope="col">Batch ID</th>
                    <th scope="col">Source File</th>
                    <th scope="col" className="num-col">
                      Invoices
                    </th>
                    <th scope="col" className="num-col">
                      Gross Billed
                    </th>
                    <th scope="col">Status</th>
                    <th scope="col" className="num-col">
                      Created At
                    </th>
                    <th scope="col" className="num-col">
                      Actions
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {recent.map((b) => (
                    <tr key={b.batch_id}>
                      <th scope="row" className="mono">
                        {b.batch_id}
                      </th>
                      <td data-label="Source File" className="mono">
                        {b.filename}
                      </td>
                      <td data-label="Invoices" className="num-col tabular">
                        {b.completed_count} / {b.total_count}
                      </td>
                      <td data-label="Gross Billed" className="num-col tabular">
                        <strong>{formatInr(b.total_billed)}</strong>
                      </td>
                      <td data-label="Status">
                        <BatchStatusPill status={b.status} />
                      </td>
                      <td data-label="Created At" className="num-col mono tabular">
                        {b.created_at}
                      </td>
                      <td data-label="Actions" className="num-col">
                        <div className="btn-row" style={{ justifyContent: "flex-end" }}>
                          <button
                            type="button"
                            className="btn btn-xs"
                            disabled={b.completed_count === 0}
                            onClick={() => handleQuickZip(b.batch_id)}
                          >
                            <Archive size={12} aria-hidden="true" />
                            ZIP
                          </button>
                          <Link className="btn btn-xs" to={`/batches/${b.batch_id}`}>
                            Open
                            <ExternalLink size={11} aria-hidden="true" />
                          </Link>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
