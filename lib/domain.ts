/** Times are minutes since midnight on the production day. */
export const PRODUCTS = [
  "sourdough", "baguettes", "challah", "burekas",
  "croissants", "sandwich_bread", "bread_rolls", "bagels",
] as const;
export type Product = (typeof PRODUCTS)[number];

export const BAKERS = ["carlos", "maria", "luis"] as const;
export type Baker = (typeof BAKERS)[number];
export const OVENS = ["oven_1", "oven_2"] as const;
export type Oven = (typeof OVENS)[number];
export const STATIONS = ["mixer", "worktable", "proofing_area", ...OVENS] as const;
export type Station = (typeof STATIONS)[number];
/** "bakery" stands for everything at once, for example an early closing. */
export const RESOURCES = [...STATIONS, ...BAKERS, "bakery"] as const;
export type Resource = (typeof RESOURCES)[number];

export const CUSTOMER_TYPES = ["restaurant", "shop", "private"] as const;
export type CustomerType = (typeof CUSTOMER_TYPES)[number];

export const STEPS = ["mix", "shape", "proof", "bake", "preheat"] as const;
export type Step = (typeof STEPS)[number];
export type Target = Product | Oven;

/** The only constraints the engine can enforce. Anything else is kept as a note. */
export type Rule =
  | { type: "duration"; target: Target; step: Step; minutes: number }
  | { type: "capacity"; resource: Station; units: number }
  | { type: "incompatibility"; a: Product; b: Product }
  | { type: "skill"; baker: Baker; product: Product; allowed: boolean }
  | { type: "availability"; resource: Resource; unavailableFrom: number; unavailableTo: number }
  | { type: "priority"; customerType: CustomerType; rank: number };

export interface OrderLine { product: Product; quantity: number }
export interface Order {
  id: string;
  customer: string;
  customerType: CustomerType;
  due: number;
  lines: OrderLine[];
}

export type KnowledgeStatus = "proposed" | "approved" | "rejected" | "replaced";
/** Where a piece of information came from. Kept so that later versions can learn more from it, such as the effect of humidity. */
export interface Source {
  /** The baker's own words. */
  text: string;
  receivedAt: string; // ISO 8601, UTC
  /** The production day it describes, or the first day it applies to. */
  about: string;
  /** The cause the baker gave, if any. Not used by the planner. */
  reason: string | null;
  /** What a report said the step took, even if a later report corrected it. */
  minutes?: number;
}

export interface KnowledgeItem {
  id: string;
  rule: Rule;
  /** 0 = Sunday. null = every day. */
  weekday: number | null;
  status: KnowledgeStatus;
  source: "starting_profile" | "baker_statement" | "repeated_reports";
  evidence: string[];
  sources?: Source[];
  /** Runs known when the item was decided, so a rejected idea needs new evidence to return. */
  runsAtDecision?: number;
}

export interface DayEvent {
  id: string; rule: Rule; text: string; source?: Source;
  /** A fault that lasts until someone says it is fixed, so it is carried over to the next day. */
  ongoing?: boolean;
}
export interface Note { id: string; text: string; lasting: boolean; source?: Source }

/** One production day of one step. Unreported runs are assumed to match the plan. */
export interface Run { date: string; target: Target; step: Step; planned: number; minutes: number; reported: boolean; sources?: Source[] }

export interface Task {
  id: string;
  batchId: string | null;
  product: Product | null;
  step: Step;
  station: Station;
  baker: Baker | null;
  start: number;
  end: number;
}
export interface Batch {
  id: string;
  product: Product;
  quantity: number;
  due: number;
  allocations: { orderId: string; quantity: number }[];
}
export interface Problem {
  kind: "late" | "unscheduled";
  orderIds: string[];
  product: Product;
  minutesLate: number | null;
  reason: string;
}
export interface Plan { date: string; batches: Batch[]; tasks: Task[]; problems: Problem[] }

export const DAY_START = 150; // 02:30
export const DAY_END = 840; // 14:00
export const DEFAULT_DUE = 480; // 08:00, for orders that do not mention a time
export const PROOF_HOLD = 20; // proofed dough may wait this long for an oven

