import {
  DAY_END, DAY_START, DEFAULT_DUE, OVENS,
  PRODUCTS, RECIPES, addDays, describeRule, isUsableRule, label, clock, ruleKey,
  type DayEvent, type KnowledgeItem, type Note, type Order, type OrderLine, type Plan, type Rule, type Run, type Source, type Step, type Target, type CustomerType,
} from "./domain";
import { generateProductionPlan, resolveSetup, validateProductionPlan } from "./engine";
import { addProposal, proposeFromRuns, updateBakeryKnowledge } from "./learning";
import type { PlannedDay } from "./summary";
import { STARTING_KNOWLEDGE, demoOrders, generateHistory, runsFromDay } from "./synthetic/history";

export interface State {
  /** The day this copy started from the sample data. The sample history ends before it. */
  sampleDate?: string;
  /** This copy's own production days since then, at most seven. */
  days?: PlannedDay[];
  productionDate: string;
  nextId: number;
  orders: Order[];
  events: DayEvent[];
  notes: Note[];
  knowledge: KnowledgeItem[];
  runs: Run[];
  plan: Plan | null;
  planVersion: number;
  earlierPlans: { version: number; plan: Plan }[];
  /** Changes received after the current plan was made. */
  changes: string[];
}

/** Meaning of one message, after times have been converted to minutes. */
export interface Extraction {
  reply: string;
  orders: { action: "add" | "replace" | "cancel"; orderId: string | null; customer: string; customerType: CustomerType; due: number | null; lines: OrderLine[] }[];
  dayRules: Rule[];
  lastingRules: { rule: Rule; weekday: number | null }[];
  reports: { target: Target; step: Step; actualMinutes: number | null; extraMinutes: number | null; reason: string | null }[];
  notes: { text: string; lasting: boolean }[];
  /** The message asks for something on a production day that has already started. */
  forStartedDay: boolean;
}
export interface Suggestion { id: string; text: string }
/** Suggestions are kept apart from `saved`, because their status changes after the message. */
export interface Outcome { state: State; saved: string[]; suggestions: Suggestion[]; impact: string | null }

export const LIMITS = { orders: 30, batches: 40, quantity: 300, events: 20, notes: 20, knowledge: 80 };

/** The bakery is in Panama, which is UTC-5 all year. */
const panama = (now: Date) => new Date(now.getTime() - 5 * 3600_000).toISOString();
/** The day being planned: the next one that has not started. Once work starts at DAY_START, that day's plan is fixed. */
export function planningDate(now = new Date()): string {
  return addDays(panama(new Date(now.getTime() - DAY_START * 60_000)).slice(0, 10), 1);
}
export const plannedDay = (date: string, now = new Date()): "today" | "tomorrow" => (panama(now).slice(0, 10) === date ? "today" : "tomorrow");
export const bakeryTime = (now = new Date()): string => panama(now).slice(0, 16).replace("T", " ");

export function currentSetup(s: State) { return resolveSetup(s.knowledge, s.events, s.productionDate); }

const ordersForNewDay = (date: string, newId: () => string): Order[] => demoOrders(date).map((o) => ({ ...o, id: newId() }));

export function createSeedState(productionDate: string): State {
  const history = generateHistory(addDays(productionDate, -15));
  const runs = history.flatMap((d) => runsFromDay(d, d.messages.flatMap((m) => m.label.reports.map((r) => ({ ...r, text: m.text })))));
  let knowledge = STARTING_KNOWLEDGE;
  let nextId = 100;
  for (const p of proposeFromRuns(runs, resolveSetup(knowledge, [], productionDate).duration, knowledge)) {
    const id = `k${nextId++}`;
    knowledge = addProposal(knowledge, { ...p, id });
    // In the sample story the oven lesson is already approved and the croissant one is waiting.
    if (p.rule.type === "duration" && p.rule.step === "preheat") knowledge = updateBakeryKnowledge(knowledge, id, true, runs);
  }
  const orders = ordersForNewDay(productionDate, () => `o${nextId++}`);
  const state: State = { sampleDate: productionDate, days: [], productionDate, nextId, orders, events: [], notes: [], knowledge, runs, plan: null, planVersion: 0, earlierPlans: [], changes: [] };
  return replan(state);
}

