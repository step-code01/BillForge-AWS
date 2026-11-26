import { useCallback, useEffect, useState } from "react";
import { Link, NavLink, Route, Routes, useLocation } from "react-router-dom";
import { FileText, History, Layers, ShieldCheck } from "lucide-react";
import { BatchRecord, getHealth, listBatches } from "./api/client";
import DashboardPage from "./pages/DashboardPage";
import BatchesPage from "./pages/BatchesPage";
import VerifyPage from "./pages/VerifyPage";

function statusDotClass(status: string): string {
  if (status === "COMPLETED") return "dot-success";
  if (status === "FAILED" || status === "COMPLETED_WITH_ERRORS") return "dot-danger";
  return "dot-warning";
}

export default function App() {
  const location = useLocation();
  const [runtimeMode, setRuntimeMode] = useState<string>("LOCAL");
  const [sesConfigured, setSesConfigured] = useState<boolean>(false);
  const [recentBatches, setRecentBatches] = useState<BatchRecord[]>([]);

  const loadRecent = useCallback(() => {
    listBatches()
      .then((items) => setRecentBatches(items.slice(0, 5)))
      .catch(() => {});
  }, []);

  useEffect(() => {
    getHealth()
      .then((res) => {
        setRuntimeMode(res.mode.toUpperCase());
        setSesConfigured(Boolean(res.ses_configured));
      })
      .catch(() => setRuntimeMode("OFFLINE"));
  }, []);

  useEffect(() => {
    loadRecent();
    const handler = () => loadRecent();
    window.addEventListener("billforge:batches-updated", handler);
    return () => window.removeEventListener("billforge:batches-updated", handler);
  }, [loadRecent, location.pathname]);

  return (
    <div className="console-shell">
      <a href="#main-content" className="skip-link">
        Skip to main content
      </a>

      <aside className="sidebar" aria-label="Workspace">
        <Link to="/" className="sidebar-brand">
          <span className="sidebar-brand-left">
            <span className="brand-mark" aria-hidden="true">
              <Layers size={14} />
            </span>
            <span>BillForge</span>
          </span>
          <span className="env-tag">OPS</span>
        </Link>

        <nav className="sidebar-nav" aria-label="Primary">
          <div className="sidebar-section-label">Workspace</div>
          <ul>
            <li>
              <NavLink to="/" end className="sidebar-link">
                {({ isActive }) => (
                  <>
                    <FileText size={15} aria-hidden="true" />
                    <span>Batches</span>
                    {isActive && <span className="visually-hidden">(current)</span>}
                  </>
                )}
              </NavLink>
            </li>
            <li>
              <NavLink to="/batches" className="sidebar-link">
                {({ isActive }) => (
                  <>
                    <History size={15} aria-hidden="true" />
                    <span>Ledger History</span>
                    {isActive && <span className="visually-hidden">(current)</span>}
                  </>
                )}
              </NavLink>
            </li>
            <li>
              <NavLink to="/verify" className="sidebar-link">
                {({ isActive }) => (
                  <>
                    <ShieldCheck size={15} aria-hidden="true" />
                    <span>QR Verify</span>
                    {isActive && <span className="visually-hidden">(current)</span>}
                  </>
                )}
              </NavLink>
            </li>
          </ul>
        </nav>

        <div className="sidebar-recent">
          <div className="sidebar-section-label">Recent Batches</div>
          {recentBatches.length === 0 ? (
            <div style={{ paddingInline: "0.5rem", fontSize: "12px", color: "#71717a" }}>
              No batches yet
            </div>
          ) : (
            <ul className="recent-list">
              {recentBatches.map((b) => {
                const isSelected = location.pathname === `/batches/${b.batch_id}`;
                return (
                  <li key={b.batch_id}>
                    <Link
                      to={`/batches/${b.batch_id}`}
                      className={`recent-link ${isSelected ? "is-active" : ""}`}
                    >
                      <span className="recent-meta">
                        <span
                          className={`status-dot ${statusDotClass(b.status)}`}
                          aria-hidden="true"
                        />
                        <span className="recent-id">{b.batch_id}</span>
                      </span>
                      <span className="tabular" style={{ color: "#71717a", fontSize: "11px" }}>
                        {b.completed_count}/{b.total_count}
                      </span>
                    </Link>
                  </li>
                );
              })}
            </ul>
          )}
        </div>

        <footer className="sidebar-footer">
          <div className="sys-row">
            <span>Runtime</span>
            <strong className="mono">{runtimeMode}</strong>
          </div>
          <div className="sys-row">
            <span>Mailer</span>
            <strong className="mono">{sesConfigured ? "SES" : "OUTBOX"}</strong>
          </div>
          <div className="sys-row">
            <span>Secrets</span>
            <strong className="mono">SSM</strong>
          </div>
        </footer>
      </aside>

      <div className="workspace-col">
        <main id="main-content" tabIndex={-1}>
          <Routes>
            <Route path="/" element={<DashboardPage />} />
            <Route path="/batches" element={<BatchesPage />} />
            <Route path="/batches/:batchId" element={<DashboardPage />} />
            <Route path="/verify" element={<VerifyPage />} />
            <Route path="/verify/:invoiceId" element={<VerifyPage />} />
          </Routes>
        </main>
      </div>
    </div>
  );
}
