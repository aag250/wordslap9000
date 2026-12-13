import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // The word list is read from disk at runtime; make sure it is bundled with the server functions.
  outputFileTracingIncludes: {
    "/**": ["./data/enable.txt"],
  },
};

export default nextConfig;
