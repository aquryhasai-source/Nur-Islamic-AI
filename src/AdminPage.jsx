import { useState, useEffect, useCallback } from "react";

const SUPABASE_URL = "https://dvcuisgpptxhjgiasqlp.supabase.co";
const SUPABASE_ANON =
  "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImR2Y3Vpc2dwcHR4aGpnaWFzcWxwIiwicm9sZSI6ImFub24iLCJpYXQiOjE3Nzc2MzEzMTMsImV4cCI6MjA5MzIwNzMxM30.18-UGma8qHkfxcllgvnWY4QwXojL_ewvc983o_mciQg";
const ADMIN_API_URL = `${SUPABASE_URL}/functions/v1/admin-api`;
const SESSION_KEY = "nur_admin_session";

function loadSession() {
  try {
    const raw = sessionStorage.getItem(SESSION_KEY);
    if (!raw) return null;
    const s = JSON.parse(raw);
    if (!s?.access_token) return null;
    return s;
  } catch {
    return null;
  }
}

function saveSession(session) {
  try {
    if (session) sessionStorage.setItem(SESSION_KEY, JSON.stringify(session));
    else sessionStorage.removeItem(SESSION_KEY);
  } catch {}
}

function fmtDate(iso) {
  if (!iso) return "—";
  try {
    return new Date(iso).toLocaleString(undefined, {
      month: "short",
      day: "numeric",
      hour: "2-digit",
      minute: "2-digit",
    });
  } catch {
    return String(iso);
  }
}

function buildAiFixPrompt(g, events = []) {
  const sampleDevices = [...new Set((events || []).map((e) => e.device_id).filter(Boolean))].slice(0, 5);
  return [
    `Fix this error in NŪR (aquryhasai-source/Nur-Islamic-AI):`,
    ``,
    `- Severity: ${g.severity}`,
    `- Source: ${g.source}`,
    `- Status: ${g.status}${g.reopen_count > 0 ? ` (reopened ${g.reopen_count}x)` : ""}`,
    `- Fingerprint: ${g.fingerprint}`,
    `- Context: ${g.context || "—"}`,
    `- Page: ${g.page || "—"}`,
    `- App version: ${g.app_version || "—"}`,
    `- Occurrences: ${g.occurrences} across ${g.unique_devices} device(s)`,
    `- First seen: ${g.first_seen_at}`,
    `- Last seen: ${g.last_seen_at}`,
    sampleDevices.length ? `- Sample device IDs: ${sampleDevices.join(", ")}` : null,
    ``,
    `Message:`,
    g.message || "(empty)",
    ``,
    g.stack ? `Stack trace:\n\`\`\`\n${g.stack}\n\`\`\`` : `Stack trace: (none captured)`,
    ``,
    g.meta && Object.keys(g.meta).length ? `Metadata:\n\`\`\`json\n${JSON.stringify(g.meta, null, 2)}\n\`\`\`` : null,
  ]
    .filter((line) => line !== null)
    .join("\n");
}

function Badge({ label, tone = "neutral" }) {
  const palette = {
    critical: { bg: "rgba(180,73,43,0.16)", color: "#D1492A", bdr: "rgba(180,73,43,0.38)" },
    error: { bg: "rgba(214,104,45,0.15)", color: "#B4492B", bdr: "rgba(214,104,45,0.35)" },
    warning: { bg: "rgba(201,168,76,0.18)", color: "var(--gold)", bdr: "var(--line)" },
    ok: { bg: "rgba(23,119,90,0.14)", color: "var(--green)", bdr: "rgba(23,119,90,0.35)" },
    neutral: { bg: "var(--chip)", color: "var(--dim)", bdr: "var(--lineSoft)" },
  };
  const p = palette[tone] || palette.neutral;
  return (
    <span
      style={{
        display: "inline-flex",
        alignItems: "center",
        padding: "2px 8px",
        borderRadius: "999px",
        fontSize: "10.5px",
        fontWeight: 700,
        letterSpacing: "0.5px",
        textTransform: "uppercase",
        background: p.bg,
        color: p.color,
        border: `1px solid ${p.bdr}`,
        whiteSpace: "nowrap",
      }}
    >
      {label}
    </span>
  );
}

