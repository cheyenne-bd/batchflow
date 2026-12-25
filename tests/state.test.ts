import { zodTextFormat } from "openai/helpers/zod";
import { describe, expect, it } from "vitest";
import { messageSchema } from "@/lib/agent";
import { addDays, type Rule } from "@/lib/domain";
import { suggestionStatus, startDay, applyExtraction, createSeedState, currentSetup, decide, plannedDay, planningDate, replan, type Extraction } from "@/lib/state";

const seed = () => createSeedState("2026-01-20");
const empty: Extraction = { reply: "", orders: [], dayRules: [], lastingRules: [], reports: [], notes: [], forStartedDay: false };
const broken: Rule = { type: "availability", resource: "oven_2", unavailableFrom: 0, unavailableTo: 1440 };

describe("messages", () => {
  it("records a fault, explains the impact and leaves the plan alone until it is updated", () => {
    const s = seed();
    const out = applyExtraction(s, { ...empty, dayRules: [broken] });
    expect(out.state.plan).toEqual(s.plan);
    expect(out.impact).toMatch(/affects \d+ scheduled/);
    const next = replan(out.state);
    expect(next.changes).toEqual([]);
    expect(next.plan!.tasks.some((t) => t.station === "oven_2")).toBe(false);
  });
  it("turns a lasting statement into a proposal that works only after approval", () => {
    const out = applyExtraction(seed(), { ...empty, lastingRules: [{ rule: { type: "duration", target: "bagels", step: "bake", minutes: 35 }, weekday: null }] });
    const item = out.state.knowledge.at(-1)!;
    expect(item.status).toBe("proposed");
    expect(currentSetup(out.state).duration("bagels", "bake")).toBe(20);
    expect(currentSetup(decide(out.state, item.id, false)).duration("bagels", "bake")).toBe(20);
    expect(currentSetup(decide(out.state, item.id, true)).duration("bagels", "bake")).toBe(35);
  });
  it("proposes a new duration after three reports", () => {
    let s = createSeedState("2026-01-20");
    s = { ...s, runs: s.runs.filter((r) => r.target !== "bagels") };
    const report: Extraction = { ...empty, reports: [{ target: "bagels", step: "proof", actualMinutes: null, extraMinutes: 15, reason: null }] };
    for (let i = 0; i < 3; i++) s = applyExtraction({ ...s, productionDate: addDays("2026-01-20", i) }, report).state;
    expect(s.knowledge.at(-1)).toMatchObject({ status: "proposed", source: "repeated_reports", rule: { target: "bagels", minutes: 55 } });
  });
  it("replaces and cancels orders by id", () => {
    const s = seed();
    const change = { orderId: s.orders[0].id, customer: "Surf hotel", customerType: "restaurant" as const, due: 480, lines: [{ product: "bagels" as const, quantity: 5 }] };
    const replaced = applyExtraction(s, { ...empty, orders: [{ action: "replace", ...change }] }).state;
    expect(replaced.orders).toHaveLength(s.orders.length);
    expect(replaced.orders[0].lines).toEqual(change.lines);
    expect(applyExtraction(s, { ...empty, orders: [{ action: "cancel", ...change }] }).state.orders).toHaveLength(s.orders.length - 1);
    expect(applyExtraction(s, { ...empty, orders: [{ action: "cancel", ...change, orderId: "nope" }] }).state.orders).toHaveLength(s.orders.length);
  });
  it("assumes 08:00 for a new order without a time and keeps the time of an existing one", () => {
    const line = { customer: "Yoga place", customerType: "private" as const, due: null, lines: [{ product: "baguettes" as const, quantity: 40 }] };
    const s = seed();
    const added = applyExtraction(s, { ...empty, orders: [{ action: "add", orderId: null, ...line }] });
    expect(added.state.orders.at(-1)!.due).toBe(480);
    expect(added.saved[0]).toContain("assumed 08:00");
    const changed = applyExtraction(s, { ...empty, orders: [{ action: "replace", orderId: s.orders[0].id, ...line }] });
    expect(changed.state.orders[0].due).toBe(s.orders[0].due);
    expect(changed.saved[0]).not.toContain("assumed");
  });
  it("refuses orders beyond the demo limits and stays fast at the limit", () => {
    let s = seed();
    const add = (quantity: number, i = 0) => ({ action: "add" as const, orderId: null, customer: `C${i}`, customerType: "shop" as const, due: 500, lines: [{ product: "challah" as const, quantity }] });
    expect(applyExtraction(s, { ...empty, orders: [add(5000)] }).state.orders).toHaveLength(s.orders.length);
    for (let i = 0; i < 40; i++) s = applyExtraction(s, { ...empty, orders: [add(60, i)] }).state;
    const start = performance.now();
    expect(replan(s).plan!.problems.length).toBeGreaterThan(0);
    expect(performance.now() - start).toBeLessThan(5000);
  });
});

