import type { Metadata, Viewport } from "next";
import "./globals.css";
import { RegisterSW } from "@/components/RegisterSW";
import { InstallBanner } from "@/components/InstallBanner";
import { NavDepth } from "@/components/NavDepth";

export const metadata: Metadata = {
  title: "Beat App · EOBI",
  description: "Lead tracking and registration notices for EOBI Beat Officers",
  manifest: "/manifest.webmanifest",
  appleWebApp: { capable: true, title: "Beat App", statusBarStyle: "default" },
  icons: {
    icon: [{ url: "/favicon.ico", sizes: "any" }, { url: "/icons/favicon-32.png", type: "image/png", sizes: "32x32" }],
    apple: "/apple-touch-icon.png",
  },
};

export const viewport: Viewport = { themeColor: "#0E5A3C", width: "device-width", initialScale: 1, viewportFit: "cover" };

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <head>
        <link rel="preconnect" href="https://fonts.googleapis.com" />
        <link rel="preconnect" href="https://fonts.gstatic.com" crossOrigin="" />
        {/* eslint-disable-next-line @next/next/no-page-custom-font */}
        <link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700&family=Space+Grotesk:wght@500;600;700&display=swap" />
      </head>
      <body className="min-h-dvh antialiased">
        {children}
        <RegisterSW />
        <InstallBanner />
        <NavDepth />
      </body>
    </html>
  );
}
