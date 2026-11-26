import { FormEvent, useState } from "react";
import { Link } from "react-router-dom";
import { AlertTriangle, KeyRound, ShieldCheck } from "lucide-react";
import { BillForgeLogo } from "../components/BillForgeLogo";
import { useAuth } from "../context/AuthContext";

export default function LoginPage({ runtimeMode }: { runtimeMode: string }) {
  const { signIn } = useAuth();
  const [email, setEmail] = useState("admin@billforge.dev");
  const [password, setPassword] = useState("Admin@123");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState("");

  async function submitCredentials(nextEmail: string, nextPassword: string) {
    setError("");
    setSubmitting(true);
    try {
      await signIn(nextEmail, nextPassword);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Sign-in failed");
    } finally {
      setSubmitting(false);
    }
  }

  function handleSubmit(e: FormEvent) {
    e.preventDefault();
    void submitCredentials(email, password);
  }

  return (
    <div className="login-shell">
      <div className="login-card surface-card">
        <div className="login-header">
          <div className="sidebar-brand-left">
            <span className="brand-mark" aria-hidden="true">
              <BillForgeLogo size={16} />
            </span>
            <span style={{ fontWeight: 600, fontSize: "16px", letterSpacing: "-0.02em" }}>
              BillForge Console
            </span>
          </div>
          <span className="env-tag">{runtimeMode}</span>
        </div>

        <p className="sub-meta" style={{ margin: "0 0 1rem" }}>
          Sign in with an Amazon Cognito RBAC account to access batch invoice operations.
        </p>

        {error && (
          <div className="alert-bar is-error" role="alert" style={{ marginBottom: "0.9rem" }}>
            <AlertTriangle size={15} aria-hidden="true" />
            <span>{error}</span>
          </div>
        )}

        <form onSubmit={handleSubmit} className="form-stack">
          <div className="field">
            <label htmlFor="login-email">Email</label>
            <input
              id="login-email"
              name="email"
              type="email"
              autoComplete="username"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
            />
          </div>

          <div className="field">
            <label htmlFor="login-password">Password</label>
            <input
              id="login-password"
              name="password"
              type="password"
              autoComplete="current-password"
              required
              value={password}
              onChange={(e) => setPassword(e.target.value)}
            />
          </div>

          <button
            type="submit"
            className="btn btn-primary"
            style={{ inlineSize: "100%", justifyContent: "center" }}
            disabled={submitting}
          >
            <KeyRound size={14} aria-hidden="true" />
            {submitting ? "Signing in..." : "Sign In"}
          </button>
        </form>

        <div className="demo-role-box">
          <div className="sidebar-section-label" style={{ paddingInline: 0 }}>
            Role-Based Demo Accounts
          </div>
          <div className="demo-role-grid">
            <button
              type="button"
              className="btn"
              disabled={submitting}
              onClick={() => {
                setEmail("admin@billforge.dev");
                setPassword("Admin@123");
                void submitCredentials("admin@billforge.dev", "Admin@123");
              }}
            >
              <span>Admin (Full)</span>
            </button>
            <button
              type="button"
              className="btn"
              disabled={submitting}
              onClick={() => {
                setEmail("auditor@billforge.dev");
                setPassword("Auditor@123");
                void submitCredentials("auditor@billforge.dev", "Auditor@123");
              }}
            >
              <span>Auditor (Read-Only)</span>
            </button>
          </div>
          <p className="sub-meta" style={{ margin: "0.5rem 0 0", fontSize: "11.5px" }}>
            Admin creates batches, dispatches SES mail, and revokes invoices. Auditor inspects
            ledgers, downloads PDFs/CSV, and receives HTTP 403 on mutations.
          </p>
        </div>

        <div className="login-footer">
          <Link to="/verify" className="btn" style={{ inlineSize: "100%", justifyContent: "center" }}>
            <ShieldCheck size={14} aria-hidden="true" />
            Public QR Verification Portal
          </Link>
        </div>
      </div>
    </div>
  );
}
