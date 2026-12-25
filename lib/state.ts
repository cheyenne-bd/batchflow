import {
  DAY_END, DAY_START, DEFAULT_DUE, OVENS, PROOF_HOLD, STATIONS,
  PRODUCTS, RECIPES, STEP_NOUN, addDays, describeRule, isUsableRule, label, clock, ruleKey,
  type DayEvent, type KnowledgeItem, type Note, type Order, type OrderLine, type Plan, type Rule, type Run, type Resource, type Source, type Step, type Target, type Task, type CustomerType,
} from "./domain";
import { generateProductionPlan, resolveSetup, validateProductionPlan, type Setup } from "./engine";
import { addProposal, proposeFromRuns, updateBakeryKnowledge } from "./learning";
import type { PlannedDay } from "./summary";
import { STARTING_KNOWLEDGE, demoOrders, generateHistory, runsFromDay } from "./synthetic/history";

/** The production day that started last. Its orders are fixed, and it uses what was known when it started. */
export interface RunningDay extends PlannedDay {
  knowledge: KnowledgeItem[];
  /** Dough that was in the wrong place when something broke. Only the baker can say whether it is still good. */
  checks: string[];
}
export interface State {
  /** The day this copy started from the sample data. The sample history ends before it. */
  sampleDate?: string;
  /** This copy's own finished production days since then, at most seven. */
  days?: PlannedDay[];
  running?: RunningDay;
  /** The next day that has not started. Orders, events and the plan below are for this day. */
  productionDate: string;
  nextId: number;
  orders: Order[];
  events: DayEvent[];
  notes: Note[];
  knowledge: KnowledgeItem[];
  runs: Run[];
  plan: Plan | null;
  planVersion: number;
  /** What the last change replaced. */
  undo?: { id: string; at: string; before: Snapshot };
}
type Snapshot = Pick<State, "running" | "orders" | "events" | "notes" | "knowledge" | "runs" | "plan">;

/** Meaning of one message, after times have been converted to minutes. Dates are the ones that the message names, or null. */
export interface Extraction {
  reply: string;
  orders: { action: "add" | "replace" | "cancel"; orderId: string | null; customer: string; customerType: CustomerType; date: string | null; due: number | null; lines: OrderLine[] }[];
  dayRules: { rule: Rule; date: string | null }[];
  /** Something that was out, or someone who was away, and is back. */
  back: { resource: Resource; date: string | null }[];
  lastingRules: { rule: Rule; weekday: number | null }[];
  reports: { target: Target; step: Step; actualMinutes: number | null; extraMinutes: number | null; reason: string | null }[];
  notes: { text: string; lasting: boolean }[];
}
export interface Suggestion { id: string; text: string }
export type Day = "running" | "next";
export interface Outcome {
  state: State; saved: string[];
  /** Kept apart from `saved`, because their status changes after the message. */
  suggestions: Suggestion[];
  /** What happened to the plans, worded by code. */
  updates: { day: Day; title: string; text: string }[];
}

export const LIMITS = { orders: 30, batches: 40, quantity: 300, events: 20, notes: 20, knowledge: 80 };

/** The bakery is in Panama, which is UTC-5 all year. */
const panama = (now: Date) => new Date(now.getTime() - 5 * 3600_000).toISOString();
/** The day being planned: the next one that has not started. Once work starts at DAY_START, that day's orders are fixed. */
export function planningDate(now = new Date()): string {
  return addDays(panama(new Date(now.getTime() - DAY_START * 60_000)).slice(0, 10), 1);
}
const minutesNow = (now: Date) => { const t = panama(now); return Number(t.slice(11, 13)) * 60 + Number(t.slice(14, 16)); };
export const plannedDay = (date: string, now = new Date()): "today" | "tomorrow" => (panama(now).slice(0, 10) === date ? "today" : "tomorrow");
export const bakeryTime = (now = new Date()): string => panama(now).slice(0, 16).replace("T", " ");

/** The time in the day that is being worked on, or null when no work is under way. */
export function workingAt(s: Pick<State, "running">, now = new Date()): number | null {
  const at = minutesNow(now), r = s.running;
  if (!r || panama(now).slice(0, 10) !== r.date || at < DAY_START) return null;
  return r.plan.tasks.some((t) => t.end > at) ? at : null;
}

export const currentSetup = (s: State) => resolveSetup(s.knowledge, s.events, s.productionDate);
export const runningSetup = (r: RunningDay) => resolveSetup(r.knowledge, r.events, r.date);

