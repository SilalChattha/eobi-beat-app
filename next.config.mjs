/** @type {import('next').NextConfig} */
const nextConfig = {
  // Keep the PDF engine out of the bundle: pdfkit loads its built-in fonts from its own
  // package folder at runtime, which breaks if it's bundled into a single file.
  serverExternalPackages: ["@react-pdf/renderer", "@react-pdf/font", "@react-pdf/pdfkit", "pdfkit", "fontkit"],
  // Make sure Vercel ships those font files and the letterhead logo with the PDF routes.
  outputFileTracingIncludes: {
    "/n/**/*": [
      "./node_modules/pdfkit/js/standard-fonts/**/*",
      "./node_modules/pdfkit/js/data/**/*",
      "./public/eobi-logo.png",
    ],
    "/api/notices/**/*": [
      "./node_modules/pdfkit/js/standard-fonts/**/*",
      "./node_modules/pdfkit/js/data/**/*",
      "./public/eobi-logo.png",
    ],
  },
  experimental: { serverActions: { bodySizeLimit: "8mb" } },
};

export default nextConfig;