/**
 * Starts the next production day. The finished day joins the history, assumed to have gone to plan until a baker says otherwise.
 * Orders, events and one-day notes start again. Knowledge, reports and lasting notes stay.
 */
export function startDay(s: State, productionDate: string): State {
  let nextId = s.nextId;
  const orders = ordersForNewDay(productionDate, () => `o${nextId++}`);
  const finished: PlannedDay[] = s.plan ? [{
    date: s.plan.date, plan: s.plan, events: s.events,
    orders: s.orders.filter((o) => s.plan!.batches.some((b) => b.allocations.some((a) => a.orderId === o.id))),
    knowledge: s.knowledge.filter((k) => k.status === "approved").map(({ sources: _, ...k }) => k),
  }] : [];
  return replan({
    sampleDate: s.sampleDate ?? s.productionDate, days: [...(s.days ?? []), ...finished].slice(-7),
    productionDate, nextId, orders, events: [], notes: s.notes.filter((n) => n.lasting),
    // Superseded suggestions are no longer needed, and would fill the limit over time.
    knowledge: s.knowledge.filter((k) => k.status !== "replaced" || k.source === "starting_profile"),
    runs: [...s.runs, ...finished.flatMap((d) => runsFromDay(d, []))],
    plan: null, planVersion: 0, earlierPlans: [], changes: [],
  });
}

/** The last seven production days. Sample days are recreated instead of stored. */
export function recentDays(s: State): PlannedDay[] {
  const own = s.days ?? [];
  return [...(own.length < 7 ? generateHistory(addDays(s.sampleDate ?? s.productionDate, -15)) : []), ...own].slice(-7);
}

/** Ovens as currently known, including changes the plan does not have yet. An oven with any outage does not count as available. */
export function ovenStatus(s: State): { available: number; total: number; out: string[] } {
  const { blocked, capacity } = currentSetup(s);
  const out = OVENS.flatMap((o) => {
    if (capacity[o] <= 0) return [`${label(o)} out`];
    const windows = (blocked[o] ?? []).filter(([from, to]) => from < DAY_END && to > DAY_START);
    const when = windows.map(([from, to]) => [from > DAY_START && `from ${clock(from)}`, to < DAY_END && `until ${clock(to)}`].filter(Boolean).join(" "));
    return windows.length ? [`${label(o)} out ${when.every(Boolean) ? when.join(" and ") : ""}`.trim()] : [];
  });
  return { available: OVENS.length - out.length, total: OVENS.length, out };
}

/** The only place where the plan changes. An invalid plan is never saved. */
export function replan(s: State): State {
  const setup = currentSetup(s);
  const plan = generateProductionPlan({ date: s.productionDate, orders: s.orders, setup });
  const errors = validateProductionPlan(plan, s.orders, setup);
  if (errors.length) throw new Error(`Plan failed validation: ${errors.join("; ")}`);
  return {
    ...s, plan, planVersion: s.planVersion + 1, changes: [],
    earlierPlans: s.plan ? [...s.earlierPlans, { version: s.planVersion, plan: s.plan }].slice(-5) : s.earlierPlans,
  };
}

export function decide(s: State, id: string, approve: boolean): State {
  const item = s.knowledge.find((k) => k.id === id && k.status === "proposed");
  if (!item) return s;
  return {
    ...s, knowledge: updateBakeryKnowledge(s.knowledge, id, approve, s.runs),
    changes: approve ? [...s.changes, describeRule(item.rule, item.weekday)] : s.changes,
  };
}

/** What became of a suggestion that a message led to. */
export function suggestionStatus({ id, text }: Suggestion, s: Pick<State, "knowledge" | "changes">): string {
  const item = s.knowledge.find((k) => k.id === id && describeRule(k.rule, k.weekday) === text);
  switch (item?.status) {
    case "proposed": return `Waiting for approval in Insights: ${text}`;
    case "approved": return s.changes.includes(text) ? `Approved, not in the plan yet: ${text}` : `Approved, used in planning: ${text}`;
    case "rejected": return `Rejected: ${text}`;
    default: return `Replaced by a newer suggestion: ${text}`;
  }
}

