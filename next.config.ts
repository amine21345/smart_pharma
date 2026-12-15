import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  output: "standalone", // small Docker image: .next/standalone/server.js
  experimental: {
    // Server Actions carry uploads: the backend takes 5 MB CSVs and 10 MB invoices (+ multipart overhead)
    serverActions: { bodySizeLimit: "11mb" },
    proxyClientMaxBodySize: "11mb", // proxy.ts buffers request bodies, 10 MB by default
    agentFeedback: true,
  },
  cacheComponents: true,
  partialPrefetching: true,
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
