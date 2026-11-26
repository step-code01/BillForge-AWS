import { useCallback, useEffect, useState } from "react";
import { Link, NavLink, Route, Routes, useLocation } from "react-router-dom";
import {
  FileText,
  Home,
  LogIn,
  LogOut,
  Moon,
  PanelLeftClose,
  ShieldCheck,
  Sun,
} from "lucide-react";
import { BatchRecord, getHealth, listBatches } from "./api/client";
import { BillForgeLogo } from "./components/BillForgeLogo";
import { AuthProvider, useAuth } from "./context/AuthContext";
import { CreateBatchModalProvider } from "./context/CreateBatchModalContext";
import { SidebarContext } from "./context/SidebarContext";
import OverviewPage from "./pages/OverviewPage";
import CreateBatchPage from "./pages/CreateBatchPage";
import DashboardPage from "./pages/DashboardPage";
import BatchesPage from "./pages/BatchesPage";
import VerifyPage from "./pages/VerifyPage";
import LoginPage from "./pages/LoginPage";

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

function ConsoleShell() {
  const location = useLocation();
  const { user, loading: authLoading, authProvider, signOut } = useAuth();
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
    if (!user) {
      setRecentBatches([]);
      return;
    }
    listBatches()
      .then((items) => setRecentBatches(items.slice(0, 5)))
      .catch(() => {});
  }, [user]);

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

  const isVerifyRoute = location.pathname.startsWith("/verify");

  if (authLoading) {
    return (
      <div className="login-shell">
        <div className="surface-card surface-padded sub-meta">Restoring session...</div>
      </div>
    );
  }

  if (!user && isVerifyRoute) {
    return (
      <SidebarContext.Provider value={{ collapsed: false, toggle: () => {} }}>
        <div className="public-shell">
          <div className="public-banner">
            <Link to="/" className="sidebar-brand" style={{ textDecoration: "none" }}>
              <span className="sidebar-brand-left">
                <span className="brand-mark" aria-hidden="true">
                  <BillForgeLogo size={14} />
                </span>
                <span>BillForge</span>
              </span>
              <span className="env-tag">PUBLIC VERIFY</span>
            </Link>
            <div className="btn-row">
              <button
                type="button"
                className="btn btn-xs"
                onClick={() => applyTheme(theme === "dark" ? "light" : "dark", true)}
              >
                {theme === "dark" ? <Moon size={12} aria-hidden="true" /> : <Sun size={12} aria-hidden="true" />}
                {theme === "dark" ? "Dark" : "Light"}
              </button>
              <Link to="/" className="btn btn-primary btn-xs">
                <LogIn size={12} aria-hidden="true" />
                Console Sign In
              </Link>
            </div>
          </div>
          <main id="main-content" tabIndex={-1}>
            <Routes>
              <Route path="/verify" element={<VerifyPage />} />
              <Route path="/verify/:invoiceId" element={<VerifyPage />} />
            </Routes>
          </main>
        </div>
      </SidebarContext.Provider>
    );
  }

  if (!user) {
    return <LoginPage runtimeMode={runtimeMode} />;
  }

  return (
    <SidebarContext.Provider value={{ collapsed: sidebarCollapsed, toggle: toggleSidebar }}>
      <CreateBatchModalProvider>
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
            <div className="user-card">
              <div className="user-card-row">
                <span className="mono user-email" title={user.email}>
                  {user.email}
                </span>
                <span className={`role-badge ${user.role === "Admin" ? "is-admin" : ""}`}>
                  {user.role.toUpperCase()}
                </span>
              </div>
            </div>

            <div className="sys-row">
              <span>Runtime</span>
              <strong className="mono">{runtimeMode}</strong>
            </div>
            <div className="sys-row">
              <span>Auth</span>
              <strong className="mono">{authProvider.toUpperCase()}</strong>
            </div>
            <div className="sys-row">
              <span>Mailer</span>
              <strong className="mono">{sesConfigured ? "SES" : "OUTBOX"}</strong>
            </div>

            <div className="sidebar-footer-actions">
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
                  <span>{theme === "dark" ? "Dark" : "Light"}</span>
                </span>
              </button>

              <button
                type="button"
                className="theme-toggle"
                onClick={signOut}
                title="Sign out"
              >
                <span className="theme-toggle-label">
                  <LogOut size={13} aria-hidden="true" />
                  <span>Sign Out</span>
                </span>
              </button>
            </div>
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
      </CreateBatchModalProvider>
    </SidebarContext.Provider>
  );
}

export default function App() {
  return (
    <AuthProvider>
      <ConsoleShell />
    </AuthProvider>
  );
}