/**
 * Minutes the bakers were given for a step on a past day. Not today's estimate: that may have been approved since.
 * A step that was not in that day's plan falls back to what was known then.
 */
function plannedOn(s: State, date: string, target: Target, step: Step): number {
  const run = s.runs.find((r) => r.date === date && r.target === target && r.step === step);
  if (run) return run.planned;
  const known = recentDays(s).findLast((d) => d.date <= date)?.knowledge ?? STARTING_KNOWLEDGE;
  return resolveSetup(known, [], date).duration(target, step);
}

const batchCount = (orders: Order[]) => PRODUCTS.reduce((n, p) => n + Math.ceil(
  orders.flatMap((o) => o.lines).filter((l) => l.product === p).reduce((q, l) => q + l.quantity, 0) / RECIPES[p].batchSize), 0);
const summary = (o: Pick<Order, "customer" | "due" | "lines">) =>
  `${o.customer}, ${clock(o.due)}: ${o.lines.map((l) => `${l.quantity} ${label(l.product).toLowerCase()}`).join(", ")}`;

/** Applies an understood message. Never changes the plan or approved knowledge. */
export function applyExtraction(input: State, x: Extraction, text = "", now = new Date()): Outcome {
  const s: State = structuredClone(input);
  const saved: string[] = [];
  const suggestions: Suggestion[] = [];
  const day = plannedDay(s.productionDate, now);
  const source = (about: string, reason: string | null = null): Source => ({ text, receivedAt: now.toISOString(), about, reason });
  const newId = (prefix: string) => `${prefix}${s.nextId++}`;
  const note = (text: string, lasting: boolean) => {
    if (s.notes.length >= LIMITS.notes) { saved.push("Not saved: the demo already holds the maximum number of notes"); return; }
    s.notes.push({ id: newId("n"), text: text.slice(0, 160), lasting, source: source(s.productionDate) });
    saved.push(`Saved as a note, not enforced in the plan: ${text.slice(0, 160)}`);
  };

  for (const o of x.orders) {
    const existing = o.orderId ? s.orders.find((k) => k.id === o.orderId) : undefined;
    if (o.action !== "add" && !existing) { saved.push(`Not changed: no matching order for ${o.customer.slice(0, 40)}`); continue; }
    if (o.action === "cancel") {
      s.orders = s.orders.filter((k) => k !== existing);
      s.changes.push(`Cancelled: ${existing!.customer}`);
      saved.push(`Cancelled order: ${existing!.customer}`);
      continue;
    }
    const due = o.due ?? existing?.due ?? DEFAULT_DUE;
    const assumed = o.due === null && !existing ? " (no time given, assumed 08:00)" : "";
    const lines = o.lines.filter((l) => Number.isInteger(l.quantity) && l.quantity > 0);
    const order: Order = { id: existing?.id ?? newId("o"), customer: o.customer.trim().slice(0, 40) || "Customer", customerType: o.customerType, due, lines };
    const next = existing ? s.orders.map((k) => (k === existing ? order : k)) : [...s.orders, order];
    if (!lines.length || lines.some((l) => l.quantity > LIMITS.quantity) || next.length > LIMITS.orders || batchCount(next) > LIMITS.batches) {
      saved.push(`Not saved, the order is empty or larger than this demo supports: ${order.customer}`);
      continue;
    }
    s.orders = next;
    s.changes.push(`${existing ? "Changed" : "New"} order: ${order.customer}`);
    saved.push(`${existing ? "Order changed" : "Order"} – ${summary(order)}${assumed}`);
  }

  for (const rule of x.dayRules) {
    if (!isUsableRule(rule)) { note(describeRule(rule), false); continue; }
    if (s.events.length >= LIMITS.events) { saved.push("Not saved: the demo already holds the maximum number of updates for one day"); continue; }
    const text = describeRule(rule);
    s.events = s.events.filter((e) => ruleKey(e.rule) !== ruleKey(rule));
    s.events.push({ id: newId("e"), rule, text, source: source(s.productionDate) });
    s.changes.push(text);
    saved.push(`For ${day} (${s.productionDate}) only: ${text}`);
  }

  const propose = (item: Omit<KnowledgeItem, "id" | "status">) => {
    if (s.knowledge.length >= LIMITS.knowledge) { saved.push("Not saved: the demo already holds the maximum amount of knowledge"); return; }
    const id = newId("k");
    s.knowledge = addProposal(s.knowledge, { ...item, id, status: "proposed" });
    suggestions.push({ id, text: describeRule(item.rule, item.weekday) });
  };
  for (const { rule, weekday } of x.lastingRules) {
    if (!isUsableRule(rule)) { note(describeRule(rule, weekday), true); continue; }
    propose({ rule, weekday, source: "baker_statement", evidence: ["Stated by the baker in chat"], sources: [source(s.productionDate)] });
  }

  // Reports describe the last production day, so they feed learning, not the next plan.
  const usual = resolveSetup(s.knowledge, [], s.productionDate);
  const today = addDays(s.productionDate, -1);
  let reported = false;
  for (const r of x.reports) {
    const probe: Rule = { type: "duration", target: r.target, step: r.step, minutes: 60 };
    if (!isUsableRule(probe)) { saved.push(`Not saved: ${label(r.target)} has no ${r.step} step`); continue; }
    const planned = plannedOn(s, today, r.target, r.step);
    const minutes = r.actualMinutes ?? planned + (r.extraMinutes ?? 0);
    if (!Number.isFinite(minutes) || minutes < 1 || minutes > 720) { saved.push("Not saved: the reported time is not realistic"); continue; }
    const reason = r.reason?.trim().slice(0, 100) || null;
    // A later report for the same day corrects the time, but the earlier message is kept.
    const earlier = s.runs.find((k) => k.date === today && k.target === r.target && k.step === r.step)?.sources ?? [];
    const sources = [...earlier, { ...source(today, reason), minutes }].slice(-5);
    s.runs = s.runs.filter((k) => !(k.date === today && k.target === r.target && k.step === r.step));
    s.runs.push({ date: today, target: r.target, step: r.step, planned, minutes, reported: true, sources });
    saved.push(`Reported: ${label(r.target)} ${r.step} took ${minutes} min, planned ${planned}${reason ? `. Reason noted: ${reason}` : ""}`);
    reported = true;
  }
  if (reported) for (const p of proposeFromRuns(s.runs, usual.duration, s.knowledge)) propose(p);
  for (const n of x.notes) note(n.text, n.lasting);

  if (x.forStartedDay && day === "tomorrow" && s.changes.length > input.changes.length) {
    saved.push(`Today's plan is fixed once work starts at ${clock(DAY_START)}, so this goes into tomorrow's plan`);
  }

  let impact: string | null = null;
  if (s.changes.length > input.changes.length && s.plan) {
    const ids = new Set(s.plan.tasks.map((t) => t.id));
    const affected = new Set(validateProductionPlan(s.plan, [], currentSetup(s)).map((e) => e.split(":")[0]).filter((id) => ids.has(id)));
    impact = affected.size
      ? `This affects ${affected.size} scheduled ${affected.size === 1 ? "task" : "tasks"}. The plan has not changed. Select Update plan when you are ready.`
      : "The plan has not changed. Select Update plan to include this.";
  }
  return { state: s, saved, suggestions, impact };
}

export interface Insight { target: Target; step: Step; current: number; reports: Run[]; days: number }
export function generateInsights(s: State): Insight[] {
  const setup = resolveSetup(s.knowledge, [], s.productionDate);
  const groups = new Map<string, Run[]>();
  for (const r of s.runs) groups.set(`${r.target}:${r.step}`, [...(groups.get(`${r.target}:${r.step}`) ?? []), r]);
  return [...groups.values()]
    .map((g) => ({ target: g[0].target, step: g[0].step, current: setup.duration(g[0].target, g[0].step), reports: g.filter((r) => r.reported), days: g.length }))
    .filter((i) => i.reports.length > 0)
    .sort((a, b) => b.reports.length - a.reports.length);
}