export const RECIPES: Record<Product, { batchSize: number; steps: [Exclude<Step, "preheat">, number][] }> = {
  // Overnight and laminated doughs are assumed ready, so they start at shaping.
  sourdough: { batchSize: 20, steps: [["shape", 25], ["proof", 60], ["bake", 40]] },
  baguettes: { batchSize: 30, steps: [["mix", 15], ["shape", 20], ["proof", 60], ["bake", 25]] },
  challah: { batchSize: 20, steps: [["mix", 15], ["shape", 30], ["proof", 75], ["bake", 30]] },
  burekas: { batchSize: 40, steps: [["mix", 15], ["shape", 35], ["bake", 30]] },
  croissants: { batchSize: 40, steps: [["shape", 30], ["proof", 120], ["bake", 20]] },
  sandwich_bread: { batchSize: 20, steps: [["mix", 15], ["shape", 15], ["proof", 70], ["bake", 35]] },
  bread_rolls: { batchSize: 48, steps: [["mix", 15], ["shape", 20], ["proof", 50], ["bake", 20]] },
  bagels: { batchSize: 40, steps: [["mix", 15], ["shape", 30], ["proof", 40], ["bake", 20]] },
};
export const DEFAULT_PREHEAT = 20;
export const DEFAULT_CAPACITY: Record<Station, number> = { mixer: 1, worktable: 2, proofing_area: 8, oven_1: 2, oven_2: 2 };
export const SHIFTS: Record<Baker, [number, number]> = { carlos: [150, 630], maria: [180, 660], luis: [300, 780] };

const NAMES: Partial<Record<string, string>> = { proofing_area: "proofing area", bakery: "the bakery" };
export function label(id: string): string {
  const s = NAMES[id] ?? id.replaceAll("_", " ");
  return s.charAt(0).toUpperCase() + s.slice(1);
}
export function clock(min: number): string {
  const m = Math.max(0, Math.round(min));
  return `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
}
export function parseClock(s: string): number {
  const m = /^([01]?\d|2[0-4]):([0-5]\d)$/.exec(s.trim());
  if (!m) throw new Error(`Invalid time: ${s}`);
  return Math.min(1440, Number(m[1]) * 60 + Number(m[2]));
}
const WEEKDAYS = ["Sundays", "Mondays", "Tuesdays", "Wednesdays", "Thursdays", "Fridays", "Saturdays"];
export const STEP_NOUN: Record<Step, string> = { mix: "mixing", shape: "shaping", proof: "proofing", bake: "baking", preheat: "preheating" };
export function describeRule(rule: Rule, weekday: number | null = null): string {
  const when = weekday === null ? "" : ` on ${WEEKDAYS[weekday]}`;
  switch (rule.type) {
    case "duration": return `${label(STEP_NOUN[rule.step])} ${label(rule.target).toLowerCase()} takes ${rule.minutes} minutes${when}`;
    case "capacity": return `${label(rule.resource)} holds ${rule.units} ${rule.units === 1 ? "batch" : "batches"} at a time${when}`;
    case "incompatibility": return `${label(rule.a)} and ${label(rule.b).toLowerCase()} cannot share an oven${when}`;
    case "skill": return `${label(rule.baker)} ${rule.allowed ? "can make" : "does not make"} ${label(rule.product).toLowerCase()}${when}`;
    case "availability": return `${label(rule.resource)} is unavailable ${rule.unavailableFrom <= 0 && rule.unavailableTo >= 1440 ? "all day" : `${clock(rule.unavailableFrom)}–${clock(rule.unavailableTo)}`}${when}`;
    case "priority": return `${label(rule.customerType)} orders have priority ${rule.rank}${when}`;
  }
}
/** Rules with the same key replace one another. */
export function ruleKey(rule: Rule, weekday: number | null = null): string {
  const scope = weekday ?? "all";
  switch (rule.type) {
    case "duration": return `duration:${rule.target}:${rule.step}:${scope}`;
    case "capacity": return `capacity:${rule.resource}:${scope}`;
    case "incompatibility": return `incompatibility:${[rule.a, rule.b].sort().join("+")}:${scope}`;
    case "skill": return `skill:${rule.baker}:${rule.product}:${scope}`;
    case "availability": return `availability:${rule.resource}:${scope}`;
    case "priority": return `priority:${rule.customerType}:${scope}`;
  }
}
/** True when the rule describes something the engine can actually apply. */
export function isUsableRule(rule: Rule): boolean {
  switch (rule.type) {
    case "duration": {
      if (!Number.isInteger(rule.minutes) || rule.minutes < 5 || rule.minutes > 360) return false;
      if ((OVENS as readonly string[]).includes(rule.target)) return rule.step === "preheat";
      return RECIPES[rule.target as Product].steps.some(([s]) => s === rule.step);
    }
    case "capacity": return Number.isInteger(rule.units) && rule.units >= 0 && rule.units <= 20;
    case "incompatibility": return rule.a !== rule.b;
    case "availability": return rule.unavailableFrom < rule.unavailableTo;
    case "priority": return Number.isInteger(rule.rank) && rule.rank >= 1 && rule.rank <= 9;
    default: return true;
  }
}
export function weekdayOf(date: string): number { return new Date(`${date}T12:00:00Z`).getUTCDay(); }
export function addDays(date: string, n: number): string {
  const d = new Date(`${date}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}
