import { useEffect, useState } from "react";
import { Link, NavLink, Route, Routes } from "react-router-dom";
import { FileCheck2, History, Layers, ShieldCheck } from "lucide-react";
import { getHealth } from "./api/client";
import DashboardPage from "./pages/DashboardPage";
import BatchesPage from "./pages/BatchesPage";
import VerifyPage from "./pages/VerifyPage";

export default function App() {
  const [runtimeMode, setRuntimeMode] = useState<string>("CONNECTING");
  const [sesConfigured, setSesConfigured] = useState<boolean>(false);

  useEffect(() => {
    getHealth()
      .then((res) => {
        setRuntimeMode(res.mode.toUpperCase());
        setSesConfigured(Boolean(res.ses_configured));
      })
      .catch(() => setRuntimeMode("OFFLINE"));
  }, []);

  return (
    <div className="app-shell">
      <a href="#main-content" className="skip-link">
        Skip to main content
      </a>

      <header className="site-header">
        <div className="header-inner">
          <Link to="/" className="brand-link">
            <span className="brand-badge" aria-hidden="true">
              <Layers size={18} />
            </span>
            <span>
              BillForge
              <span className="brand-sub">S3 &middot; SQS &middot; Lambda &middot; DynamoDB &middot; SES</span>
            </span>
          </Link>

          <nav className="site-nav" aria-label="Primary">
            <ul>
              <li>
                <NavLink to="/" end className="nav-link">
                  {({ isActive }) => (
                    <>
                      <FileCheck2 size={16} aria-hidden="true" />
                      <span>Batch Portal</span>
                      {isActive && <span className="visually-hidden">(current)</span>}
                    </>
                  )}
                </NavLink>
              </li>
              <li>
                <NavLink to="/batches" className="nav-link">
                  {({ isActive }) => (
                    <>
                      <History size={16} aria-hidden="true" />
                      <span>Ledger History</span>
                      {isActive && <span className="visually-hidden">(current)</span>}
                    </>
                  )}
                </NavLink>
              </li>
              <li>
                <NavLink to="/verify" className="nav-link">
                  {({ isActive }) => (
                    <>
                      <ShieldCheck size={16} aria-hidden="true" />
                      <span>QR Verify</span>
                      {isActive && <span className="visually-hidden">(current)</span>}
                    </>
                  )}
                </NavLink>
              </li>
            </ul>
          </nav>
        </div>
      </header>

      <main id="main-content" className="main-content" tabIndex={-1}>
        <Routes>
          <Route path="/" element={<DashboardPage />} />
          <Route path="/batches" element={<BatchesPage />} />
          <Route path="/batches/:batchId" element={<DashboardPage />} />
          <Route path="/verify" element={<VerifyPage />} />
          <Route path="/verify/:invoiceId" element={<VerifyPage />} />
        </Routes>
      </main>

      <footer className="site-footer">
        BillForge &bull; UCS531 Cloud Computing &bull; Runtime:{" "}
        <span className="chip-mono">{runtimeMode}</span> &bull; Mailer:{" "}
        <span className="chip-mono">{sesConfigured ? "AMAZON SES" : "OUTBOX SIMULATOR"}</span> &bull;
        Secrets: <span className="chip-mono">SSM PARAMETER STORE</span>
      </footer>
    </div>
  );
}
