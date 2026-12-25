import { describe, expect, it } from "vitest";
import { createSeedState, decide, recentDays } from "@/lib/state";
import { summarize } from "@/lib/summary";

const seed = createSeedState("2026-12-25");
const week = recentDays(seed);
const all = summarize(seed.knowledge, seed.runs, week);

describe("weekly summary", () => {
  it("finds the orders at risk and the step behind them", () => {
    expect([all.atRisk, all.orders]).toEqual([9, 26]);
    expect(all.cause).toMatchObject({ target: "croissants", step: "proof" });
    expect(all.customers.find((c) => c.name === "Surf hotel")!.worst).toBe(15); // baking rules are part of the replay
    expect(all.customers.reduce((n, c) => n + c.days, 0)).toBe(all.atRisk);
    expect(all.perDay.map((d) => d.late).reduce((a, b) => a + b)).toBe(all.atRisk);
    expect(all.perDay).toHaveLength(7);
  });
  it("puts the change that protects most orders first", () => {
    expect(all.recommendations).toHaveLength(3);
    expect(all.recommendations[0].title).toMatch(/^Proofing croissants takes 140/);
    expect(all.recommendations[0].knowledgeId).toBe(seed.knowledge.find((k) => k.status === "proposed")!.id);
    expect(all.recommendations[0].compare!.rows.map((r) => r[1])).toEqual([9, 0]);
    expect(all.recommendations[0].why).toMatch(/The plan allows 120 minutes/);
  });
  it("stops recommending what has been approved", () => {
    const id = seed.knowledge.find((k) => k.status === "proposed")!.id;
    const after = summarize(decide(seed, id, true).knowledge, seed.runs, week);
    expect(after.now).toBe(0);
    expect(after.atRisk).toBe(9); // the past does not change
    expect(after.recommendations.some((r) => r.knowledgeId)).toBe(false);
  });
  it("shows whether late orders are a reason to buy equipment, before and after the lesson", () => {
    const card = (s: typeof all) => s.recommendations.find((r) => /equipment/.test(r.title))!;
    expect(all.recommendations[1]).toBe(card(all));
    expect(card(all).compare!.rows.map((r) => r[1])).toEqual([9, 8, 0]);
    expect(card(all).why).toMatch(/leaves 8 of the 9 orders at risk\. The cause is a wrong time/);
    expect(all.purchase).toBeNull();
    const after = summarize(decide(seed, seed.knowledge.find((k) => k.status === "proposed")!.id, true).knowledge, seed.runs, week);
    expect(card(after).compare!.rows.map((r) => r[1])).toEqual([after.purchase!.without, after.purchase!.after, 0]);
    expect(after.purchase!.after).toBeGreaterThan(0);
    const rejected = summarize(decide(seed, seed.knowledge.find((k) => k.status === "proposed")!.id, false).knowledge, seed.runs, week);
    expect(card(rejected).title).toBe("Buying equipment would not fix the late orders");
    expect(card(rejected).why).not.toMatch(/cause/);
  });
  it("shows what learning changed, without claiming more than it did", () => {
    const before = all.learning, values = (c: { rows: [string, number][] }) => c.rows.map((r) => r[1]);
    expect(Object.values(before.from)).toEqual([20]); // oven 2 was first planned at 20 minutes
    expect(values(before.atRisk)).toEqual([9, 9]); // the oven lesson alone did not save an order
    expect(values(before.gap!)[1]).toBeLessThan(values(before.gap!)[0]);
    const after = summarize(decide(seed, seed.knowledge.find((k) => k.status === "proposed")!.id, true).knowledge, seed.runs, week).learning;
    expect(values(after.atRisk)).toEqual([9, 0]);
    expect(values(after.gap!)[1]).toBeLessThan(values(before.gap!)[1]);
  });
  it("claims nothing without reports", () => {
    const quiet = summarize(seed.knowledge, [], week);
    expect(quiet).toMatchObject({ atRisk: 0, cause: null, customers: [], overruns: [] });
  });
  it("is quick enough to run on every page view", () => {
    const start = performance.now();
    summarize(seed.knowledge, seed.runs, week);
    expect(performance.now() - start).toBeLessThan(2000);
  });
});
