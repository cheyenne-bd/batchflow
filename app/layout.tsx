import type { Metadata, Viewport } from "next";
import { Caprasimo, Rubik } from "next/font/google";
import { Nav } from "@/components/nav";
import "./globals.css";

const display = Caprasimo({ weight: "400", subsets: ["latin"], variable: "--display" });
// Rubik covers Hebrew too, so chat messages keep the same look.
const text = Rubik({ subsets: ["latin", "hebrew"], variable: "--text" });

export const metadata: Metadata = { title: "BatchFlow: adaptive production intelligence", description: "Production planning that learns how a bakery works from the bakers' own words. Demo with synthetic data." };
export const viewport: Viewport = { themeColor: "#f1d9a6", width: "device-width", initialScale: 1 };

export default function Layout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className={`${display.variable} ${text.variable}`}>
      <body>
        <Nav />
        <main>{children}</main>
        <footer>BatchFlow is a proof of capability, part of a larger system in development. All data is synthetic. You have your own copy of the bakery. Orders are new each day, and what it learns from you is kept. Please do not enter personal details. Voice recordings are turned into text by OpenAI and are not stored in this demo.</footer>
      </body>
    </html>
  );
}
