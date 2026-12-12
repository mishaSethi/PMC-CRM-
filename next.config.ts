import type { NextConfig } from "next";

const isDev = process.env.NODE_ENV !== "production";

/**
 * Content Security Policy. Everything the CRM loads comes from its own origin
 * (fonts are self-hosted by next/font, recordings and pictures come through
 * /api), so nothing from another site may run, load, frame the CRM or receive
 * a form post. Next.js still needs inline scripts (no per-request nonces with
 * Partial Prerendering); development additionally needs eval for hot reload.
 */
const csp = [
  "default-src 'self'",
  `script-src 'self' 'unsafe-inline'${isDev ? " 'unsafe-eval'" : ""}`,
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob:",
  "font-src 'self' data:",
  "media-src 'self' blob:",
  `connect-src 'self'${isDev ? " ws: wss:" : ""}`,
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "frame-ancestors 'none'",
  "frame-src 'none'",
  "worker-src 'self' blob:",
  "manifest-src 'self'",
  // (No upgrade-insecure-requests: the local Docker app is served over plain http.)
].join("; ");

const securityHeaders = [
  { key: "Content-Security-Policy", value: csp },
  // Clickjacking: never shown inside another site's frame (older browsers ignore frame-ancestors).
  { key: "X-Frame-Options", value: "DENY" },
  { key: "X-Content-Type-Options", value: "nosniff" },
  // Patient and call pages carry ids in their URLs: never send them to other sites.
  { key: "Referrer-Policy", value: "same-origin" },
  { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=(), payment=(), usb=(), interest-cohort=()" },
  { key: "Cross-Origin-Opener-Policy", value: "same-origin" },
  { key: "Cross-Origin-Resource-Policy", value: "same-origin" },
  // Browsers only honour this over HTTPS (the production reverse proxy); harmless on http://localhost.
  { key: "Strict-Transport-Security", value: "max-age=31536000; includeSubDomains" },
];

const nextConfig: NextConfig = {
  async headers() {
    return [{ source: "/:path*", headers: securityHeaders }];
  },
  async redirects() {
    return [
      // Waiting time is part of All Calls now; old links and bookmarks go there.
      { source: "/calls/waiting-time", destination: "/calls#waiting-time", permanent: false },
      // Coaching notes are shown with each call in All Calls; ?staff= is passed on and filters the list to that person.
      { source: "/staff/coaching", destination: "/calls", permanent: false },
      // Call Analysis is part of the Dashboard now; old links keep their filters (the query is passed on).
      { source: "/calls/analysis", destination: "/dashboard", permanent: false },
      // Priority and Normal are filters on the one Missed Opportunities page now (Normal = Medium).
      { source: "/opportunities/priority", destination: "/opportunities?level=priority", permanent: false },
      { source: "/opportunities/normal", destination: "/opportunities?level=medium", permanent: false },
    ];
  },
  // Self-contained server bundle for the production Docker image (docker/Dockerfile).
  output: "standalone",
  cacheComponents: true,
  partialPrefetching: true,
  poweredByHeader: false,
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;