const ordersForNewDay = (date: string, newId: () => string): Order[] => demoOrders(date).map((o) => ({ ...o, id: newId() }));

const approvedNow = (knowledge: KnowledgeItem[]) => knowledge.filter((k) => k.status === "approved").map(({ sources: _, ...k }) => k);
/** A day with sample orders, for copies that have no plan of their own for it. */
function sampleDay(date: string, knowledge: KnowledgeItem[], events: DayEvent[]): RunningDay {
  const orders = ordersForNewDay(date, (() => { let n = 1; return () => `t${n++}`; })());
  const known = approvedNow(knowledge);
  return { date, orders, events, knowledge: known, checks: [], plan: generateProductionPlan({ date, orders, setup: resolveSetup(known, events, date) }) };
}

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
  return replan({
    sampleDate: productionDate, days: [], running: sampleDay(addDays(productionDate, -1), knowledge, []),
    productionDate, nextId, orders, events: [], notes: [], knowledge, runs, plan: null, planVersion: 0,
  });
}

/** A finished day joins the history. Steps that nobody reported are assumed to have gone to plan. */
function finish(s: State, day: PlannedDay | undefined): State {
  if (!day) return s;
  const known = new Set(s.runs.filter((r) => r.date === day.date).map((r) => `${r.target}:${r.step}`));
  return {
    ...s, days: [...(s.days ?? []).filter((d) => d.date !== day.date), day].slice(-7),
    runs: [...s.runs, ...runsFromDay(day, []).filter((r) => !known.has(`${r.target}:${r.step}`))],
  };
}

/**
 * Work starts on the planned day, and planning moves on to the day after it.
 * Orders, absences and one-day notes start again. Knowledge, reports, lasting notes and open faults stay.
 */
export function startDay(old: State, productionDate: string): State {
  const before = addDays(productionDate, -1);
  const started: RunningDay | undefined = old.plan ? { date: old.productionDate, plan: old.plan, orders: old.orders, events: old.events, knowledge: approvedNow(old.knowledge), checks: [] } : undefined;
  let s = finish(old, old.running);
  // After a break of more than a day, the last plan is history too.
  const direct = started?.date === before;
  if (!direct) s = finish(s, started);
  let nextId = s.nextId;
  const orders = ordersForNewDay(productionDate, () => `o${nextId++}`);
  const events = s.events.filter((e) => e.ongoing);
  return replan({
    sampleDate: s.sampleDate ?? s.productionDate, days: s.days, running: direct ? started : sampleDay(before, s.knowledge, events),
    productionDate, nextId, orders, events, notes: s.notes.filter((n) => n.lasting),
    // Superseded suggestions are no longer needed, and would fill the limit over time.
    knowledge: s.knowledge.filter((k) => k.status !== "replaced" || k.source === "starting_profile"),
    runs: s.runs, plan: null, planVersion: 0,
  });
}

/** Copies saved before plans updated themselves have no running day, and may hold changes that were never planned. */
export function upgrade(s: State & { changes?: string[]; earlierPlans?: unknown }): State {
  if (s.running) return s;
  const { changes, earlierPlans: _, ...rest } = s;
  const before = addDays(s.productionDate, -1), last = s.days?.find((d) => d.date === before);
  const next: State = {
    ...rest, days: s.days?.filter((d) => d !== last),
    running: last ? { ...last, knowledge: last.knowledge ?? STARTING_KNOWLEDGE, checks: [] } : sampleDay(before, s.knowledge, []),
  };
  return changes?.length ? replan(next) : next;
}

/** The last seven production days. Sample days are recreated instead of stored. */
export function recentDays(s: State): PlannedDay[] {
  const own = s.days ?? [];
  return [...(own.length < 7 ? generateHistory(addDays(s.sampleDate ?? s.productionDate, -15)) : []), ...own].slice(-7);
}

/** Ovens on one day, from the given time on. An oven with any outage does not count as available. */
export function ovenStatus({ blocked, capacity }: Pick<Setup, "blocked" | "capacity">, from = DAY_START): { available: number; total: number; out: string[] } {
  const out = OVENS.flatMap((o) => {
    if (capacity[o] <= 0) return [`${label(o)} out`];
    const windows = (blocked[o] ?? []).filter(([a, b]) => a < DAY_END && b > from);
    const when = windows.map(([a, b]) => [a > from && `from ${clock(a)}`, b < DAY_END && `until ${clock(b)}`].filter(Boolean).join(" "));
    return windows.length ? [`${label(o)} out ${when.every(Boolean) ? when.join(" and ") : ""}`.trim()] : [];
  });
  return { available: OVENS.length - out.length, total: OVENS.length, out };
}

