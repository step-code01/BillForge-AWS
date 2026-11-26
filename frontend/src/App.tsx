import { useCallback, useEffect, useState } from "react";
import { Link, NavLink, Route, Routes, useLocation } from "react-router-dom";
import {
  FileText,
  Home,
  Moon,
  PanelLeftClose,
  ShieldCheck,
  Sun,
} from "lucide-react";
import { BatchRecord, getHealth, listBatches } from "./api/client";
import { BillForgeLogo } from "./components/BillForgeLogo";
import { SidebarContext } from "./context/SidebarContext";
import OverviewPage from "./pages/OverviewPage";
import CreateBatchPage from "./pages/CreateBatchPage";
import DashboardPage from "./pages/DashboardPage";
import BatchesPage from "./pages/BatchesPage";
import VerifyPage from "./pages/VerifyPage";

type ThemeMode = "light" | "dark";

function statusDotClass(status: string): string {
  if (status === "COMPLETED") return "dot-success";
  if (status === "FAILED" || status === "COMPLETED_WITH_ERRORS") return "dot-danger";
  return "dot-warning";
}

function getInitialTheme(): ThemeMode {
  if (typeof document !== "undefined" && document.documentElement.dataset.theme === "dark") {
    return "dark";
  }
  return "light";
}

function getInitialSidebarCollapsed(): boolean {
  try {
    return localStorage.getItem("billforge-sidebar-collapsed") === "true";
  } catch {
    return false;
  }
}

export default function App() {
  const location = useLocation();
  const [runtimeMode, setRuntimeMode] = useState<string>("LOCAL");
  const [sesConfigured, setSesConfigured] = useState<boolean>(false);
  const [recentBatches, setRecentBatches] = useState<BatchRecord[]>([]);
  const [theme, setTheme] = useState<ThemeMode>(getInitialTheme);
  const [sidebarCollapsed, setSidebarCollapsed] = useState<boolean>(getInitialSidebarCollapsed);

  const toggleSidebar = useCallback(() => {
    setSidebarCollapsed((prev) => {
      const next = !prev;
      try {
        localStorage.setItem("billforge-sidebar-collapsed", String(next));
      } catch {
        // Ignore storage errors
      }
      return next;
    });
  }, []);

  const applyTheme = useCallback((next: ThemeMode, persist: boolean) => {
    setTheme(next);
    document.documentElement.dataset.theme = next;
    if (persist) {
      try {
        localStorage.setItem("billforge-theme", next);
      } catch {
        // Ignore storage errors
      }
    }
  }, []);

  useEffect(() => {
    const mq = window.matchMedia("(prefers-color-scheme: dark)");
    const onChange = (e: MediaQueryListEvent) => {
      try {
        if (!localStorage.getItem("billforge-theme")) {
          applyTheme(e.matches ? "dark" : "light", false);
        }
      } catch {
        applyTheme(e.matches ? "dark" : "light", false);
      }
    };
    mq.addEventListener("change", onChange);
    return () => mq.removeEventListener("change", onChange);
  }, [applyTheme]);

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
    <SidebarContext.Provider value={{ collapsed: sidebarCollapsed, toggle: toggleSidebar }}>
      <div className={`console-shell ${sidebarCollapsed ? "is-collapsed" : ""}`}>
        <a href="#main-content" className="skip-link">
          Skip to main content
        </a>

        <aside className="sidebar" aria-label="Workspace" aria-hidden={sidebarCollapsed}>
          <div className="sidebar-top-row">
            <Link to="/" className="sidebar-brand">
              <span className="sidebar-brand-left">
                <span className="brand-mark" aria-hidden="true">
                  <BillForgeLogo size={14} />
                </span>
                <span>BillForge</span>
              </span>
              <span className="env-tag">OPS</span>
            </Link>

            <button
              type="button"
              className="icon-btn"
              aria-label="Collapse sidebar"
              title="Collapse sidebar"
              onClick={toggleSidebar}
            >
              <PanelLeftClose size={15} aria-hidden="true" />
            </button>
          </div>

          <nav className="sidebar-nav" aria-label="Primary">
            <div className="sidebar-section-label">Workspace</div>
            <ul>
              <li>
                <NavLink to="/" end className="sidebar-link">
                  {({ isActive }) => (
                    <>
                      <Home size={15} aria-hidden="true" />
                      <span>Overview</span>
                      {isActive && <span className="visually-hidden">(current)</span>}
                    </>
                  )}
                </NavLink>
              </li>
              <li>
                <NavLink to="/batches" className="sidebar-link">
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
              <div className="sub-meta" style={{ paddingInline: "0.5rem" }}>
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
                        <span className="recent-count tabular">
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

            <button
              type="button"
              className="theme-toggle"
              aria-pressed={theme === "dark"}
              onClick={() => applyTheme(theme === "dark" ? "light" : "dark", true)}
            >
              <span className="theme-toggle-label">
                {theme === "dark" ? (
                  <Moon size={13} aria-hidden="true" />
                ) : (
                  <Sun size={13} aria-hidden="true" />
                )}
                <span>Appearance</span>
              </span>
              <span className="mono">{theme === "dark" ? "DARK" : "LIGHT"}</span>
            </button>
          </footer>
        </aside>

        <div className="workspace-col">
          <main id="main-content" tabIndex={-1}>
            <Routes>
              <Route path="/" element={<OverviewPage />} />
              <Route path="/batches" element={<BatchesPage />} />
              <Route path="/batches/new" element={<CreateBatchPage />} />
              <Route path="/batches/:batchId" element={<DashboardPage />} />
              <Route path="/verify" element={<VerifyPage />} />
              <Route path="/verify/:invoiceId" element={<VerifyPage />} />
            </Routes>
          </main>
        </div>
      </div>
    </SidebarContext.Provider>
  );
}
