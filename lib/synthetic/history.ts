import { addDays, type DayEvent, type KnowledgeItem, type Order, type OrderLine, type Plan, type Rule, type Run, type Step, type Target } from "../domain";
import { generateProductionPlan, resolveSetup } from "../engine";
import { ONE_OFF_DAY, trueDuration } from "./truth";

/** What a message means. Written by the generator; in the product this comes from the LLM. */
export interface MessageLabel {
  reports: { target: Target; step: Step; extraMinutes: number }[];
  dayRules: Rule[];
}
export interface HistoryMessage { text: string; label: MessageLabel }
export interface HistoryDay { day: number; date: string; orders: Order[]; plan: Plan; events: DayEvent[]; messages: HistoryMessage[] }

function random(seed: number) { // mulberry32
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const RULES: Rule[] = [
  ...(["sourdough", "baguettes", "challah", "sandwich_bread"] as const).map((b) => ({ type: "incompatibility", a: "croissants", b }) as const),
  { type: "skill", baker: "carlos", product: "croissants", allowed: false },
  { type: "priority", customerType: "restaurant", rank: 1 },
  { type: "priority", customerType: "private", rank: 2 },
  { type: "priority", customerType: "shop", rank: 3 },
];
export const STARTING_KNOWLEDGE: KnowledgeItem[] = RULES.map((rule, i) => ({
  id: `k${i + 1}`, rule, weekday: null, status: "approved", source: "starting_profile", evidence: ["Part of the starting profile"],
}));

export function sampleOrders(day: number): Order[] {
  const r = random(day * 7919);
  const q = (min: number, max: number, step: number) => min + step * Math.floor(r() * ((max - min) / step + 1));
  const line = (product: OrderLine["product"], quantity: number): OrderLine => ({ product, quantity });
  const orders: Order[] = [
    { id: `d${day}-1`, customer: "Beach restaurant", customerType: "restaurant", due: 420,
      lines: [line("sourdough", q(10, 25, 5)), line("croissants", q(20, 40, 10)), line("bread_rolls", q(24, 48, 12))] },
    { id: `d${day}-2`, customer: "Surf hotel", customerType: "restaurant", due: 450,
      lines: [line("croissants", q(20, 40, 10)), line("sandwich_bread", q(10, 20, 5)), line("bagels", q(20, 40, 10))] },
    { id: `d${day}-3`, customer: "Bakery shop", customerType: "shop", due: 510,
      lines: [line("sourdough", q(15, 30, 5)), line("baguettes", q(20, 40, 10)), line("burekas", q(20, 40, 10)), line("croissants", q(20, 40, 10))] },
  ];
  if (r() < 0.6) orders.push({ id: `d${day}-4`, customer: "Family order", customerType: "private", due: 600,
    lines: [line("challah", q(4, 12, 2)), line("burekas", q(20, 40, 20))] });
  return orders;
}

/**
 * Orders for a day in the live demo. They vary with the date, and are the same for everyone on that date.
 * Kept apart from sampleOrders, which the replay depends on. The hotel always takes croissants, because the sample story is about them.
 */
export function demoOrders(date: string): Omit<Order, "id">[] {
  const r = random((Date.parse(`${date}T00:00:00Z`) / 86_400_000) * 7919);
  const pick = (from: OrderLine["product"][], n: number) => {
    const left = [...from];
    return Array.from({ length: n }, () => left.splice(Math.floor(r() * left.length), 1)[0]);
  };
  const line = (product: OrderLine["product"]): OrderLine => ({ product, quantity: 10 * (2 + Math.floor(r() * 3)) });
  const orders: Omit<Order, "id">[] = [
    { customer: "Surf hotel", customerType: "restaurant", due: 450, lines: [line("croissants"), ...pick(["bagels", "bread_rolls", "sandwich_bread", "baguettes"], 2).map(line)] },
    { customer: "Bakery shop", customerType: "shop", due: 510, lines: pick(["sourdough", "baguettes", "burekas", "croissants", "challah"], 3).map(line) },
  ];
  if (r() < 0.4) orders.push({ customer: "Family order", customerType: "private", due: 600, lines: pick(["challah", "burekas", "bagels"], 1).map(line) });
  return orders;
}

const CROISSANT = [
  (m: number) => `The croissants needed another ${m} minutes of proofing today.`,
  (m: number) => `Croissants were not ready on time, had to proof them ${m} min longer.`,
  (m: number) => `Proofing the croissants took ${m} minutes more than planned.`,
];
const OVEN = [
  (m: number) => `Oven 2 took ${m} minutes longer than planned to heat up.`,
  (m: number) => `Waited an extra ${m} min for oven 2 to get hot this morning.`,
];

/** Fourteen days planned with the starting knowledge. Bakers mention most problems, not all. */
export function generateHistory(firstDate: string, days = 14): HistoryDay[] {
  const r = random(2026);
  return Array.from({ length: days }, (_, i) => {
    const day = i + 1;
    const date = addDays(firstDate, i);
    const orders = sampleOrders(day);
    const messages: HistoryMessage[] = [];
    const events: DayEvent[] = [];
    if (day === ONE_OFF_DAY) {
      const rule: Rule = { type: "availability", resource: "maria", unavailableFrom: 0, unavailableTo: 240 };
      const text = "Maria is running an hour late today.";
      events.push({ id: `e${day}`, rule, text });
      messages.push({ text, label: { reports: [], dayRules: [rule] } });
    }
    const setup = resolveSetup(STARTING_KNOWLEDGE, events, date);
    const plan = generateProductionPlan({ date, orders, setup });
    const mention = (target: Target, step: Step, wording: ((m: number) => string)[]) => {
      if (!plan.tasks.some((t) => (t.product ?? t.station) === target && t.step === step)) return;
      const believed = setup.duration(target, step);
      const extraMinutes = trueDuration(target, step, believed, date) - believed;
      const speaks = r() < 0.75;
      const text = wording[Math.floor(r() * wording.length)](extraMinutes);
      if (speaks) messages.push({ text, label: { reports: [{ target, step, extraMinutes }], dayRules: [] } });
    };
    mention("croissants", "proof", CROISSANT);
    mention("oven_2", "preheat", OVEN);
    return { day, date, orders, plan, events, messages };
  });
}

/** One run per step per day. Uses only the plan and the understood messages, never the truth. */
export function runsFromDay(day: Pick<HistoryDay, "date" | "plan">, reports: (MessageLabel["reports"][number] & { text?: string })[]): Run[] {
  const seen = new Map<string, Run>();
  for (const t of day.plan.tasks) {
    const target = (t.product ?? t.station) as Target;
    const planned = t.end - t.start;
    seen.set(`${target}:${t.step}`, { date: day.date, target, step: t.step, planned, minutes: planned, reported: false });
  }
  for (const x of reports) {
    const run = seen.get(`${x.target}:${x.step}`);
    if (!run) continue;
    run.minutes = run.planned + x.extraMinutes;
    run.reported = true;
    if (x.text) run.sources = [{ text: x.text, receivedAt: `${day.date}T17:00:00.000Z`, about: day.date, reason: null, minutes: run.minutes }];
  }
  return [...seen.values()];
}
