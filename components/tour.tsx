"use client";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { describeRule } from "@/lib/domain";
import type { State } from "@/lib/state";
import type { Summary } from "@/lib/summary";
import replay from "@/lib/synthetic/replay-result.json";
import { STEPS, advance, batchesOf, example, isModified, lesson, parseTour, plannedMinutes, stepNumber, understood, workingOvens, type Phase, type Screen, type Tour } from "@/lib/tour";
import { post } from "./api";

const KEY = "batchflow-tour", GITHUB = "https://github.com/cheyenne-bd/batchflow";

// Progress lives in this browser tab, so moving between the screens or reloading does not interrupt the tour.
let current: Tour | null | undefined;
const listeners = new Set<() => void>();
const read = () => (current === undefined ? (current = parseTour(sessionStorage.getItem(KEY))) : current);
export function setTour(t: Tour | null) {
  current = t;
  if (t) sessionStorage.setItem(KEY, JSON.stringify(t)); else sessionStorage.removeItem(KEY);
  listeners.forEach((f) => f());
}
export const useTour = () => useSyncExternalStore((f) => { listeners.add(f); return () => { listeners.delete(f); }; }, read, () => null);

/** Restores the sample data. Only call this after the visitor has agreed to it. */
export async function resetBakery(then: Tour | null) {
  await post("/api/reset");
  sessionStorage.removeItem("batchflow-chat");
  // Only stored, for the page that loads next. This page still shows the old data, and must not start the tour with it.
  if (then) sessionStorage.setItem(KEY, JSON.stringify(then)); else sessionStorage.removeItem(KEY);
  location.assign("/");
}

function Dialog({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => { if (!ref.current?.open) ref.current?.showModal(); }, []);
  return <dialog ref={ref} className="tour-dialog" aria-labelledby="tour-title" onCancel={(e) => { e.preventDefault(); onClose(); }}><h2 id="tour-title">{title}</h2>{children}</dialog>;
}

const find = (name: string) => document.querySelector(`[data-tour~="${name}"]`);
const on = (targets: string[], inside: string) => targets.map((x) => `${inside}[data-tour~="${x}"]`).join(",");

interface Guide {
  heading: string; text: ReactNode; action?: ReactNode;
  /** `data-tour` names to outline. The page never scrolls on its own: "Show me" goes to the first one. */
  targets: string[];
  button?: { label: string; to: Phase | "/insights" | "/insights#results" };
}
export interface ChatHelp { failed: boolean; empty: boolean; useExample: (text: string) => void }