export default function AdminPage() {
  const [dark, setDark] = useState(() => {
    try {
      return localStorage.getItem("nur_theme") === "dark";
    } catch {
      return false;
    }
  });
  const [session, setSession] = useState(() => loadSession());
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [authError, setAuthError] = useState("");
  const [authLoading, setAuthLoading] = useState(false);

  const [tab, setTab] = useState("errors");
  const [groups, setGroups] = useState([]);
  const [overview, setOverview] = useState(null);
  const [loading, setLoading] = useState(false);
  const [apiError, setApiError] = useState("");
  const [accessDenied, setAccessDenied] = useState(false);
  const [toast, setToast] = useState("");

  // Filters
  const [statusFilter, setStatusFilter] = useState("all");
  const [severityFilter, setSeverityFilter] = useState("all");
  const [sourceFilter, setSourceFilter] = useState("all");
  const [search, setSearch] = useState(() => {
    try {
      return new URLSearchParams(window.location.search).get("fp") || "";
    } catch {
      return "";
    }
  });
  const [expandedFp, setExpandedFp] = useState(() => {
    try {
      return new URLSearchParams(window.location.search).get("fp") || null;
    } catch {
      return null;
    }
  });
  const [eventCache, setEventCache] = useState({});

  useEffect(() => {
    document.documentElement.classList.toggle("nur-dark", dark);
  }, [dark]);

  const showToast = (msg) => {
    setToast(msg);
    setTimeout(() => setToast(""), 2800);
  };

  const signOut = useCallback(() => {
    saveSession(null);
    setSession(null);
    setGroups([]);
    setOverview(null);
    setAccessDenied(false);
    setApiError("");
  }, []);

  const callAdmin = useCallback(
    async (payload) => {
      if (!session?.access_token) throw new Error("Not signed in");
      const res = await fetch(ADMIN_API_URL, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${session.access_token}`,
        },
        body: JSON.stringify(payload),
      });
      const data = await res.json().catch(() => ({}));
      if (res.status === 401) {
        signOut();
        throw new Error("Session expired. Please sign in again.");
      }
      if (res.status === 403) {
        setAccessDenied(true);
        throw new Error("This account is not authorized to access NŪR Admin.");
      }
      if (!res.ok) {
        throw new Error(data.error || `Request failed (${res.status})`);
      }
      return data;
    },
    [session, signOut]
  );

  const loadData = useCallback(async () => {
    if (!session?.access_token) return;
    setLoading(true);
    setApiError("");
    try {
      const [errRes, ovRes] = await Promise.all([
        callAdmin({
          action: "errors",
          status: statusFilter === "all" ? null : statusFilter,
          severity: severityFilter === "all" ? null : severityFilter,
          source: sourceFilter === "all" ? null : sourceFilter,
          search: search.trim() || null,
          limit: 120,
        }),
        callAdmin({ action: "overview" }),
      ]);
      setGroups(errRes.groups || []);
      setOverview(ovRes);
      setAccessDenied(false);
    } catch (e) {
      setApiError(String(e.message || e));
    } finally {
      setLoading(false);
    }
  }, [session, callAdmin, statusFilter, severityFilter, sourceFilter, search]);

  useEffect(() => {
    if (session?.access_token) loadData();
  }, [session, statusFilter, severityFilter, sourceFilter]); // eslint-disable-line react-hooks/exhaustive-deps

  const handleLogin = async (e) => {
    e.preventDefault();
    setAuthLoading(true);
    setAuthError("");
    try {
      const res = await fetch(`${SUPABASE_URL}/auth/v1/token?grant_type=password`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          apikey: SUPABASE_ANON,
        },
        body: JSON.stringify({ email: email.trim(), password }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.access_token) {
        setAuthError(data.error_description || data.msg || "Invalid email or password.");
        return;
      }
      const next = {
        access_token: data.access_token,
        refresh_token: data.refresh_token,
        user_email: data.user?.email || email.trim(),
      };
      saveSession(next);
      setSession(next);
      setPassword("");
    } catch {
      setAuthError("Connection error. Please try again.");
    } finally {
      setAuthLoading(false);
    }
  };

  const toggleExpand = async (fp) => {
    if (expandedFp === fp) {
      setExpandedFp(null);
      return;
    }
    setExpandedFp(fp);
    if (!eventCache[fp]) {
      try {
        const res = await callAdmin({ action: "error_events", fingerprint: fp });
        setEventCache((prev) => ({ ...prev, [fp]: res.events || [] }));
      } catch {}
    }
  };

  const updateStatus = async (fp, status) => {
    try {
      await callAdmin({ action: "set_status", fingerprint: fp, status });
      setGroups((prev) => prev.map((g) => (g.fingerprint === fp ? { ...g, status } : g)));
      showToast(`Marked as ${status}`);
    } catch (e) {
      showToast(e.message || "Update failed");
    }
  };

  const copyForAiFix = async (g) => {
    const text = buildAiFixPrompt(g, eventCache[g.fingerprint] || []);
    try {
      await navigator.clipboard.writeText(text);
      showToast("Copied full error context for AI fix");
    } catch {
      showToast("Could not copy automatically");
    }
  };

  const sendTestAlert = async () => {
    try {
      await callAdmin({ action: "test_alert" });
      showToast("Test alert sent — check Telegram!");
      setTimeout(loadData, 1500);
    } catch (e) {
      showToast(e.message || "Test alert failed");
    }
  };

  const inputStyle = {
    width: "100%",
    padding: "10px 12px",
    borderRadius: "10px",
    border: "1px solid var(--lineSoft)",
    background: "var(--panel2)",
    color: "var(--text)",
    fontSize: "14px",
    outline: "none",
  };

  // ── Sign-in screen ──────────────────────────────────────────────────────────
  if (!session) {
    return (
      <div style={{ minHeight: "100vh", background: "var(--bg)", display: "flex", alignItems: "center", justifyContent: "center", padding: "20px" }}>
        <div className="card" style={{ width: "100%", maxWidth: "400px", padding: "28px 24px", background: "var(--panel2)", border: "1px solid var(--line)", borderRadius: "20px" }}>
          <div style={{ textAlign: "center", marginBottom: "22px" }}>
            <div style={{ fontFamily: "var(--font-head)", color: "var(--gold)", fontSize: "34px", fontWeight: 700, letterSpacing: "5px", lineHeight: 1 }}>
              NŪR
            </div>
            <div style={{ color: "var(--faint)", fontSize: "11px", letterSpacing: "2px", textTransform: "uppercase", marginTop: "6px" }}>
              Private Admin Console
            </div>
          </div>
          <form onSubmit={handleLogin} style={{ display: "flex", flexDirection: "column", gap: "12px" }}>
            <label style={{ display: "flex", flexDirection: "column", gap: "5px", fontSize: "12px", fontWeight: 700, color: "var(--dim)" }}>
              Email
              <input type="email" required autoComplete="username" value={email} onChange={(e) => setEmail(e.target.value)} style={inputStyle} />
            </label>
            <label style={{ display: "flex", flexDirection: "column", gap: "5px", fontSize: "12px", fontWeight: 700, color: "var(--dim)" }}>
              Password
              <input type="password" required autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} style={inputStyle} />
            </label>
            {authError && (
              <div role="alert" style={{ color: "var(--warn)", fontSize: "13px", fontWeight: 600 }}>
                {authError}
              </div>
            )}
            <button
              type="submit"
              disabled={authLoading}
              style={{
                marginTop: "6px",
                padding: "12px",
                borderRadius: "12px",
                border: "none",
                background: "var(--goldFill)",
                color: "var(--onGold)",
                fontWeight: 800,
                fontSize: "14px",
                cursor: authLoading ? "wait" : "pointer",
              }}
            >
              {authLoading ? "Signing in…" : "Sign in"}
            </button>
          </form>
        </div>
      </div>
    );
  }

  // ── Access denied for signed-in non-admin ───────────────────────────────────
  if (accessDenied) {
    return (
      <div style={{ minHeight: "100vh", background: "var(--bg)", display: "flex", alignItems: "center", justifyContent: "center", padding: "20px" }}>
        <div className="card" style={{ maxWidth: "400px", width: "100%", padding: "28px 24px", textAlign: "center", background: "var(--panel2)" }}>
          <div style={{ fontFamily: "var(--font-head)", color: "var(--warn)", fontSize: "26px", fontWeight: 700, marginBottom: "8px" }}>
            Access Denied
          </div>
          <p style={{ color: "var(--dim)", fontSize: "14px", lineHeight: 1.6, marginBottom: "18px" }}>
            Your account is not authorized to view NŪR Admin data.
          </p>
          <button
            type="button"
            onClick={signOut}
            style={{ padding: "10px 20px", borderRadius: "10px", border: "1px solid var(--line)", background: "transparent", color: "var(--text)", fontWeight: 700, cursor: "pointer" }}
          >
            Sign out
          </button>
        </div>
      </div>
    );
  }

  const tabs = [
    ["errors", "Errors"],
    ["payments", "Payments"],
    ["feedback", "Feedback"],
    ["usage", "Usage"],
    ["reels", "Reels & Cron"],
  ];

  const alertStats = overview?.alerts;

  return (
    <div style={{ minHeight: "100vh", background: "var(--bg)", color: "var(--text)", paddingBottom: "48px" }}>
      {/* Header */}
      <header
        style={{
          position: "sticky",
          top: 0,
          zIndex: 20,
          background: "var(--head)",
          backdropFilter: "blur(14px)",
          borderBottom: "1px solid var(--lineSoft)",
          padding: "12px 16px",
        }}
      >
        <div style={{ maxWidth: "1120px", margin: "0 auto", display: "flex", alignItems: "center", justifyContent: "space-between", gap: "10px", flexWrap: "wrap" }}>
          <div style={{ display: "flex", alignItems: "center", gap: "10px" }}>
            <span style={{ fontFamily: "var(--font-head)", color: "var(--gold)", fontSize: "24px", fontWeight: 700, letterSpacing: "3px" }}>NŪR</span>
            <span className="lbl" style={{ letterSpacing: "1.6px" }}>Admin</span>
          </div>
          <div style={{ display: "flex", alignItems: "center", gap: "8px", flexWrap: "wrap" }}>
            <button
              type="button"
              onClick={() => setDark((d) => !d)}
              style={{ padding: "6px 10px", borderRadius: "9px", border: "1px solid var(--lineSoft)", background: "var(--panel2)", color: "var(--dim)", fontSize: "12px", fontWeight: 600, cursor: "pointer" }}
            >
              {dark ? "Light" : "Dark"}
            </button>
            <button
              type="button"
              onClick={loadData}
              disabled={loading}
              style={{ padding: "6px 10px", borderRadius: "9px", border: "1px solid var(--lineSoft)", background: "var(--panel2)", color: "var(--text)", fontSize: "12px", fontWeight: 700, cursor: "pointer" }}
            >
              {loading ? "…" : "Refresh"}
            </button>
            <button
              type="button"
              onClick={signOut}
              style={{ padding: "6px 10px", borderRadius: "9px", border: "1px solid var(--line)", background: "transparent", color: "var(--gold)", fontSize: "12px", fontWeight: 700, cursor: "pointer" }}
            >
              Sign out
            </button>
          </div>
        </div>
      </header>

      <main style={{ maxWidth: "1120px", margin: "0 auto", padding: "16px" }}>
        {toast && (
          <div style={{ position: "fixed", bottom: "18px", left: "50%", transform: "translateX(-50%)", zIndex: 50, padding: "10px 18px", borderRadius: "999px", background: "var(--text)", color: "var(--bgSolid)", fontSize: "13px", fontWeight: 700, boxShadow: "0 8px 24px rgba(0,0,0,0.25)" }}>
            {toast}
          </div>
        )}

        {apiError && (
          <div role="alert" className="card" style={{ padding: "12px 14px", marginBottom: "14px", borderColor: "var(--warn)", color: "var(--warn)", fontSize: "13px", fontWeight: 600 }}>
            {apiError}
          </div>
        )}

        {/* Quota & summary cards */}
        {alertStats && (
          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(140px, 1fr))", gap: "10px", marginBottom: "16px" }}>
            <div className="card" style={{ padding: "12px 14px" }}>
              <div className="lbl">Errors (24h)</div>
              <div style={{ fontSize: "22px", fontWeight: 800, marginTop: "4px" }}>{alertStats.errors_24h}</div>
            </div>
            <div className="card" style={{ padding: "12px 14px" }}>
              <div className="lbl">Telegram / hr</div>
              <div style={{ fontSize: "22px", fontWeight: 800, marginTop: "4px" }}>
                {alertStats.telegram_last_hour} <span style={{ fontSize: "13px", color: "var(--faint)", fontWeight: 600 }}>/ {alertStats.telegram_hourly_cap}</span>
              </div>
            </div>
            <div className="card" style={{ padding: "12px 14px" }}>
              <div className="lbl">Alert Emails / day</div>
              <div style={{ fontSize: "22px", fontWeight: 800, marginTop: "4px" }}>
                {alertStats.emails_today} <span style={{ fontSize: "13px", color: "var(--faint)", fontWeight: 600 }}>/ {alertStats.email_daily_cap}</span>
              </div>
            </div>
            <div className="card" style={{ padding: "12px 14px", display: "flex", alignItems: "center", justifyContent: "center" }}>
              <button
                type="button"
                onClick={sendTestAlert}
                style={{ width: "100%", padding: "9px 12px", borderRadius: "10px", border: "none", background: "var(--goldFill)", color: "var(--onGold)", fontWeight: 800, fontSize: "12.5px", cursor: "pointer" }}
              >
                Send test alert
              </button>
            </div>
          </div>
        )}

        {/* Nav tabs (scrollable on phone) */}
        <div style={{ display: "flex", gap: "8px", overflowX: "auto", paddingBottom: "8px", marginBottom: "14px" }}>
          {tabs.map(([id, label]) => (
            <button
              key={id}
              type="button"
              onClick={() => setTab(id)}
              style={{
                padding: "8px 14px",
                borderRadius: "999px",
                border: `1px solid ${tab === id ? "var(--gold)" : "var(--lineSoft)"}`,
                background: tab === id ? "var(--active)" : "var(--panel)",
                color: tab === id ? "var(--gold)" : "var(--dim)",
                fontSize: "13px",
                fontWeight: 700,
                cursor: "pointer",
                whiteSpace: "nowrap",
              }}
            >
              {label}
            </button>
          ))}
        </div>

        {/* ── ERRORS TAB ── */}
        {tab === "errors" && (
          <div>
            <div className="card" style={{ padding: "12px", marginBottom: "14px", display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(135px, 1fr))", gap: "8px" }}>
              <select value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)} style={inputStyle}>
                <option value="all">All statuses</option>
                <option value="open">Open</option>
                <option value="fixed">Fixed</option>
                <option value="ignored">Ignored</option>
              </select>
              <select value={severityFilter} onChange={(e) => setSeverityFilter(e.target.value)} style={inputStyle}>
                <option value="all">All severities</option>
                <option value="critical">Critical</option>
                <option value="error">Error</option>
                <option value="warning">Warning</option>
              </select>
              <select value={sourceFilter} onChange={(e) => setSourceFilter(e.target.value)} style={inputStyle}>
                <option value="all">All sources</option>
                <option value="browser">Browser</option>
                <option value="edge">Edge</option>
                <option value="vercel">Vercel</option>
                <option value="cron">Cron</option>
                <option value="github">GitHub</option>
                <option value="uptime">Uptime</option>
              </select>
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  loadData();
                }}
                style={{ display: "flex", gap: "6px" }}
              >
                <input
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Search…"
                  style={inputStyle}
                />
                <button type="submit" style={{ padding: "0 12px", borderRadius: "10px", border: "1px solid var(--line)", background: "var(--chip)", color: "var(--gold)", fontWeight: 700, cursor: "pointer" }}>
                  Go
                </button>
              </form>
            </div>

            {groups.length === 0 ? (
              <div className="card" style={{ padding: "28px", textAlign: "center", color: "var(--dim)", fontSize: "14px" }}>
                {loading ? "Loading errors…" : "No matching errors found."}
              </div>
            ) : (
              <div style={{ display: "flex", flexDirection: "column", gap: "10px" }}>
                {groups.map((g) => {
                  const open = expandedFp === g.fingerprint;
                  const events = eventCache[g.fingerprint] || [];
                  return (
                    <div key={g.fingerprint} className="card" style={{ overflow: "hidden", background: "var(--panel2)" }}>
                      <button
                        type="button"
                        onClick={() => toggleExpand(g.fingerprint)}
                        style={{
                          width: "100%",
                          textAlign: "left",
                          padding: "14px",
                          background: "transparent",
                          border: "none",
                          color: "inherit",
                          cursor: "pointer",
                          display: "flex",
                          flexDirection: "column",
                          gap: "7px",
                        }}
                      >
                        <div style={{ display: "flex", alignItems: "center", gap: "6px", flexWrap: "wrap" }}>
                          <Badge label={g.severity} tone={g.severity === "critical" ? "critical" : g.severity === "warning" ? "warning" : "error"} />
                          <Badge label={g.source} tone="neutral" />
                          <Badge label={g.status} tone={g.status === "fixed" ? "ok" : g.status === "ignored" ? "neutral" : "warning"} />
                          {g.reopen_count > 0 && <Badge label={`Reopened ${g.reopen_count}x`} tone="critical" />}
                          <span style={{ marginLeft: "auto", fontSize: "12px", color: "var(--faint)", fontWeight: 700 }}>
                            {g.occurrences}x · {g.unique_devices} dev
                          </span>
                        </div>
                        <div style={{ fontSize: "14px", fontWeight: 700, lineHeight: 1.45, wordBreak: "break-word" }}>
                          {g.message}
                        </div>
                        <div style={{ fontSize: "12px", color: "var(--faint)", display: "flex", gap: "10px", flexWrap: "wrap" }}>
                          {g.page && <span>Page: <code>{g.page}</code></span>}
                          {g.app_version && <span>v: <code>{g.app_version}</code></span>}
                          <span>Last: {fmtDate(g.last_seen_at)}</span>
                        </div>
                      </button>

                      {open && (
                        <div style={{ borderTop: "1px solid var(--lineSoft)", padding: "14px", background: "var(--panel)", display: "flex", flexDirection: "column", gap: "12px" }}>
                          <div style={{ display: "flex", gap: "8px", flexWrap: "wrap" }}>
                            <button
                              type="button"
                              onClick={() => copyForAiFix(g)}
                              style={{ padding: "8px 13px", borderRadius: "9px", border: "none", background: "var(--goldFill)", color: "var(--onGold)", fontWeight: 800, fontSize: "12.5px", cursor: "pointer" }}
                            >
                              Copy for AI fix
                            </button>
                            {g.status !== "fixed" && (
                              <button
                                type="button"
                                onClick={() => updateStatus(g.fingerprint, "fixed")}
                                style={{ padding: "8px 12px", borderRadius: "9px", border: "1px solid rgba(23,119,90,0.4)", background: "rgba(23,119,90,0.12)", color: "var(--green)", fontWeight: 700, fontSize: "12.5px", cursor: "pointer" }}
                              >
                                Mark fixed
                              </button>
                            )}
                            {g.status !== "open" && (
                              <button
                                type="button"
                                onClick={() => updateStatus(g.fingerprint, "open")}
                                style={{ padding: "8px 12px", borderRadius: "9px", border: "1px solid var(--line)", background: "var(--chip)", color: "var(--gold)", fontWeight: 700, fontSize: "12.5px", cursor: "pointer" }}
                              >
                                Reopen
                              </button>
                            )}
                            {g.status !== "ignored" && (
                              <button
                                type="button"
                                onClick={() => updateStatus(g.fingerprint, "ignored")}
                                style={{ padding: "8px 12px", borderRadius: "9px", border: "1px solid var(--lineSoft)", background: "transparent", color: "var(--dim)", fontWeight: 700, fontSize: "12.5px", cursor: "pointer" }}
                              >
                                Ignore
                              </button>
                            )}
                          </div>

                          <div style={{ fontSize: "12px", color: "var(--dim)", display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(180px, 1fr))", gap: "6px" }}>
                            <div><strong>First seen:</strong> {fmtDate(g.first_seen_at)}</div>
                            <div><strong>Last seen:</strong> {fmtDate(g.last_seen_at)}</div>
                            <div><strong>Context:</strong> <code>{g.context || "—"}</code></div>
                            <div><strong>Fingerprint:</strong> <code style={{ wordBreak: "break-all" }}>{g.fingerprint}</code></div>
                          </div>

                          <div>
                            <div className="lbl" style={{ marginBottom: "5px" }}>Stack trace</div>
                            <pre
                              style={{
                                margin: 0,
                                padding: "10px 12px",
                                borderRadius: "10px",
                                background: "var(--bgSolid)",
                                border: "1px solid var(--lineSoft)",
                                fontSize: "11.5px",
                                lineHeight: 1.5,
                                overflowX: "auto",
                                whiteSpace: "pre-wrap",
                                wordBreak: "break-word",
                              }}
                            >
                              {g.stack || "(no stack trace captured)"}
                            </pre>
                          </div>

                          {g.meta && Object.keys(g.meta).length > 0 && (
                            <div>
                              <div className="lbl" style={{ marginBottom: "5px" }}>Metadata</div>
                              <pre style={{ margin: 0, padding: "10px 12px", borderRadius: "10px", background: "var(--bgSolid)", border: "1px solid var(--lineSoft)", fontSize: "11.5px", overflowX: "auto" }}>
                                {JSON.stringify(g.meta, null, 2)}
                              </pre>
                            </div>
                          )}

                          {events.length > 0 && (
                            <div>
                              <div className="lbl" style={{ marginBottom: "5px" }}>Recent occurrences ({events.length})</div>
                              <div style={{ display: "flex", flexDirection: "column", gap: "4px" }}>
                                {events.slice(0, 8).map((ev) => (
                                  <div key={ev.id} style={{ fontSize: "11.5px", color: "var(--dim)", display: "flex", gap: "8px", flexWrap: "wrap", padding: "5px 8px", borderRadius: "8px", background: "var(--bgSolid)" }}>
                                    <span>{fmtDate(ev.created_at)}</span>
                                    <code>{ev.device_id || "unknown"}</code>
                                    {ev.app_version && <code>{ev.app_version}</code>}
                                    {ev.page && <code>{ev.page}</code>}
                                  </div>
                                ))}
                              </div>
                            </div>
                          )}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}

        {/* ── PAYMENTS TAB ── */}
        {tab === "payments" && overview && (
          <div style={{ display: "flex", flexDirection: "column", gap: "14px" }}>
            <section className="card" style={{ padding: "14px", overflowX: "auto" }}>
              <div className="lbl" style={{ marginBottom: "10px" }}>Subscriptions ({overview.subscriptions.length})</div>
              {overview.subscriptions.length === 0 ? (
                <p style={{ fontSize: "13px", color: "var(--dim)" }}>No subscriptions yet.</p>
              ) : (
                <table style={{ width: "100%", borderCollapse: "collapse", fontSize: "12.5px" }}>
                  <thead>
                    <tr style={{ textAlign: "left", color: "var(--faint)", borderBottom: "1px solid var(--lineSoft)" }}>
                      <th style={{ padding: "6px" }}>ID</th>
                      <th style={{ padding: "6px" }}>Plan</th>
                      <th style={{ padding: "6px" }}>Status</th>
                      <th style={{ padding: "6px" }}>Period End</th>
                      <th style={{ padding: "6px" }}>Updated</th>
                    </tr>
                  </thead>
                  <tbody>
                    {overview.subscriptions.map((s) => (
                      <tr key={s.id} style={{ borderBottom: "1px solid var(--lineSoft)" }}>
                        <td style={{ padding: "7px 6px" }}><code>{s.subscription_id}</code></td>
                        <td style={{ padding: "7px 6px" }}>{s.plan}</td>
                        <td style={{ padding: "7px 6px" }}><Badge label={s.status} tone={s.status === "active" ? "ok" : "warning"} /></td>
                        <td style={{ padding: "7px 6px" }}>{fmtDate(s.current_period_end)}</td>
                        <td style={{ padding: "7px 6px" }}>{fmtDate(s.updated_at)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </section>

            <section className="card" style={{ padding: "14px", overflowX: "auto" }}>
              <div className="lbl" style={{ marginBottom: "10px" }}>Licenses ({overview.licenses.length})</div>
              {overview.licenses.length === 0 ? (
                <p style={{ fontSize: "13px", color: "var(--dim)" }}>No licenses yet.</p>
              ) : (
                <table style={{ width: "100%", borderCollapse: "collapse", fontSize: "12.5px" }}>
                  <thead>
                    <tr style={{ textAlign: "left", color: "var(--faint)", borderBottom: "1px solid var(--lineSoft)" }}>
                      <th style={{ padding: "6px" }}>Email</th>
                      <th style={{ padding: "6px" }}>Code</th>
                      <th style={{ padding: "6px" }}>Provider</th>
                      <th style={{ padding: "6px" }}>Devices</th>
                      <th style={{ padding: "6px" }}>Status</th>
                      <th style={{ padding: "6px" }}>Created</th>
                    </tr>
                  </thead>
                  <tbody>
                    {overview.licenses.map((l) => (
                      <tr key={l.id} style={{ borderBottom: "1px solid var(--lineSoft)" }}>
                        <td style={{ padding: "7px 6px" }}>{l.email_masked}</td>
                        <td style={{ padding: "7px 6px" }}><code>{l.code_masked}</code></td>
                        <td style={{ padding: "7px 6px" }}>{l.provider_ref}</td>
                        <td style={{ padding: "7px 6px" }}>{l.devices_used} / 3</td>
                        <td style={{ padding: "7px 6px" }}><Badge label={l.revoked_at ? "Revoked" : "Active"} tone={l.revoked_at ? "critical" : "ok"} /></td>
                        <td style={{ padding: "7px 6px" }}>{fmtDate(l.created_at)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </section>
          </div>
        )}

        {/* ── FEEDBACK TAB ── */}
        {tab === "feedback" && overview && (
          <div style={{ display: "flex", flexDirection: "column", gap: "10px" }}>
            {overview.feedback.length === 0 ? (
              <div className="card" style={{ padding: "24px", textAlign: "center", color: "var(--dim)" }}>No feedback yet.</div>
            ) : (
              overview.feedback.map((f) => (
                <div key={f.id} className="card" style={{ padding: "14px", background: "var(--panel2)" }}>
                  <div style={{ display: "flex", alignItems: "center", gap: "8px", flexWrap: "wrap", marginBottom: "6px" }}>
                    <Badge label={f.category} tone="warning" />
                    <span style={{ fontSize: "12px", color: "var(--faint)" }}>{fmtDate(f.created_at)}</span>
                    <span style={{ fontSize: "12px", color: "var(--dim)", marginLeft: "auto" }}>
                      {f.has_email ? f.email_masked : "No email"}
                    </span>
                  </div>
                  <p style={{ fontSize: "13.5px", lineHeight: 1.55, whiteSpace: "pre-wrap", wordBreak: "break-word" }}>{f.message}</p>
                  {f.browser && <div style={{ fontSize: "11px", color: "var(--faint)", marginTop: "6px" }}>{f.browser}</div>}
                </div>
              ))
            )}
          </div>
        )}

        {/* ── USAGE TAB ── */}
        {tab === "usage" && overview && (
          <div style={{ display: "flex", flexDirection: "column", gap: "14px" }}>
            <section className="card" style={{ padding: "14px", overflowX: "auto" }}>
              <div className="lbl" style={{ marginBottom: "10px" }}>AI Chats (last 14 days)</div>
              <table style={{ width: "100%", borderCollapse: "collapse", fontSize: "13px" }}>
                <thead>
                  <tr style={{ textAlign: "left", color: "var(--faint)", borderBottom: "1px solid var(--lineSoft)" }}>
                    <th style={{ padding: "6px" }}>Date</th>
                    <th style={{ padding: "6px", textAlign: "right" }}>Chats</th>
                    <th style={{ padding: "6px", textAlign: "right" }}>Devices</th>
                  </tr>
                </thead>
                <tbody>
                  {overview.daily_usage.map((d) => (
                    <tr key={d.date} style={{ borderBottom: "1px solid var(--lineSoft)" }}>
                      <td style={{ padding: "7px 6px" }}>{d.date}</td>
                      <td style={{ padding: "7px 6px", textAlign: "right", fontWeight: 700 }}>{d.chats}</td>
                      <td style={{ padding: "7px 6px", textAlign: "right", color: "var(--dim)" }}>{d.devices}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </section>

            <section className="card" style={{ padding: "14px" }}>
              <div className="lbl" style={{ marginBottom: "10px" }}>Events (last 14 days)</div>
              <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(160px, 1fr))", gap: "8px" }}>
                {Object.entries(overview.event_counts || {})
                  .sort((a, b) => b[1] - a[1])
                  .map(([k, v]) => (
                    <div key={k} style={{ padding: "8px 10px", borderRadius: "10px", background: "var(--bgSolid)", display: "flex", justifyContent: "space-between", fontSize: "12.5px" }}>
                      <span style={{ color: "var(--dim)" }}>{k}</span>
                      <strong>{v}</strong>
                    </div>
                  ))}
              </div>
            </section>
          </div>
        )}

        {/* ── REELS & CRON TAB ── */}
        {tab === "reels" && overview && (
          <div style={{ display: "flex", flexDirection: "column", gap: "14px" }}>
            <section className="card" style={{ padding: "14px", overflowX: "auto" }}>
              <div className="lbl" style={{ marginBottom: "10px" }}>Social Posts Sent</div>
              <table style={{ width: "100%", borderCollapse: "collapse", fontSize: "12.5px" }}>
                <thead>
                  <tr style={{ textAlign: "left", color: "var(--faint)", borderBottom: "1px solid var(--lineSoft)" }}>
                    <th style={{ padding: "6px" }}>Date</th>
                    <th style={{ padding: "6px" }}>Source</th>
                    <th style={{ padding: "6px" }}>FB</th>
                    <th style={{ padding: "6px" }}>IG</th>
                    <th style={{ padding: "6px" }}>Sent At</th>
                  </tr>
                </thead>
                <tbody>
                  {overview.social_posts.map((p) => {
                    const fbErr = p.results?.facebook?.error;
                    const igErr = p.results?.instagram?.error;
                    return (
                      <tr key={p.post_date} style={{ borderBottom: "1px solid var(--lineSoft)" }}>
                        <td style={{ padding: "7px 6px" }}>{p.post_date}</td>
                        <td style={{ padding: "7px 6px" }}><Badge label={p.video_source || "—"} tone={p.video_source === "card" ? "warning" : "ok"} /></td>
                        <td style={{ padding: "7px 6px" }}><Badge label={fbErr ? "Error" : "OK"} tone={fbErr ? "critical" : "ok"} /></td>
                        <td style={{ padding: "7px 6px" }}><Badge label={igErr ? "Error" : "OK"} tone={igErr ? "critical" : "ok"} /></td>
                        <td style={{ padding: "7px 6px" }}>{fmtDate(p.sent_at)}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </section>

            <section className="card" style={{ padding: "14px", overflowX: "auto" }}>
              <div className="lbl" style={{ marginBottom: "10px" }}>Queued Daily Reels</div>
              <table style={{ width: "100%", borderCollapse: "collapse", fontSize: "12.5px" }}>
                <thead>
                  <tr style={{ textAlign: "left", color: "var(--faint)", borderBottom: "1px solid var(--lineSoft)" }}>
                    <th style={{ padding: "6px" }}>Post Date</th>
                    <th style={{ padding: "6px" }}>Hadith ID</th>
                    <th style={{ padding: "6px" }}>Queued At</th>
                  </tr>
                </thead>
                <tbody>
                  {overview.daily_reels.map((r) => (
                    <tr key={r.post_date} style={{ borderBottom: "1px solid var(--lineSoft)" }}>
                      <td style={{ padding: "7px 6px" }}>{r.post_date}</td>
                      <td style={{ padding: "7px 6px" }}>#{r.hadith_id}</td>
                      <td style={{ padding: "7px 6px" }}>{fmtDate(r.created_at)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </section>

            <section className="card" style={{ padding: "14px", overflowX: "auto" }}>
              <div className="lbl" style={{ marginBottom: "10px" }}>pg_cron Health</div>
              <table style={{ width: "100%", borderCollapse: "collapse", fontSize: "12.5px" }}>
                <thead>
                  <tr style={{ textAlign: "left", color: "var(--faint)", borderBottom: "1px solid var(--lineSoft)" }}>
                    <th style={{ padding: "6px" }}>Job</th>
                    <th style={{ padding: "6px" }}>Schedule</th>
                    <th style={{ padding: "6px" }}>Last Status</th>
                    <th style={{ padding: "6px" }}>24h Fails</th>
                    <th style={{ padding: "6px" }}>Last Run</th>
                  </tr>
                </thead>
                <tbody>
                  {overview.cron_health.map((j) => (
                    <tr key={j.jobid} style={{ borderBottom: "1px solid var(--lineSoft)" }}>
                      <td style={{ padding: "7px 6px" }}><code>{j.jobname}</code></td>
                      <td style={{ padding: "7px 6px" }}><code>{j.schedule}</code></td>
                      <td style={{ padding: "7px 6px" }}>
                        <Badge label={j.last_status || "never"} tone={j.last_status === "succeeded" ? "ok" : j.last_status ? "critical" : "neutral"} />
                      </td>
                      <td style={{ padding: "7px 6px", fontWeight: 700, color: Number(j.recent_failures) > 0 ? "var(--warn)" : "var(--green)" }}>
                        {j.recent_failures}
                      </td>
                      <td style={{ padding: "7px 6px" }}>{fmtDate(j.last_run_at)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </section>
          </div>
        )}
      </main>
    </div>
  );
}
