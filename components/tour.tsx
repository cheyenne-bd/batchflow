"use client";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useSyncExternalStore, type ReactNode } from "react";
import { describeRule } from "@/lib/domain";
import type { State } from "@/lib/state";
import type { Summary } from "@/lib/summary";
import replay from "@/lib/synthetic/replay-result.json";
import { EXAMPLE, STEPS, advance, batchesOf, isModified, lesson, parseTour, plannedMinutes, stepNumber, type Phase, type Screen, type Tour } from "@/lib/tour";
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
  setTour(then);
  location.assign("/");
}

function Dialog({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => { if (!ref.current?.open) ref.current?.showModal(); }, []);
  return <dialog ref={ref} className="tour-dialog" aria-labelledby="tour-title" onCancel={(e) => { e.preventDefault(); onClose(); }}><h2 id="tour-title">{title}</h2>{children}</dialog>;
}

const on = (targets: string[], inside: string) => targets.map((x) => `${inside}[data-tour~="${x}"]`).join(",");

interface Guide {
  heading: string; text: ReactNode; action?: ReactNode;
  /** `data-tour` names to outline. The page scrolls to the first one, or to `scroll`. */
  targets: string[]; scroll?: string;
  button?: { label: string; to: Phase | "/insights" };
}
export interface ChatHelp { failed: boolean; empty: boolean; useExample: (text: string) => void }

function guide(t: Tour, s: State, screen: Screen, summary?: Summary): Guide {
  const learned = lesson(s, "approved"), open = lesson(s, "proposed");
  const late = s.plan?.problems.length ?? 0;
  const delays = (n: number) => `${n} ${n === 1 ? "delay" : "delays"}`;
  if (screen === "insights" && (stepNumber(t.phase) < 3))
    return { heading: "The tour continues in Production", text: "Your progress is saved.", action: "Open Production.", targets: ["nav-production"] };
  switch (t.phase) {
    case "order": return { heading: "From conversation to production plan", targets: ["send", "message"],
      text: "A local restaurant has just sent an order. There is no form to fill in: tell BatchFlow what they need in plain language.", action: "Send the order to BatchFlow." };
    case "orderPlan": return { heading: "BatchFlow understood the order", targets: ["update"], text: "The plan has not changed yet. It changes only when you ask.", action: "Select Update plan." };
    case "orderDone": return { heading: "One conversation became a production plan", targets: batchesOf(s.plan, t.orderId).map((id) => `batch-${id}`), scroll: "row-proofing",
      text: "The outlined batches include the new order. BatchFlow planned them around the other orders, the bakers, the ovens and the delivery times.", button: { label: "Continue", to: "oven" } };
    case "oven": return { heading: "Production rarely goes exactly to plan", targets: ["send", "message"],
      text: "One of the ovens has broken down. Can the orders still be ready on time?", action: "Tell BatchFlow about the breakdown." };
    case "ovenPlan": return { heading: "BatchFlow recognised the problem", targets: ["update", "ovens", "pending"],
      text: "It counts one oven fewer, but has not touched the plan. The baker stays in control.", action: "Select Update plan." };
    case "ovenDone": return { heading: "The plan adapted, when you asked it to", targets: late ? ["problems", "row-oven_2"] : ["row-oven_2"],
      text: late ? `The work moved to the oven that still works. That does not fit everything in: the plan shows ${delays(late)}, with the reason.` : "The work moved to the oven that still works, and every order in the plan is still on time.", button: { label: "Continue", to: "approve" } };
    case "approve":
      if (!open) return { heading: "Nothing is waiting for approval here", targets: [], button: { label: "Continue", to: "decide" },
        text: learned ? `You have already approved this lesson: ${describeRule(learned.rule, learned.weekday).toLowerCase()}. Plans use it from now on.` : "The croissant suggestion is no longer open, so nothing about it changes in the plan. To see this step, restore the sample data with Reset demo." };
      if (screen === "production") return { heading: "Every bakery works differently", targets: ["nav-insights"],
        text: "On earlier days, the bakers kept saying that the croissants needed longer to proof. BatchFlow noticed the pattern.", action: "Open Insights to see what it suggests." };
      return { heading: "A pattern in the bakers' own words", targets: [`approve-${open.id}`, `lesson-${open.id}`],
        text: `The plan allows ${t.before ?? "fewer"} minutes. ${open.evidence[0]}. BatchFlow suggests ${open.rule.minutes}, but only a person can make it lasting knowledge.`, action: "Read what the bakers reported, then select Approve." };
    case "learnPlan": return screen === "insights"
      ? { heading: "Now the bakery knows this", targets: ["to-production"], text: "It is kept, and used in every plan from now on. The current plan does not have it yet.", action: "Go to Production to update the plan." }
      : { heading: "Put the lesson to work", targets: ["update"], text: "The lesson is approved, but the plan on the screen was made before it.", action: "Select Update plan." };
    case "learnDone": {
      const now = learned && plannedMinutes(s.plan, learned.rule);
      return { heading: "Experience became better planning", targets: ["croissants-proof"], button: { label: "Open Insights", to: "/insights" },
        text: <>{now && t.before ? <>Croissant proofing: <s>{t.before}</s> <strong>{now} minutes</strong>. </> : null}{late > (t.problems ?? 0)
          ? `The plan is now more realistic, so it shows ${delays(late)} instead of ${t.problems}. The old plan would have hidden this until the morning.`
          : "BatchFlow did not just remember a conversation. It changed how this bakery plans."} See in Insights what this means for the business.</> };
    }
    case "decide": {
      if (screen === "production") return { heading: "Better decisions, not just better schedules", targets: ["nav-insights"], text: "The owner can see what limits production and which changes would help.", action: "Open Insights." };
      const equipment = summary?.recommendations.find((r) => r.equipment);
      return { heading: "Better decisions, not just better schedules", targets: ["equipment"], button: { label: "See the impact of learning", to: "evidence" },
        text: !equipment || !summary ? "The recommendations come from planning the past week again with one change at a time."
          : summary.now === 0 ? `You may not need new equipment. With what is approved now, none of the past week's ${summary.orders} orders would have been at risk.`
          : `BatchFlow planned the past week again with one change at a time. Its advice: ${equipment.title.toLowerCase()}.` };
    }
    case "evidence": return screen === "production"
      ? { heading: "Does learning improve the plan?", targets: ["nav-insights"], text: "The last step compares plans made with and without learning.", action: "Open Insights." }
      : { heading: "Does learning improve the plan?", targets: ["evidence"], button: { label: "Finish tour", to: "finished" },
        text: `BatchFlow planned the same ${replay.testDays.length} days twice, without and with what it learned from earlier messages. Late orders went from ${replay.before.lateOrders} to ${replay.after.lateOrders}, out of ${replay.totalOrders}. This is a simulation on synthetic data, not a result from a real bakery.` };
    default: return { heading: "", text: "", targets: [] };
  }
}

