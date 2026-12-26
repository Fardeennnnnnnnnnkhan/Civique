import path from "node:path";
import type { NextConfig } from "next";

const development = process.env.NODE_ENV === "development";
const api = new URL(process.env.NEXT_PUBLIC_API_URL || "http://localhost:5000/api/v1");
const socket = `${api.protocol === "https:" ? "wss" : "ws"}://${api.host}`;

/**
 * What a page may load. Scripts come from Civique only; Next.js puts a few of them into the page itself, which needs
 * 'unsafe-inline'. Pictures may come from any https address, because photos and map tiles live elsewhere.
 */
const policy = [
  "default-src 'self'", `script-src 'self' 'unsafe-inline'${development ? " 'unsafe-eval'" : ""}`, "style-src 'self' 'unsafe-inline'",
  `img-src 'self' data: blob: https: ${api.origin}${development ? " http:" : ""}`, "font-src 'self' data:", `connect-src 'self' ${api.origin} ${socket}${development ? " ws: http://localhost:*" : ""}`,
  "worker-src 'self' blob:", "object-src 'none'", "base-uri 'self'", `form-action 'self' ${api.origin}`, "frame-ancestors 'none'",
].join("; ");
const headers = [
  { key: "Content-Security-Policy", value: policy },
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "X-Frame-Options", value: "DENY" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  { key: "Permissions-Policy", value: "camera=(self), geolocation=(self), microphone=(), payment=(), usb=()" },
  ...(development ? [] : [{ key: "Strict-Transport-Security", value: "max-age=31536000; includeSubDomains" }]),
];

const nextConfig: NextConfig = {
  // One folder with everything the server needs. Only the container is built that way; `next start` does not work with it.
  ...(process.env.NEXT_STANDALONE ? { output: "standalone" as const, outputFileTracingRoot: path.join(__dirname, "../..") } : {}),
  poweredByHeader: false,
  headers: async () => [{ source: "/:path*", headers }],
  experimental: {
    // The CLI subprocess can lose captured `tsc --showConfig` output in some
    // container/sandbox runtimes. Keep production builds type-safe by using
    // Next's in-process TypeScript compiler API instead.
    useTypeScriptCli: false,
  },
};

export default nextConfig;
