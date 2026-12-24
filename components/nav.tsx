"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useState } from "react";
import { post } from "./api";
import { Clock } from "./clock";
import { Wheat } from "./wheat";

export function Nav() {
  const path = usePathname();
  const [busy, setBusy] = useState(false);
  async function reset() {
    if (!confirm("Reset the demo for everyone and restore the sample data?")) return;
    setBusy(true);
    try {
      await post("/api/reset");
      sessionStorage.removeItem("batchflow-chat");
      location.reload();
    } catch (e) { alert((e as Error).message); setBusy(false); }
  }
  return (
    <header>
      <div className="brand"><strong>The Bakery Factory</strong> <span>Playa Venao</span></div>
      <Clock />
      <Wheat />
      <nav aria-label="Main">
        <Link href="/" aria-current={path === "/" ? "page" : undefined}>Production</Link>
        <Link href="/insights" aria-current={path === "/insights" ? "page" : undefined}>Insights</Link>
        <button onClick={reset} disabled={busy}>{busy ? "Resetting…" : "Reset demo"}</button>
      </nav>
    </header>
  );
}
