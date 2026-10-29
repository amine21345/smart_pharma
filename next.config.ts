import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  output: "standalone", // small Docker image: .next/standalone/server.js
  experimental: {
    serverActions: { bodySizeLimit: "5mb" }, // = the backend's CSV import limit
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