describe("sources", () => {
  const report = (extraMinutes: number, reason: string | null): Extraction => ({ ...empty, reports: [{ target: "croissants", step: "proof", actualMinutes: null, extraMinutes, reason }] });
  it("keeps the message, its dates and the stated reason with the report and the suggestion", () => {
    const s = applyExtraction(seed(), report(30, "unusual humidity"), "Needed 30 more, it was so humid", new Date("2026-01-19T15:00:00Z")).state;
    const source = { text: "Needed 30 more, it was so humid", receivedAt: "2026-01-19T15:00:00.000Z", about: "2026-01-19", reason: "unusual humidity", minutes: 150 };
    expect(s.runs.at(-1)!.sources).toEqual([source]);
    const suggestion = s.knowledge.findLast((k) => k.status === "proposed")!;
    expect(suggestion.sources).toContainEqual(source);
    expect(suggestion.evidence.at(-1)).toBe("2026-01-19: 150 min, planned 120. Reason given: unusual humidity");
  });
  it("keeps the first message when a second one corrects it", () => {
    const first = applyExtraction(seed(), report(30, null), "30 more").state;
    const run = applyExtraction(first, report(20, null), "sorry, 20").state.runs.at(-1)!;
    expect(run.minutes).toBe(140);
    expect(run.sources!.map((x) => [x.text, x.minutes])).toEqual([["30 more", 150], ["sorry, 20", 140]]);
  });
  it("has the baker's words behind every sample report", () => {
    expect(seed().runs.filter((r) => r.reported).every((r) => r.sources?.[0].text)).toBe(true);
  });
});

describe("reports after an estimate has changed", () => {
  const extra = (extraMinutes: number): Extraction => ({ ...empty, reports: [{ target: "croissants", step: "proof", actualMinutes: null, extraMinutes, reason: null }] });
  const last = (s: ReturnType<typeof seed>) => s.runs.filter((r) => r.target === "croissants" && r.step === "proof").sort((a, b) => a.date.localeCompare(b.date)).at(-1)!;
  const approved = () => { const s = seed(); return replan(decide(s, s.knowledge.find((k) => k.status === "proposed")!.id, true)); };
  it("adds extra minutes to the plan the bakers worked from, not to the new estimate", () => {
    const s = approved();
    expect(currentSetup(s).duration("croissants", "proof")).toBe(145);
    const out = applyExtraction(s, extra(30));
    expect(last(out.state)).toMatchObject({ date: "2026-01-19", planned: 120, minutes: 150 });
    expect(out.saved.join()).toContain("took 150 min, planned 120");
    expect(last(applyExtraction(out.state, extra(20)).state)).toMatchObject({ planned: 120, minutes: 140 }); // a correction uses the same plan
  });
  it("uses the new estimate once a day was planned with it", () => {
    const s = startDay(approved(), "2026-01-21");
    expect(last(applyExtraction(s, extra(10)).state)).toMatchObject({ date: "2026-01-20", planned: 145, minutes: 155 });
  });
  it("uses the old plan when the estimate was approved but the plan was never updated", () => {
    const s = seed();
    const next = startDay(decide(s, s.knowledge.find((k) => k.status === "proposed")!.id, true), "2026-01-21");
    expect(last(applyExtraction(next, extra(10)).state)).toMatchObject({ planned: 120, minutes: 130 });
  });
  it("falls back to what was known then for a step that was not planned that day", () => {
    let s = applyExtraction(seed(), { ...empty, lastingRules: [{ rule: { type: "duration", target: "bagels", step: "bake", minutes: 35 }, weekday: null }] }).state;
    s = replan(decide(s, s.knowledge.at(-1)!.id, true));
    s = { ...s, runs: s.runs.filter((r) => r.target !== "bagels") };
    const run = applyExtraction(s, { ...empty, reports: [{ target: "bagels", step: "bake", actualMinutes: null, extraMinutes: 5, reason: null }] }).state.runs.at(-1)!;
    expect(run).toMatchObject({ planned: 20, minutes: 25 });
  });
});