export function TourGuide({ state, screen, summary, chat }: { state: State; screen: Screen; summary?: Summary; chat?: ChatHelp }) {
  const tour = useTour();
  const router = useRouter();
  const panel = useRef<HTMLElement>(null);
  const t = tour && advance(tour, state, screen);
  useEffect(() => { if (t && t !== tour) setTour(t); }, [t, tour]);

  const active = !!t && t.phase !== "welcome" && t.phase !== "finished";
  const g = active ? guide(t, state, screen, summary) : null;
  const targets = g?.targets.join(" ") ?? "", scroll = g?.scroll;
  // The panel stays at the top of the window, so everything that scrolls or sticks leaves room for it.
  useEffect(() => {
    const el = panel.current, root = document.documentElement;
    if (!active || !el) return;
    const observer = new ResizeObserver(() => root.style.setProperty("--tour", `${el.offsetHeight + 12}px`));
    observer.observe(el);
    return () => { observer.disconnect(); root.style.removeProperty("--tour"); };
  }, [active]);
  useEffect(() => {
    if (!targets) return;
    const timer = setTimeout(() => {
      const el = (scroll ?? targets).split(" ").map((x) => document.querySelector(`[data-tour~="${x}"]`)).find(Boolean);
      const box = el?.getBoundingClientRect();
      if (!el || !box) return;
      const top = (panel.current?.offsetHeight ?? 0) + 12;
      if (box.top >= top && box.bottom <= innerHeight) return;
      const behavior = matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth";
      el.scrollIntoView({ behavior, block: box.height > innerHeight - top ? "start" : "center", inline: "nearest" });
    }, 150);
    return () => clearTimeout(timer);
  }, [targets, scroll, screen]);

  if (!t) return null;
  if (t.phase === "welcome") return <Welcome modified={isModified(state)} start={() => { setTour({ phase: "order" }); if (screen !== "production") router.push("/"); }} />;
  if (t.phase === "finished") return (
    <Dialog title="You have seen adaptive production intelligence at work" onClose={() => setTour(null)}>
      <p>BatchFlow turns conversations into plans, adapts when things change, and learns how this bakery really works. Everything you did is still here.</p>
      <div className="tour-actions"><button className="primary" onClick={() => setTour(null)}>Keep exploring</button><a className="button" href={GITHUB} target="_blank" rel="noreferrer">View GitHub</a></div>
      <button className="quiet" onClick={() => setTour({ phase: "welcome" })}>Restart the tour</button>
    </Dialog>
  );
  if (!g) return null;
  const step = stepNumber(t.phase), example = EXAMPLE[t.phase];
  const move = (phase: Phase | "/insights") => {
    if (phase === "/insights") { router.push(phase); return; }
    setTour({ ...t, phase }); panel.current?.focus({ preventScroll: true }); };
  return <>
    {targets && <style>{`${on(g.targets, "")}{outline:3px solid #c8641b;outline-offset:3px;box-shadow:0 0 0 7px #f3b25a80}${on(g.targets, ".chart ")}{outline-offset:-3px;box-shadow:none;z-index:var(--tour-z)}`}</style>}
    <aside className="tour" ref={panel} tabIndex={-1} aria-label="Guided tour">
      <div className="tour-top"><span>Step {step} of {STEPS}</span><div className="tour-bar" aria-hidden="true">{Array.from({ length: STEPS }, (_, i) => <i key={i} className={i < step ? "on" : undefined} />)}</div><button className="quiet" onClick={() => setTour(null)}>Exit tour</button></div>
      <div className="tour-body" aria-live="polite"><div><strong className="tour-title">{g.heading}</strong><p>{g.text}{g.action && <> <strong>{g.action}</strong></>}</p></div>
        {g.button && <button className="primary" onClick={() => move(g.button!.to)}>{g.button.label}</button>}
        {example && chat && (chat.failed
          ? <button onClick={() => move("approve")}>Skip to what it has learned</button>
          : chat.empty && <button onClick={() => chat.useExample(example)}>Use the example</button>)}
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