function guide(t: Tour, s: State, screen: Screen, working: boolean, summary?: Summary): Guide {
  const learned = lesson(s, "approved"), open = lesson(s, "proposed");
  const late = s.plan?.problems.length ?? 0;
  const delays = (n: number) => `${n} ${n === 1 ? "delay" : "delays"}`;
  if (screen === "insights" && stepNumber(t.phase) === 1)
    return { heading: "The tour continues in Production", text: "Your progress is saved.", action: "Open Production.", targets: ["nav-production"] };
  switch (t.phase) {
    case "order": {
      const { orderId, oven } = understood(t, s);
      if (orderId) return { heading: "The order is in. The oven is not", targets: ["send", "message"], text: "The plan has the new order, but it still uses both ovens.", action: "Tell BatchFlow that oven 2 is broken." };
      if (oven) return { heading: "It knows about the oven. Now the order", targets: ["send", "message"], text: "The plans no longer use the broken oven. A restaurant has also just ordered.", action: "Send the order." };
      return { heading: "Tell BatchFlow what is going on", targets: ["send", "message"],
      text: "A restaurant has just ordered, and an oven has broken down. There is no form to fill in, and the plan updates itself.", action: "Send the message." };
    }
    case "orderDone": {
      const today = s.running?.plan.problems.length ?? 0;
      const change = (name: string, from: number | undefined, to: number) => <>{name} <strong>{from !== undefined && from !== to && <>{from} → </>}{to}</strong></>;
      const orders = change("Customer orders", t.known?.length, s.orders.length), ovens = change("Available ovens", t.ovens, workingOvens(s));
      const fits = late ? `Not everything fits, so the plan shows ${delays(late)} and why.` : "Every order is still on time.";
      return { heading: "One message updated the plan", targets: ["status", ...batchesOf(s.plan, t.orderId).map((id) => `batch-${id}`), ...(working ? ["day-next"] : [])], button: { label: "Next", to: "/insights" },
        text: working ? <>{ovens}: <strong>today&apos;s</strong> work changed at once{today ? `, and the plan shows ${delays(today)} and why` : ""}. {orders}: the new one is in <strong>tomorrow&apos;s</strong> plan, {late ? `with ${delays(late)}` : "where everything is on time"}.</>
          : <>{orders}. {ovens}. {fits} The outlined batches include the new order.</> };
    }
    case "approve":
      if (screen === "production") return { heading: "Every bakery works differently", targets: [], button: { label: "Open Insights", to: "/insights" },
        text: "On earlier days, the bakers kept saying that the croissants needed longer to proof. BatchFlow noticed." };
      if (!open) return { heading: "Nothing is waiting for approval here", targets: [], button: { label: "See the results", to: "evidence" },
        text: learned ? `You have already approved this lesson: ${describeRule(learned.rule, learned.weekday).toLowerCase()}. Plans use it from now on.` : "The croissant suggestion is no longer open, so nothing about it changes in the plan. Reset demo brings it back." };
      return { heading: "It noticed a pattern", targets: [`approve-${open.id}`],
        text: <><strong>{open.evidence[0]}</strong>: croissants need more than {t.before ?? "the planned"} minutes to proof. A single message would not have been enough.</>, action: "Select Approve." };
    case "learned": {
      const now = learned && plannedMinutes(s.plan, learned.rule);
      if (screen === "production") return { heading: "The lesson is in the plan", targets: ["croissants-proof"], button: { label: "See the results", to: "/insights#results" },
        text: now ? <>The outlined croissants now get {t.before && now !== t.before ? <><s>{t.before}</s> </> : null}<strong>{now} minutes</strong> to proof.{late > (t.problems ?? 0) && ` With realistic times, the plan shows ${delays(late)} that the old one would have hidden.`}</> : "The next plan with croissants uses it." };
      return { heading: "Now the bakery knows this", targets: ["see-plan"], button: { label: "See the results", to: "evidence" },
        text: <>{now && t.before ? <>Croissant proofing in the next plan: <s>{t.before}</s> <strong>{now} minutes</strong>. </> : null}{late > (t.problems ?? 0)
          ? `The plan is more realistic, so it shows ${delays(late)} instead of ${t.problems}. The old plan would have hidden this until the morning.`
          : summary?.now === 0 && `With it, none of last week's ${summary.orders} orders would have been at risk.${summary.purchase ? ` Buying equipment instead would have left at least ${summary.purchase.after}.` : ""}`}</> };
    }
    case "evidence": return screen === "production"
      ? { heading: "Does learning improve the plan?", targets: [], text: "The last step compares plans made with and without learning.", button: { label: "See the results", to: "/insights#results" } }
      : { heading: "Does learning improve the plan?", targets: ["evidence"], button: { label: "Finish", to: "finished" },
        text: `The same ${replay.testDays.length} days, planned without and with what it learned: late orders went from ${replay.before.lateOrders} to ${replay.after.lateOrders}, out of ${replay.totalOrders}. This is a simulation, not a result from a real bakery.` };
    default: return { heading: "", text: "", targets: [] };
  }
}

