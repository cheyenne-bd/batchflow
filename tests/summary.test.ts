import { describe, expect, it } from "vitest";
import { createSeedState, decide } from "@/lib/state";
import { summarize } from "@/lib/summary";
import { recentDays } from "@/lib/synthetic/history";

const week = recentDays("2026-12-25");
const seed = createSeedState("2026-12-25");
const all = summarize(seed.knowledge, seed.runs, week);

describe("weekly summary", () => {
  it("finds the orders at risk and the step behind them", () => {
    expect([all.atRisk, all.orders]).toEqual([9, 26]);
    expect(all.cause).toMatchObject({ target: "croissants", step: "proof" });
    expect(all.customers.find((c) => c.name === "Surf hotel")!.worst).toBe(15); // baking rules are part of the replay
    expect(all.customers.reduce((n, c) => n + c.days, 0)).toBe(all.atRisk);
  });
  it("puts the change that protects most orders first", () => {
    expect(all.recommendations).toHaveLength(3);
    expect(all.recommendations[0].title).toMatch(/Approve: Proofing croissants/);
    expect(all.recommendations[0].effect).toMatch(/no orders would have been at risk, instead of 9/);
  });
  it("stops recommending what has been approved", () => {
    const id = seed.knowledge.find((k) => k.status === "proposed")!.id;
    const after = summarize(decide(seed, id, true).knowledge, seed.runs, week);
    expect(after.now).toBe(0);
    expect(after.atRisk).toBe(9); // the past does not change
    expect(after.recommendations.some((r) => r.title.startsWith("Approve"))).toBe(false);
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
