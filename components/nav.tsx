"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useState } from "react";
import { Clock } from "./clock";
import { resetBakery, setTour, useTour } from "./tour";
import { Wheat } from "./wheat";

/** BatchFlow is the product. This is the business that the demo plans for. */
const CUSTOMER = { name: "The Bakery Factory", place: "Playa Venao, Panama" };

export function Nav() {
  const path = usePathname();
  const [busy, setBusy] = useState(false);
  const tour = useTour();
  async function reset() {
    if (!confirm("Undo your changes and restore the sample data?")) return;
    setBusy(true);
    try {
      await resetBakery(null);
    } catch (e) { alert((e as Error).message); setBusy(false); }
  }
  return (
    <header>
      <div className="brand"><img src="/icon.svg" alt="" width="42" height="42" /><div><strong>BatchFlow</strong> <span>Adaptive production intelligence</span></div></div>
      <div className="customer">
        <svg viewBox="0 0 24 24" width="26" height="26" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M5 4h14l2.5 5a3 3 0 0 1-5.5 1.2 3.2 3.2 0 0 1-4 0 3.2 3.2 0 0 1-4 0A3 3 0 0 1 2.5 9ZM4.5 12v8h15v-8M9.5 20v-5h5v5" /></svg>
        <div><strong>{CUSTOMER.name}</strong> <span>{CUSTOMER.place}</span></div>
      </div>
      <Clock />
      <Wheat />
      <nav aria-label="Main">
        <Link href="/" data-tour="nav-production" aria-current={path === "/" ? "page" : undefined}>Production</Link>
        <Link href="/insights" data-tour="nav-insights" aria-current={path === "/insights" ? "page" : undefined}>Insights</Link>
        {!tour && <button className="take-tour" onClick={() => setTour({ phase: "welcome" })}>Take the 2-minute tour</button>}
        <button onClick={reset} disabled={busy}>{busy ? "Resetting…" : "Reset demo"}</button>
      </nav>
    </header>
  );
}
