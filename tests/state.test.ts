import { zodTextFormat } from "openai/helpers/zod";
import { describe, expect, it } from "vitest";
import { messageSchema } from "@/lib/agent";
import { addDays, type Rule } from "@/lib/domain";
import { applyExtraction, createSeedState, currentSetup, decide, replan, tomorrow, type Extraction } from "@/lib/state";

const seed = () => createSeedState("2026-01-20");
const empty: Extraction = { reply: "", orders: [], dayRules: [], lastingRules: [], reports: [], notes: [] };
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
    const report: Extraction = { ...empty, reports: [{ target: "bagels", step: "proof", actualMinutes: null, extraMinutes: 15 }] };
    for (let i = 0; i < 3; i++) s = applyExtraction({ ...s, productionDate: addDays("2026-01-20", i) }, report).state;
    expect(s.knowledge.at(-1)).toMatchObject({ status: "proposed", source: "repeated_reports", rule: { target: "bagels", minutes: 55 } });
  });
  it("replaces and cancels orders by id", () => {
    const s = seed();
    const change = { orderId: s.orders[0].id, customer: "Surf hotel", customerType: "restaurant" as const, due: 480, lines: [{ product: "bagels" as const, quantity: 5 }] };
    const replaced = applyExtraction(s, { ...empty, orders: [{ action: "replace", ...change }] }).state;
    expect(replaced.orders).toHaveLength(2);
    expect(replaced.orders[0].lines).toEqual(change.lines);
    expect(applyExtraction(s, { ...empty, orders: [{ action: "cancel", ...change }] }).state.orders).toHaveLength(1);
    expect(applyExtraction(s, { ...empty, orders: [{ action: "cancel", ...change, orderId: "nope" }] }).state.orders).toHaveLength(2);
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
    expect(applyExtraction(s, { ...empty, orders: [add(5000)] }).state.orders).toHaveLength(2);
    for (let i = 0; i < 40; i++) s = applyExtraction(s, { ...empty, orders: [add(60, i)] }).state;
    const start = performance.now();
    expect(replan(s).plan!.problems.length).toBeGreaterThan(0);
    expect(performance.now() - start).toBeLessThan(5000);
  });
});

describe("sample data", () => {
  it("tells the same story whatever the date", () => {
    for (let i = 0; i < 365; i += 1) {
      const s = createSeedState(addDays("2026-06-01", i));
      const learned = s.knowledge.filter((k) => k.source === "repeated_reports").map((k) => `${"target" in k.rule && k.rule.target}:${k.status}`).sort();
      expect(learned).toEqual(["croissants:proposed", "oven_2:approved"]);
      expect(s.plan!.problems).toEqual([]);
    }
  });
  it("uses the bakery's own time zone", () => {
    expect(tomorrow(new Date("2026-01-20T04:59:00Z"))).toBe("2026-01-20");
    expect(tomorrow(new Date("2026-01-20T05:00:00Z"))).toBe("2026-01-21");
  });
});

it("uses only schema features that Structured Outputs accepts", () => {
  const text = JSON.stringify(zodTextFormat(messageSchema, "m"));
  expect(text).not.toContain("oneOf");
  expect(text).toContain('"strict":true');
});
