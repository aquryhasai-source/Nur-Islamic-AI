import React, { Suspense } from "react";
import { createRoot } from "react-dom/client";
import { Analytics } from "@vercel/analytics/react";
import "./theme.css";
import NurApp from "./NurApp.jsx";
import Landing from "./Landing.jsx";
import ErrorBoundary from "./ErrorBoundary.jsx";
import { installGlobalErrorHandlers, lazyWithRetry } from "./errorLogger.js";

// Install global error, promise rejection, and Vite preloadError handlers as early as possible.
installGlobalErrorHandlers();

// Lazy-load /admin so normal users never download the admin console code.
const AdminPage = lazyWithRetry(() => import("./AdminPage.jsx"), "admin");

// "/" is the public homepage; "/app" is the app; "/admin" is the private owner console.
// Two cases still open the app directly so nothing that already points at it breaks:
//   • #privacy / #terms (and other page hashes) on "/" — existing shared links
//   • an installed PWA (standalone window) opened at "/" — older installs
const path = window.location.pathname.replace(/\/+$/, "");
const hash = window.location.hash.replace("#", "");
const PAGE_HASHES = ["profile","bookmarks","qibla","calendar","recent","getpro","support","about","prayers","feedback","privacy","terms"];
const standalone = (window.matchMedia && window.matchMedia("(display-mode: standalone)").matches) || window.navigator.standalone;
const showAdmin = path === "/admin" || path.startsWith("/admin/");
const showApp = !showAdmin && (path.startsWith("/app") || PAGE_HASHES.includes(hash) || standalone);

const adminFallback = (
  <div style={{ minHeight: "100vh", display: "flex", alignItems: "center", justifyContent: "center", background: "var(--bg)", color: "var(--gold)", fontFamily: "var(--font-head)", fontSize: "22px" }}>
    Loading…
  </div>
);

createRoot(document.getElementById("root")).render(
  <ErrorBoundary scope={showAdmin ? "admin" : showApp ? "app" : "landing"} fullScreen>
    {showAdmin ? (
      <Suspense fallback={adminFallback}>
        <AdminPage />
      </Suspense>
    ) : showApp ? (
      <NurApp />
    ) : (
      <Landing />
    )}
    {!showAdmin && <Analytics />}
  </ErrorBoundary>
);
