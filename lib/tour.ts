import { describeRule, type KnowledgeItem, type Plan, type Rule } from "./domain";
import { validateProductionPlan } from "./engine";
import { currentSetup, ovenStatus, type State } from "./state";

/**
 * The guided tour. It only watches: visitors do everything with the normal controls,
 * and a phase ends when the bakery's own data shows that the action worked.
 */
export const PHASES = ["welcome", "order", "orderPlan", "orderDone", "oven", "ovenPlan", "ovenDone", "approve", "learnPlan", "learnDone", "decide", "evidence", "finished"] as const;
export type Phase = (typeof PHASES)[number];
export type Screen = "production" | "insights";
export const STEPS = 4;
export const stepNumber = (p: Phase) => (p.startsWith("order") ? 1 : p.startsWith("oven") ? 2 : p === "approve" || p.startsWith("learn") ? 3 : 4);
export const EXAMPLE: Partial<Record<Phase, string>> = {
  order: "The beach restaurant needs 40 sourdough and 40 croissants by 7:00.",
  oven: "Oven 2 is broken.",
};

export interface Tour {
  phase: Phase;
  /** The production day that the notes below are about. */
  day?: string;
  /** Orders that were there before the visitor sent one. */
  known?: string[];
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
export const isModified = (s: State) => s.planVersion > 1 || s.changes.length > 0 || s.events.length > 0 || s.notes.length > 0 || !lesson(s, "proposed");

export const batchesOf = (plan: Plan | null, orderId?: string) => plan?.batches.filter((b) => b.allocations.some((a) => a.orderId === orderId)).map((b) => b.id) ?? [];
/** Minutes that the plan gives a step, if every batch gets the same. */
export function plannedMinutes(plan: Plan | null, { target, step }: Lesson["rule"]): number | undefined {
  const all = new Set(plan?.tasks.filter((t) => t.product === target && t.step === step).map((t) => t.end - t.start));
  return all.size === 1 ? [...all][0] : undefined;
}
const upToDate = (s: State) => s.changes.length === 0 && !!s.plan && validateProductionPlan(s.plan, s.orders, currentSetup(s)).length === 0;

function next(t: Tour, s: State, screen: Screen): Tour {
  if (t.phase === "welcome" || t.phase === "finished") return t;
  if (t.day !== s.productionDate) {
    // A new production day has new orders and no faults, so the first two steps start again.
    const early = stepNumber(t.phase) < 3;
    return { ...t, phase: early ? "order" : t.phase, day: s.productionDate, known: s.orders.map((o) => o.id), orderId: undefined };
  }
  switch (t.phase) {
    case "order": {
      const order = s.orders.find((o) => !t.known?.includes(o.id));
      return order ? { ...t, phase: "orderPlan", orderId: order.id } : t;
    }
    case "orderPlan":
      if (!s.orders.some((o) => o.id === t.orderId)) return { ...t, phase: "order" };
      return batchesOf(s.plan, t.orderId).length && upToDate(s) ? { ...t, phase: "orderDone" } : t;
    case "oven": return ovenStatus(s).out.length ? { ...t, phase: "ovenPlan" } : t;
    case "ovenPlan":
      if (!ovenStatus(s).out.length) return { ...t, phase: "oven" };
      return upToDate(s) ? { ...t, phase: "ovenDone" } : t;
    case "ovenDone": return screen === "insights" ? { ...t, phase: "approve" } : t;
    case "approve": {
      const open = lesson(s, "proposed");
      if (open) {
        const before = plannedMinutes(s.plan, open.rule), problems = s.plan?.problems.length ?? 0;
        return open.id === t.lessonId && before === t.before && problems === t.problems ? t : { ...t, lessonId: open.id, before, problems };
      }
      return t.lessonId && lesson(s, "approved")?.id === t.lessonId ? { ...t, phase: "learnPlan" } : t;
    }
    case "learnPlan": {
      const learned = lesson(s, "approved");
      if (!learned) return { ...t, phase: "approve" };
      const minutes = plannedMinutes(s.plan, learned.rule);
      const used = !s.changes.includes(describeRule(learned.rule, learned.weekday)) && (minutes === undefined || minutes === learned.rule.minutes);
      return used ? { ...t, phase: "learnDone" } : t;
    }
    case "learnDone": return screen === "insights" ? { ...t, phase: "decide" } : t;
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
