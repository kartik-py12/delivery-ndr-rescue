import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  /* config options here */
  cacheComponents: true,
  // Files read at runtime from disk must be traced into the serverless bundle.
  outputFileTracingIncludes: {
    "/**": [
      "./db/migrations/*.sql",
      "./data/ndr_events.jsonl",
      "./data/sample_conversations.jsonl",
      "./data/extra_conversations.jsonl",
      "./data/messy_conversations.jsonl",
      "./data/splits.json",
      "./data/geo/pincodes.json",
      "./eval/*.json",
    ],
  },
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
