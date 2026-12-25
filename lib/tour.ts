import { type KnowledgeItem, type Plan, type Rule } from "./domain";
import { currentSetup, ovenStatus, runningSetup, type State } from "./state";

/**
 * The guided tour. It only watches: visitors do everything with the normal controls,
 * and a phase ends when the bakery's own data shows that the action worked.
 */
export const PHASES = ["welcome", "order", "orderDone", "approve", "learned", "evidence", "finished"] as const;
export type Phase = (typeof PHASES)[number];
export type Screen = "production" | "insights";
export const STEPS = 3;
export const stepNumber = (p: Phase) => (p.startsWith("order") ? 1 : p === "approve" || p === "learned" ? 2 : 3);
/** One message with an order and a problem, so the first step shows both. */
export const EXAMPLE = "The beach restaurant needs 40 sourdough and 40 croissants by 7:00, and oven 2 is broken.";
const ORDER_ONLY = "The beach restaurant needs 40 sourdough and 40 croissants by 7:00.", OVEN_ONLY = "Oven 2 is broken.";

export interface Tour {
  phase: Phase;
  /** The production day that the notes below are about. */
  day?: string;
  /** Orders that were there before the visitor sent one. */
  known?: string[];
  /** Ovens that worked before the message, and the plan's version then. */
  ovens?: number;
  version?: number;
  orderId?: string;
  lessonId?: string;
  /** The plan before the lesson: minutes for the step, and how many batches had a problem. */
  before?: number;
  problems?: number;
}

type Lesson = KnowledgeItem & { rule: Extract<Rule, { type: "duration" }> };
const isLesson = (k: KnowledgeItem): k is Lesson => k.source === "repeated_reports" && k.rule.type === "duration" && k.rule.target === "croissants" && k.rule.step === "proof";
/** The suggestion about croissants in the sample history. */
export const lesson = (s: Pick<State, "knowledge">, status: KnowledgeItem["status"]): Lesson | undefined => s.knowledge.filter(isLesson).findLast((k) => k.status === status);

/** The tour works best from the sample data. True when this copy has moved away from it. */
export const isModified = (s: State) => s.planVersion > 1 || s.events.length > 0 || s.notes.length > 0 || !lesson(s, "proposed");

export const batchesOf = (plan: Plan | null, orderId?: string) => plan?.batches.filter((b) => b.allocations.some((a) => a.orderId === orderId)).map((b) => b.id) ?? [];
/** Minutes that the plan gives a step, if every batch gets the same. */
export function plannedMinutes(plan: Plan | null, { target, step }: Lesson["rule"]): number | undefined {
  const all = new Set(plan?.tasks.filter((t) => t.product === target && t.step === step).map((t) => t.end - t.start));
  return all.size === 1 ? [...all][0] : undefined;
}
/** Ovens that the plans can use, today or on the next day. */
export const workingOvens = (s: State) => Math.min(ovenStatus(currentSetup(s)).available, s.running ? ovenStatus(runningSetup(s.running)).available : Infinity);
/** What the plan has taken in so far from the first message: both are needed to go on. */
export function understood(t: Tour, s: State): { orderId?: string; oven: boolean } {
  const order = s.orders.findLast((o) => !t.known?.includes(o.id));
  return { orderId: order && batchesOf(s.plan, order.id).length ? order.id : undefined, oven: workingOvens(s) < ovenStatus(currentSetup(s)).total };
}
/** The message that the tour offers: only what is still missing. */
export function example(t: Tour, s: State): string {
  const { orderId, oven } = understood(t, s);
  return orderId ? OVEN_ONLY : oven ? ORDER_ONLY : EXAMPLE;
}
function next(t: Tour, s: State, screen: Screen): Tour {
  if (t.phase === "welcome" || t.phase === "finished") return t;
  const early = stepNumber(t.phase) === 1;
  // On a new production day, or after a reset, the orders are different ones, so the first step starts again.
  if (t.day !== s.productionDate || (early && s.planVersion < (t.version ?? 0))) {
    return { ...t, phase: early ? "order" : t.phase, day: s.productionDate, known: s.orders.map((o) => o.id), ovens: workingOvens(s), version: s.planVersion, orderId: undefined };
  }
  switch (t.phase) {
    case "order": {
      const { orderId, oven } = understood(t, s);
      return orderId && oven ? { ...t, phase: "orderDone", orderId } : t;
    }
    case "orderDone":
      if (!understood(t, s).orderId || !understood(t, s).oven) return { ...t, phase: "order", orderId: undefined }; // undone
      return screen === "insights" ? { ...t, phase: "approve" } : t;
    case "approve": {
      const open = lesson(s, "proposed");
      if (open) {
        const before = plannedMinutes(s.plan, open.rule), problems = s.plan?.problems.length ?? 0;
        return open.id === t.lessonId && before === t.before && problems === t.problems ? t : { ...t, lessonId: open.id, before, problems };
      }
      return t.lessonId && lesson(s, "approved")?.id === t.lessonId ? { ...t, phase: "learned" } : t;
    }
    case "learned": return lesson(s, "approved") ? t : { ...t, phase: "approve" }; // undone
    default: return t;
  }
}
/** Moves the tour as far as the bakery's data allows. Returns the same object when nothing changed. */
export function advance(t: Tour, s: State, screen: Screen): Tour {
  for (;;) { const n = next(t, s, screen); if (n === t) return t; t = n; }
}

/** Reads a saved tour. Anything unknown means no tour. */
export function parseTour(text: string | null): Tour | null {
  try { const t = JSON.parse(text ?? "null"); return PHASES.includes(t?.phase) ? t : null; } catch { return null; }
}
