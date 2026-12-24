import type { Metadata, Viewport } from "next";
import { Nav } from "@/components/nav";
import "./globals.css";

export const metadata: Metadata = { title: "BatchFlow", description: "Production planning that learns how one bakery works. Demo with synthetic data." };
export const viewport: Viewport = { width: "device-width", initialScale: 1 };

export default function Layout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>
        <Nav />
        <main>{children}</main>
        <footer>Demo with synthetic data. Everyone who opens it shares the same bakery, so please do not enter personal details.</footer>
      </body>
    </html>
  );
}