function checked(plan: Plan, orders: Order[], setup: Setup, now?: number): Plan {
  const errors = validateProductionPlan(plan, orders, setup, now);
  if (errors.length) throw new Error(`Plan failed validation: ${errors.join("; ")}`);
  return plan;
}
/** Plans the next day again. An invalid plan is never saved. */
export function replan(s: State): State {
  const setup = currentSetup(s);
  return { ...s, planVersion: s.planVersion + 1, plan: checked(generateProductionPlan({ date: s.productionDate, orders: s.orders, setup }), s.orders, setup) };
}
/** Plans the rest of the running day again. Work that is done, or can continue, stays where it is. */
export function replanRunning(r: RunningDay, now: number): RunningDay {
  const setup = runningSetup(r);
  const plan = checked(generateProductionPlan({ date: r.date, orders: r.orders, setup, previous: r.plan, now }), r.orders, setup, now);
  const same = (t: Task) => plan.tasks.some((x) => x.id === t.id && x.start === t.start && x.station === t.station);
  const checks = plan.batches.flatMap((b) => {
    const name = `${b.quantity} ${label(b.product).toLowerCase()}`;
    const stopped = r.plan.tasks.find((t) => t.batchId === b.id && t.start < now && t.end > now && !same(t));
    if (stopped) return [`${name}: stopped during ${STEP_NOUN[stopped.step]}`];
    const own = (step: Step) => plan.tasks.find((t) => t.batchId === b.id && t.step === step);
    const proof = own("proof"), bake = own("bake");
    return proof && proof.start < now && bake && bake.start > now && bake.start - proof.end > PROOF_HOLD ? [`${name}: waits ${bake.start - proof.end} min for an oven after proofing`] : [];
  });
  return { ...r, plan, checks: [...new Set([...r.checks, ...checks])] };
}
/** Tasks that are new in a plan or have moved. */
export function movedTasks(before: Plan | null | undefined, after: Plan): string[] {
  const old = new Map(before?.tasks.map((t) => [t.id, t]));
  return after.tasks.filter((t) => { const o = old.get(t.id); return !o || o.start !== t.start || o.end !== t.end || o.station !== t.station || o.baker !== t.baker; }).map((t) => t.id);
}
export function describeProblem(p: Plan["problems"][number], orders: Order[]): string {
  const who = [...new Set(p.orderIds.map((id) => orders.find((o) => o.id === id)?.customer ?? "an earlier order"))].join(", ");
  return `${label(p.product)} for ${who}: ${p.kind === "late" ? `${p.minutesLate} min late` : "not scheduled"}. ${p.reason}`;
}

const snapshot = ({ running, orders, events, notes, knowledge, runs, plan }: State): Snapshot => ({ running, orders, events, notes, knowledge, runs, plan });
const undoable = (before: State, after: State, now: Date): State => ({ ...after, nextId: after.nextId + 1, undo: { id: `u${after.nextId}`, at: now.toISOString(), before: snapshot(before) } });

/** Takes back the last change. Today's work cannot go back in time, so if anything has started since, the rest of the day is planned again. */
export function undoLast(s: State, id: string, now = new Date()): State {
  if (!s.undo || s.undo.id !== id) return s;
  const { undo, ...rest } = s;
  const next: State = { ...rest, ...undo.before, planVersion: s.planVersion + 1 };
  const old = undo.before.running, at = minutesNow(now), then = minutesNow(new Date(undo.at));
  if (old && s.running && old.plan !== s.running.plan && workingAt(s, now) !== null) {
    const since = [...old.plan.tasks, ...s.running.plan.tasks].some((t) => t.start >= then && t.start < at);
    if (since) next.running = replanRunning({ ...old, plan: s.running.plan, checks: s.running.checks }, at);
  }
  return next;
}

/** The person's decision. An approved lesson is used from the next day's plan on; the day being worked on keeps its own. */
export function decide(s: State, id: string, approve: boolean, now = new Date()): State {
  if (!s.knowledge.some((k) => k.id === id && k.status === "proposed")) return s;
  const next = { ...s, knowledge: updateBakeryKnowledge(s.knowledge, id, approve, s.runs) };
  return undoable(s, approve ? replan(next) : next, now);
}

