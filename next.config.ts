import type { NextConfig } from "next";
import { applicationSecurityHeaders } from "./src/lib/security/headers";

const nextConfig: NextConfig = {
  serverExternalPackages: ["pdf-parse", "exceljs", "pizzip"],
  outputFileTracingIncludes: {
    "/api/drive/catalog/sync": ["./src/lib/google/catalog-text-worker.cjs", "./node_modules/pdf-parse/**", "./node_modules/pizzip/**", "./node_modules/exceljs/**"],
    // Routes that read shipment source PDFs: src/lib/document-extraction/pdf-text.ts starts this worker from its file.
    "/api/shipments/\\[id\\]/sources/extract": ["./src/lib/document-extraction/pdf-text-worker.cjs"],
    "/shipments/\\[id\\]": ["./src/lib/document-extraction/pdf-text-worker.cjs"],
    "/assistant/shipments/\\[id\\]": ["./src/lib/document-extraction/pdf-text-worker.cjs"],
    // Bank statements as PDF (202612071000) and the chains' acts (202612061100) are read by the same worker.
    "/finance/bank": ["./src/lib/document-extraction/pdf-text-worker.cjs"],
    "/trade-spend": ["./src/lib/document-extraction/pdf-text-worker.cjs"],
  },
  async headers() {
    return [
      {
        source: "/:path*",
        headers: [...applicationSecurityHeaders],
      },
    ];
  },
  experimental: {
    serverActions: {
      // Document uploads go through Server Actions. Files are limited to 4 MB
      // (MAX_DOCUMENT_FILE_SIZE_BYTES); the extra space covers multipart overhead and
      // form fields and stays below Vercel's ~4.5 MB request body limit.
      bodySizeLimit: 4_400_000,
    },
  },
};

export default nextConfig;