it("shows what became of a suggestion instead of what it was when the message was sent", () => {
  const bake = (minutes: number): Extraction => ({ ...empty, lastingRules: [{ rule: { type: "duration", target: "bagels", step: "bake", minutes }, weekday: null }] });
  const { state, suggestions: [x], saved } = applyExtraction(seed(), bake(35));
  expect(saved).toEqual([]);
  expect(suggestionStatus(x, state)).toBe("Waiting for approval in Insights: Baking bagels takes 35 minutes");
  const yes = decide(state, x.id, true);
  expect(suggestionStatus(x, yes)).toMatch(/^Approved, not in the plan yet/);
  expect(suggestionStatus(x, replan(yes))).toMatch(/^Approved, used in planning/);
  expect(suggestionStatus(x, decide(state, x.id, false))).toMatch(/^Rejected/);
  const newer = applyExtraction(state, bake(30)).state;
  expect(suggestionStatus(x, newer)).toMatch(/^Replaced/);
  expect(suggestionStatus(x, startDay(newer, "2026-01-21"))).toMatch(/^Replaced/); // no longer stored
});

describe("sample data", () => {
  it("varies the orders from day to day, and always fits them in", () => {
    const days = Array.from({ length: 60 }, (_, i) => createSeedState(addDays("2026-06-01", i)));
    const lines = days.map((s) => JSON.stringify(s.orders.map((o) => [o.customer, o.lines])));
    expect(lines.every((l, i) => l !== lines[i - 1])).toBe(true);
    expect(new Set(lines).size).toBeGreaterThan(50);
    expect(new Set(days.flatMap((s) => s.orders.flatMap((o) => o.lines.map((l) => l.product)))).size).toBe(8);
    expect(createSeedState("2026-06-01").orders).toEqual(days[0].orders);
    const beach = { action: "add" as const, orderId: null, customer: "Beach restaurant", customerType: "restaurant" as const, due: 420, lines: [{ product: "sourdough" as const, quantity: 40 }, { product: "croissants" as const, quantity: 40 }] };
    for (const s of days) {
      expect(s.orders.some((o) => o.lines.some((l) => l.product === "croissants"))).toBe(true);
      const learned = decide(applyExtraction(s, { ...empty, orders: [beach] }).state, s.knowledge.find((k) => k.status === "proposed")!.id, true);
      expect(replan(learned).plan!.problems).toEqual([]);
    }
  });
  it("tells the same story whatever the date", () => {
    for (let i = 0; i < 365; i += 1) {
      const s = createSeedState(addDays("2026-06-01", i));
      const learned = s.knowledge.filter((k) => k.source === "repeated_reports").map((k) => `${"target" in k.rule && k.rule.target}:${k.status}`).sort();
      expect(learned).toEqual(["croissants:proposed", "oven_2:approved"]);
      expect(s.plan!.problems).toEqual([]);
    }
  });
  it("plans the coming day until work starts at 02:30 in Panama, then the next day", () => {
    const at = (time: string) => { const now = new Date(`${time}:00-05:00`); const date = planningDate(now); return [date, plannedDay(date, now)]; };
    expect(at("2026-01-19T23:59")).toEqual(["2026-01-20", "tomorrow"]);
    expect(at("2026-01-20T00:00")).toEqual(["2026-01-20", "today"]);
    expect(at("2026-01-20T02:29")).toEqual(["2026-01-20", "today"]);
    expect(at("2026-01-20T02:30")).toEqual(["2026-01-21", "tomorrow"]);
  });
  it("says so when a request for today can only go into tomorrow's plan", () => {
    const x = { ...empty, dayRules: [broken], forStartedDay: true };
    expect(applyExtraction(seed(), x, "", new Date("2026-01-19T05:00:00-05:00")).saved.join()).toMatch(/goes into tomorrow's plan/);
    expect(applyExtraction(seed(), x, "", new Date("2026-01-20T01:00:00-05:00")).saved.join()).not.toMatch(/tomorrow/);
  });
});

it("uses only schema features that Structured Outputs accepts", () => {
  const text = JSON.stringify(zodTextFormat(messageSchema, "m"));
  expect(text).not.toContain("oneOf");
  expect(text).toContain('"strict":true');
});
