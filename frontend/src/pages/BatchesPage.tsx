import { useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { AlertTriangle, Archive, ExternalLink, Plus, RefreshCw } from "lucide-react";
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

export default function BatchesPage() {
  const { isAdmin } = useAuth();
  const { openCreateBatchModal } = useCreateBatchModal();
  const [batches, setBatches] = useState<BatchRecord[]>([]);
  const [searchQuery, setSearchQuery] = useState("");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  async function load() {
    setLoading(true);
    setError("");
    try {
      const data = await listBatches();
      setBatches(data);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to fetch batch history");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    load();
  }, []);

  async function handleQuickZip(batchId: string) {
    setError("");
    try {
      const res = await getBatchZipUrl(batchId);
      window.open(res.download_url, "_blank", "noopener,noreferrer");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to export ZIP archive");
    }
  }

  const filteredBatches = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return batches;
    return batches.filter(
      (b) =>
        b.batch_id.toLowerCase().includes(q) ||
        b.filename.toLowerCase().includes(q) ||
        b.status.toLowerCase().includes(q),
    );
  }, [batches, searchQuery]);

  return (
    <div>
      <header className="topbar">
        <div className="breadcrumb">
          <SidebarReopenButton />
          <span>BillForge</span>
          <span className="breadcrumb-sep">/</span>
          <span className="breadcrumb-current">Batches</span>
        </div>
        <div className="btn-row">
          <search>
            <label htmlFor="batch-history-search" className="visually-hidden">
              Filter batches
            </label>
            <input
              id="batch-history-search"
              type="search"
              className="search-input"
              placeholder="Filter batch ID or filename..."
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
            />
          </search>
          <button type="button" className="btn" onClick={load} disabled={loading}>
            <RefreshCw size={13} aria-hidden="true" />
            Refresh
          </button>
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
            <h1 className="page-heading">Batch Ledger History</h1>
            <p className="sub-meta" style={{ margin: "0.2rem 0 0" }}>
              Queried chronologically via Amazon DynamoDB <span className="mono">GSI1</span> (zero
              table scans).
            </p>
          </div>
        </div>

        {error && (
          <div className="alert-bar is-error" role="alert">
            <AlertTriangle size={15} aria-hidden="true" />
            <span>{error}</span>
          </div>
        )}

        <section className="surface-card" aria-label="Historical batches">
          {loading && batches.length === 0 ? (
            <div style={{ padding: "1.5rem" }} className="sub-meta">
              Querying DynamoDB ledger...
            </div>
          ) : filteredBatches.length === 0 ? (
            <div style={{ padding: "1.5rem" }} className="sub-meta">
              {batches.length === 0 ? (
                <>
                  No batches recorded yet. Ingest a CSV on the <Link to="/">Batches</Link>{" "}
                  workspace.
                </>
              ) : (
                "No batches match your filter."
              )}
            </div>
          ) : (
            <div
              tabIndex={0}
              role="region"
              aria-labelledby="batches-table-caption"
              className="table-wrapper"
            >
              <table className="data-table">
                <caption id="batches-table-caption" className="visually-hidden">
                  Historical CSV invoice batches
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
                  {filteredBatches.map((b) => (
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
