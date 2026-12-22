import React from "react";
import { clearChunkReloadGuard, isChunkLoadError, reportError, tryReloadOnceForChunkError } from "./errorLogger.js";

export default class ErrorBoundary extends React.Component {
  constructor(props) {
    super(props);
    this.state = { hasError: false, isChunk: false, retrying: false };
  }

  static getDerivedStateFromError(error) {
    return {
      hasError: true,
      isChunk: isChunkLoadError(error),
    };
  }

  componentDidCatch(error, info) {
    const scope = this.props.scope || "app";
    if (isChunkLoadError(error)) {
      const reloading = tryReloadOnceForChunkError(`boundary_${scope}`);
      if (reloading) {
        this.setState({ retrying: true });
        return;
      }
    }
    const componentStack = info?.componentStack ? `\n${info.componentStack}` : "";
    reportError(error, {
      context: `boundary_${scope}`,
      severity: "error",
      stack: `${error?.stack || ""}${componentStack}`,
      meta: { scope, is_chunk: isChunkLoadError(error) },
    });
  }

  handleReload = () => {
    clearChunkReloadGuard();
    try {
      window.location.reload();
    } catch {}
  };

  handleBack = () => {
    this.setState({ hasError: false, isChunk: false, retrying: false });
    if (typeof this.props.onBack === "function") {
      this.props.onBack();
    }
  };

  render() {
    if (!this.state.hasError) return this.props.children;

    if (this.state.retrying) {
      return (
        <div
          style={{
            flex: 1,
            display: "flex",
            flexDirection: "column",
            alignItems: "center",
            justifyContent: "center",
            padding: "32px 24px",
            textAlign: "center",
            color: "var(--dim)",
            background: "var(--bg)",
            minHeight: this.props.fullScreen ? "100vh" : "240px",
          }}
        >
          <div style={{ fontFamily: "var(--font-head)", color: "var(--gold)", fontSize: "26px", fontWeight: 700, marginBottom: "8px" }}>
            Updating NŪR…
          </div>
          <p style={{ fontSize: "14px", maxWidth: "340px", lineHeight: 1.6 }}>
            A newer version of NŪR is ready. Refreshing this page for you.
          </p>
        </div>
      );
    }

    const isChunk = this.state.isChunk;
    return (
      <div
        role="alert"
        style={{
          flex: 1,
          display: "flex",
          flexDirection: "column",
          alignItems: "center",
          justifyContent: "center",
          padding: "32px 24px",
          textAlign: "center",
          color: "var(--text)",
          background: "var(--bg)",
          minHeight: this.props.fullScreen ? "100vh" : "280px",
        }}
      >
        <div
          className="card"
          style={{
            maxWidth: "420px",
            width: "100%",
            padding: "28px 24px",
            border: "1px solid var(--line)",
            background: "var(--panel2)",
            borderRadius: "20px",
          }}
        >
          <div
            style={{
              fontFamily: "var(--font-head)",
              color: "var(--gold)",
              fontSize: "28px",
              fontWeight: 700,
              marginBottom: "10px",
            }}
          >
            {isChunk ? "NŪR was just updated" : "Something went wrong"}
          </div>
          <p style={{ color: "var(--dim)", fontSize: "14px", lineHeight: 1.65, marginBottom: "22px" }}>
            {isChunk
              ? "This page couldn't load because a newer version of NŪR is live. Reload to get the latest copy."
              : "We ran into an unexpected problem showing this section. Please reload the page to try again."}
          </p>
          <div style={{ display: "flex", gap: "10px", justifyContent: "center", flexWrap: "wrap" }}>
            <button
              type="button"
              onClick={this.handleReload}
              style={{
                padding: "11px 22px",
                borderRadius: "12px",
                border: "none",
                background: "var(--goldFill)",
                color: "var(--onGold)",
                fontWeight: 700,
                fontSize: "14px",
                cursor: "pointer",
              }}
            >
              Reload page
            </button>
            {typeof this.props.onBack === "function" && (
              <button
                type="button"
                onClick={this.handleBack}
                style={{
                  padding: "11px 20px",
                  borderRadius: "12px",
                  border: "1px solid var(--line)",
                  background: "transparent",
                  color: "var(--text)",
                  fontWeight: 600,
                  fontSize: "14px",
                  cursor: "pointer",
                }}
              >
                Go back
              </button>
            )}
          </div>
        </div>
      </div>
    );
  }
}
