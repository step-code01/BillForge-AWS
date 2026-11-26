import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { AlertTriangle, ExternalLink, RefreshCw } from "lucide-react";
import { BatchRecord, listBatches } from "../api/client";

function formatInr(val: string | number): string {
  return new Intl.NumberFormat("en-IN", {
    style: "currency",
    currency: "INR",
    maximumFractionDigits: 2,
  }).format(Number(val || 0));
}

function BatchStatusPill({ status }: { status: string }) {
  let tone = "status-info";
  if (status === "COMPLETED") tone = "status-success";
  else if (status === "FAILED" || status === "COMPLETED_WITH_ERRORS") tone = "status-danger";
  return (
    <span className={`status-pill ${tone}`}>
      <span className="status-dot" aria-hidden="true" />
      <span>{status}</span>
    </span>
  );
}

export default function BatchesPage() {
  const [batches, setBatches] = useState<BatchRecord[]>([]);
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

  return (
    <div>
      <div className="page-header">
        <div>
          <span className="fig-label">FIG 02 &middot; DYNAMODB GSI1 QUERY (ZERO SCANS)</span>
          <h1 className="page-title">Batch Ledger History</h1>
          <p className="page-subtitle">
            Chronological index of processed billing batches queried directly from Amazon DynamoDB{" "}
            <span className="chip-mono">GSI1</span>.
          </p>
        </div>
        <button type="button" className="btn" onClick={load} disabled={loading}>
          <RefreshCw size={15} aria-hidden="true" />
          Refresh
        </button>
      </div>

      <section className="card" aria-labelledby="history-heading">
        <h2 id="history-heading" className="visually-hidden">
          Historical Batches
        </h2>

        {error && (
          <div className="alert-box alert-error" role="alert">
            <AlertTriangle size={17} aria-hidden="true" />
            <span>{error}</span>
          </div>
        )}

        {loading && batches.length === 0 ? (
          <p className="page-subtitle">Querying DynamoDB ledger...</p>
        ) : batches.length === 0 ? (
          <p className="page-subtitle">
            No batches recorded yet. Ingest a CSV on the <Link to="/">Batch Portal</Link>.
          </p>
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
                  <th scope="col">Invoices</th>
                  <th scope="col">Total Billed</th>
                  <th scope="col">Status</th>
                  <th scope="col">Created At</th>
                  <th scope="col">Inspect</th>
                </tr>
              </thead>
              <tbody>
                {batches.map((b) => (
                  <tr key={b.batch_id}>
                    <th scope="row">
                      <span className="chip-mono">{b.batch_id}</span>
                    </th>
                    <td data-label="Source File" className="mono">
                      {b.filename}
                    </td>
                    <td data-label="Invoices" className="tabular">
                      {b.completed_count} / {b.total_count}
                    </td>
                    <td data-label="Total Billed" className="tabular">
                      <strong>{formatInr(b.total_billed)}</strong>
                    </td>
                    <td data-label="Status">
                      <BatchStatusPill status={b.status} />
                    </td>
                    <td data-label="Created At" className="mono tabular" style={{ fontSize: "0.78rem" }}>
                      {b.created_at}
                    </td>
                    <td data-label="Inspect">
                      <Link className="btn btn-sm" to={`/batches/${b.batch_id}`}>
                        Open
                        <ExternalLink size={13} aria-hidden="true" />
                      </Link>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
