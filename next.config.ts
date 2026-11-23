import type { NextConfig } from "next";

const rawTursoUrl = (process.env.TURSO_DATABASE_URL || "").trim();
const rawTursoToken = (process.env.TURSO_AUTH_TOKEN || "").trim();
const tursoEnabled =
  Boolean(rawTursoUrl && rawTursoToken) &&
  !rawTursoUrl.includes("-xxx.") &&
  !rawTursoUrl.includes("your_") &&
  !rawTursoToken.includes("your_") &&
  rawTursoToken.length >= 16;

const nextConfig: NextConfig = {
  env: {
    NEXT_PUBLIC_TURSO_ENABLED: tursoEnabled ? "true" : "false",
  },
  async headers() {
    return [
      {
        source: "/(.*)",
        headers: [
          {
            key: "X-Frame-Options",
            value: "SAMEORIGIN",
          },
          {
            key: "X-Content-Type-Options",
            value: "nosniff",
          },
          {
            key: "Referrer-Policy",
            value: "strict-origin-when-cross-origin",
          },
          {
            key: "Permissions-Policy",
            value: "camera=(), microphone=(), geolocation=(), browsing-topics=()",
          },
          {
            key: "X-XSS-Protection",
            value: "1; mode=block",
          },
        ],
      },
    ];
  },
};

export default nextConfig;