/** What became of a suggestion that a message led to. */
export function suggestionStatus({ id, text }: Suggestion, s: Pick<State, "knowledge">): string {
  const item = s.knowledge.find((k) => k.id === id && describeRule(k.rule, k.weekday) === text);
  switch (item?.status) {
    case "proposed": return `Waiting for approval in Insights: ${text}`;
    case "approved": return `Approved, used in planning: ${text}`;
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
  const task = s.running?.date === date ? s.running.plan.tasks.find((t) => (t.product ?? t.station) === target && t.step === step) : undefined;
  if (task) return task.end - task.start;
  const known = (s.running?.date === date ? s.running : recentDays(s).findLast((d) => d.date <= date))?.knowledge ?? STARTING_KNOWLEDGE;
  return resolveSetup(known, [], date).duration(target, step);
}

const batchCount = (orders: Order[]) => PRODUCTS.reduce((n, p) => n + Math.ceil(
  orders.flatMap((o) => o.lines).filter((l) => l.product === p).reduce((q, l) => q + l.quantity, 0) / RECIPES[p].batchSize), 0);
const summary = (o: Pick<Order, "customer" | "due" | "lines">) =>
  `${o.customer}, ${clock(o.due)}: ${o.lines.map((l) => `${l.quantity} ${label(l.product).toLowerCase()}`).join(", ")}`;

/** Equipment stays broken until someone says otherwise. A person who is away is away for one day. */
const isEquipment = (r: Rule) => r.type === "capacity" || (r.type === "availability" && (STATIONS as readonly string[]).includes(r.resource));

/**
 * Applies an understood message and updates the plans it concerns. Never changes approved knowledge.
 * Faults and absences change the running day at once, from now on. Orders go into the next day.
 */
export function applyExtraction(input: State, x: Extraction, text = "", now = new Date()): Outcome {
  const s: State = structuredClone(input);
  const saved: string[] = [];
  const suggestions: Suggestion[] = [];
  const day = plannedDay(s.productionDate, now);
  const at = workingAt(s, now);
  let nextChanged = false, runningChanged = false;
  const later = "BatchFlow plans one day ahead, so please send this again on the day before";
  const source = (about: string, reason: string | null = null): Source => ({ text, receivedAt: now.toISOString(), about, reason });
  const newId = (prefix: string) => `${prefix}${s.nextId++}`;
  const note = (text: string, lasting: boolean) => {
    if (s.notes.length >= LIMITS.notes) { saved.push("Not saved: the demo already holds the maximum number of notes"); return; }
    s.notes.push({ id: newId("n"), text: text.slice(0, 160), lasting, source: source(s.productionDate) });
    saved.push(`Saved as a note, not enforced in the plan: ${text.slice(0, 160)}`);
  };

  for (const o of x.orders) {
    if (o.date && o.date !== s.productionDate) {
      saved.push(o.date < s.productionDate ? `Not changed: orders for a day are fixed once work starts at ${clock(DAY_START)}` : `Not saved: ${later}`);
      continue;
    }
    const existing = o.orderId ? s.orders.find((k) => k.id === o.orderId) : undefined;
    if (o.action !== "add" && !existing) { saved.push(`Not changed: no matching order for ${o.customer.slice(0, 40)}`); continue; }
    if (o.action === "cancel") {
      s.orders = s.orders.filter((k) => k !== existing);
      nextChanged = true;
      saved.push(`Cancelled for ${day}: ${existing!.customer}`);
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
    nextChanged = true;
    saved.push(`${existing ? "Order changed" : "Order"} for ${day} – ${summary(order)}${assumed}`);
  }

  const reports = [...x.reports];
  const put = (events: DayEvent[], rule: Rule, about: string, ongoing: boolean) =>
    [...events.filter((e) => ruleKey(e.rule) !== ruleKey(rule)), { id: newId("e"), rule, text: describeRule(rule), source: source(about), ...(ongoing && { ongoing }) }];
  for (const { rule, date: named } of x.dayRules) {
    if (!isUsableRule(rule)) { note(describeRule(rule), false); continue; }
    if (named && named > s.productionDate) { saved.push(`Not saved: ${later}`); continue; }
    if (s.events.length + (s.running?.events.length ?? 0) >= LIMITS.events) { saved.push("Not saved: the demo already holds the maximum number of updates"); continue; }
    const open = isEquipment(rule) && (rule.type !== "availability" || rule.unavailableTo >= 1440);
    // An earlier day cannot change any more. Equipment that broke then is still broken now.
    const earlier = named !== null && named < (s.running?.date ?? s.productionDate);
    if (earlier && !open && rule.type !== "duration") { saved.push("Nothing to change: that day is over"); continue; }
    const date = earlier && open ? null : named;
    const past = date !== null && date < s.productionDate;
    const forRunning = !!s.running && (at !== null ? date === null || past : past);
    if (forRunning && rule.type === "duration") { // how long something takes today is for learning, and does not move today's work
      reports.push({ target: rule.target, step: rule.step, actualMinutes: rule.minutes, extraMinutes: null, reason: null });
      continue;
    }
    if (forRunning && at !== null) {
      const now: Rule = rule.type === "availability" ? { ...rule, unavailableFrom: Math.max(rule.unavailableFrom, at) } : rule;
      if (now.type === "availability" && now.unavailableTo <= now.unavailableFrom) { saved.push(`Nothing to change: ${describeRule(rule)} is already over`); continue; }
      s.running!.events = put(s.running!.events, now, s.running!.date, false);
      runningChanged = true;
      saved.push(now.type === "availability" ? `Today: ${label(now.resource)} is unavailable from ${clock(now.unavailableFrom)}${now.unavailableTo < DAY_END ? ` until ${clock(now.unavailableTo)}` : ""}` : `Today: ${describeRule(now)}`);
    }
    if (!forRunning || open) {
      const next: Rule = forRunning && rule.type === "availability" ? { ...rule, unavailableFrom: 0 } : rule;
      s.events = put(s.events, next, s.productionDate, open);
      nextChanged = true;
      const until = open && rule.type === "availability" && next.type === "availability" && next.unavailableFrom <= DAY_START;
      saved.push(until ? `${label(rule.resource)} stays out of the plans until you say that it works` : `For ${day}: ${describeRule(next)}`);
    } else if (at === null) saved.push("Nothing to change: today's work is finished");
  }
  for (const { resource, date } of x.back) {
    if (date && date > s.productionDate) { saved.push(`Not saved: ${later}`); continue; }
    const about = (e: DayEvent) => (e.rule.type === "availability" || e.rule.type === "capacity") && e.rule.resource === resource;
    const now = date === null || date < s.productionDate;
    let found = false;
    if (now && at !== null && s.running!.events.some((e) => about(e) && (e.rule.type !== "availability" || e.rule.unavailableTo > at))) {
      s.running!.events = s.running!.events.flatMap((e) => (!about(e) ? [e] : e.rule.type !== "availability" || e.rule.unavailableFrom >= at ? [] : [{ ...e, rule: { ...e.rule, unavailableTo: at } }]));
      runningChanged = found = true;
    }
    if (s.events.some((e) => about(e) && (e.ongoing || !now || at === null))) {
      s.events = s.events.filter((e) => !(about(e) && (e.ongoing || !now || at === null)));
      nextChanged = found = true;
    }
    saved.push(found ? `${label(resource)} is available again` : `Nothing to change: ${label(resource).toLowerCase()} was already available`);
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
  for (const r of reports) {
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

  const updates: Outcome["updates"] = [];
  const result = (which: Day, name: string, plan: Plan, orders: Order[], extra: string[] = []) => updates.push({
    day: which, title: `${name} plan is updated${which === "running" ? ` from ${clock(at!)}` : ""}.`,
    text: [plan.problems.length ? `Not everything fits. ${plan.problems.slice(0, 3).map((p) => describeProblem(p, orders)).join(". ")}.` : "Every order is on time.",
      ...(extra.length ? [`Please check the dough: ${extra.join("; ")}.`] : [])].join(" "),
  });
  let state = s;
  if (runningChanged) {
    const running = replanRunning(s.running!, at!);
    state = { ...state, running };
    result("running", "Today's", running.plan, running.orders, running.checks.filter((c) => !input.running!.checks.includes(c)));
  }
  if (nextChanged) {
    state = replan(state);
    result("next", day === "today" ? "Today's" : "Tomorrow's", state.plan!, state.orders);
  }
  const changed = updates.length > 0 || suggestions.length > 0 || reported || s.notes.length > input.notes.length;
  return { state: changed ? undoable(input, state, now) : input, saved, suggestions, updates };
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