export function TourGuide({ state, screen, working = false, summary, chat }: { state: State; screen: Screen; working?: boolean; summary?: Summary; chat?: ChatHelp }) {
  const tour = useTour();
  const router = useRouter();
  const panel = useRef<HTMLElement>(null);
  const t = tour && advance(tour, state, screen);
  useEffect(() => { if (t && t !== tour) setTour(t); }, [t, tour]);

  const active = !!t && t.phase !== "welcome" && t.phase !== "finished";
  const g = active ? guide(t, state, screen, working, summary) : null;
  const first = g?.targets[0];
  const text = t && t.phase === "order" ? example(t, state) : "";
  const [away, setAway] = useState(false);
  // The panel stays at the top of the window, so everything that scrolls or sticks leaves room for it.
  useEffect(() => {
    const el = panel.current, root = document.documentElement;
    if (!active || !el) return;
    const observer = new ResizeObserver(() => root.style.setProperty("--tour", `${el.offsetHeight + 12}px`));
    observer.observe(el);
    return () => { observer.disconnect(); root.style.removeProperty("--tour"); };
  }, [active]);
  // Moving the page is the visitor's choice, so this only finds out whether to offer it.
  useEffect(() => {
    const look = () => {
      const box = first ? find(first)?.getBoundingClientRect() : undefined;
      const top = panel.current?.getBoundingClientRect().bottom ?? 0;
      setAway(!!box && first !== "nav-production" && (box.top < top - 40 || Math.min(box.bottom, box.top + 120) > innerHeight));
    };
    const timer = setInterval(look, 300); // the page changes for many reasons: scrolling, replies, new plans
    look();
    return () => clearInterval(timer);
  }, [first]);
  const show = () => first && find(first)?.scrollIntoView({ behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth", block: "center", inline: "nearest" });

  if (!t) return null;
  if (t.phase === "welcome") return <Welcome modified={isModified(state)} start={() => { setTour({ phase: "order" }); if (screen !== "production") router.push("/"); }} />;
  const close = () => { setTour(null); router.push("/#message"); };
  if (t.phase === "finished") return (
    <Dialog title="You have seen adaptive production intelligence at work" onClose={() => setTour(null)}>
      <p>BatchFlow turns conversations into plans, adapts when things change, and learns how this bakery really works. Everything you did is still here.</p>
      <p className="tour-note"><strong>Now try teaching BatchFlow something new about this bakery.</strong> For example: “Baguettes always bake for 30 minutes.”</p>
      <div className="tour-actions"><button className="primary" onClick={close}>Teach it something</button><a className="button" href={GITHUB} target="_blank" rel="noreferrer">View GitHub</a></div>
      <button className="quiet" onClick={() => setTour(null)}>Keep exploring</button>{" "}
      <button className="quiet" onClick={() => setTour({ phase: "welcome" })}>Restart the tour</button>
    </Dialog>
  );
  if (!g) return null;
  const step = stepNumber(t.phase), sending = t.phase === "order" && !!chat;
  const move = (to: Phase | "/insights" | "/insights#results") => {
    if (to === "/insights" || to === "/insights#results") {
      if (to === "/insights#results") setTour({ ...t, phase: "evidence" }); // seen in the plan, so it is not explained again
      router.push(to); return;
    }
    setTour({ ...t, phase: to }); if (to === "evidence" && screen === "insights") find("evidence")?.scrollIntoView(); panel.current?.focus({ preventScroll: true }); };
  return <>
    {first && <style>{`${on(g.targets, "")}{outline:3px solid #c8641b;outline-offset:3px;box-shadow:0 0 0 7px #f3b25a80}${on(g.targets, ".chart ")}{outline-offset:-3px;box-shadow:none;z-index:2}`}</style>}
    <aside className="tour" ref={panel} tabIndex={-1} aria-label="Guided tour">
      <div className="tour-top"><span>Step {step} of {STEPS}</span><div className="tour-bar" aria-hidden="true">{Array.from({ length: STEPS }, (_, i) => <i key={i} className={i < step ? "on" : undefined} />)}</div><button className="quiet" onClick={() => setTour(null)}>Exit tour</button></div>
      <div className="tour-body" aria-live="polite"><div><strong className="tour-title">{g.heading}</strong><p>{g.text}{g.action && <> <strong>{g.action}</strong></>}</p></div>
        <div className="tour-buttons">
          {away && <button className="second" onClick={show}>Show me</button>}
          {sending && !chat.failed && chat.empty && <button className="second" onClick={() => chat.useExample(text)}>Use the example</button>}
          {sending && chat.failed && <button onClick={() => move("approve")}>Skip to what it has learned</button>}
          {g.button && <button onClick={() => move(g.button!.to)}>{g.button.label}</button>}
        </div>
      </div>
    </aside>
  </>;
}

function Welcome({ modified, start }: { modified: boolean; start: () => void }) {
  const close = () => setTour(null);
  const reset = async () => { try { await resetBakery({ phase: "order" }); } catch (e) { alert((e as Error).message); } };
  return (
    <Dialog title="Meet BatchFlow" onClose={close}>
      <p>You are running a small bakery in Playa Venao, Panama. Orders are coming in, the team needs a production plan, and things do not always go as expected.</p>
      <p>See how BatchFlow turns everyday conversations into production decisions, and learns from the people doing the work.</p>
      {modified && <p className="tour-note">You have already made changes. The tour works best from the original sample data. Restoring it undoes your changes.</p>}
      <div className="tour-actions">
        {modified ? <><button className="primary" onClick={reset}>Restore and start</button><button onClick={start}>Start with my changes</button></> : <button className="primary" onClick={start}>Start the tour</button>}
        <button className={modified ? "quiet" : undefined} onClick={close}>Explore on my own</button>
      </div>
    </Dialog>
  );
}
