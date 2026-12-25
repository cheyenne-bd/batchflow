import { beforeEach, expect, it, vi } from "vitest";
import { decide, recentDays, replan } from "@/lib/state";
import { summarize } from "@/lib/summary";

let jar = new Map<string, string>();
vi.mock("next/headers", () => ({ cookies: async () => ({
  get: (n: string) => (jar.has(n) ? { value: jar.get(n)! } : undefined),
  set: (n: string, v: string) => { jar.set(n, v); },
}) }));
const { loadState, mutate, resetState } = await import("@/lib/store");
const update = () => mutate((s) => ({ state: replan(s), result: null }));
beforeEach(() => { jar = new Map(); });

it("gives every visitor a private bakery", async () => {
  const start = (await loadState()).planVersion;
  expect(jar.size).toBe(0); // looking stores nothing
  const ana = jar; await update(); await update();
  const ben = new Map<string, string>(); jar = ben; await update();
  expect((await loadState()).planVersion).toBe(start + 1);
  await resetState();
  expect((await loadState()).planVersion).toBe(start);
  jar = ana;
  expect((await loadState()).planVersion).toBe(start + 2); // Ben's reset did not touch Ana
});
it("keeps both changes when two tabs save at once", async () => {
  await update();
  const before = (await loadState()).planVersion;
  await Promise.all([update(), update()]);
  expect((await loadState()).planVersion).toBe(before + 2);
});
it("ignores a cookie that is not one of our IDs", async () => {
  jar.set("batchflow_visitor", "1' or 1=1");
  await update();
  expect(jar.get("batchflow_visitor")).toMatch(/^[0-9a-f-]{36}$/);
});

it("keeps what was learned when a new production day starts, with new orders", async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  try {
    vi.setSystemTime(new Date("2026-03-02T15:00:00-05:00"));
    const before = await loadState();
    const suggestion = before.knowledge.find((k) => k.status === "proposed")!;
    const customer = { ...before.orders[0], id: "x1", customer: "One day only" };
    await mutate((s) => ({ state: replan({ ...decide(s, suggestion.id, true), orders: [...s.orders, customer] }), result: null }));

    vi.setSystemTime(new Date("2026-03-03T15:00:00-05:00"));
    const next = await loadState();
    expect(next.productionDate).toBe("2026-03-04");
    expect(next.orders.some((o) => o.customer === "One day only")).toBe(false);
    expect(next.knowledge.find((k) => k.id === suggestion.id)!.status).toBe("approved");
    const minutes = (suggestion.rule as { minutes: number }).minutes;
    expect(next.plan!.tasks.filter((t) => t.product === "croissants" && t.step === "proof").every((t) => t.end - t.start === minutes)).toBe(true);
    expect(next.running!.date).toBe("2026-03-03"); // now being worked on
    expect(recentDays(next).at(-1)!.date).toBe("2026-03-02");
    expect(next.runs.filter((r) => r.date === "2026-03-02").every((r) => !r.reported)).toBe(true);

    // Ten more days of use, then a gap.
    for (let d = 4; d < 14; d++) { vi.setSystemTime(new Date(`2026-03-${String(d).padStart(2, "0")}T15:00:00-05:00`)); await update(); }
    vi.setSystemTime(new Date("2026-03-25T15:00:00-05:00"));
    const later = await loadState();
    expect(later.knowledge.find((k) => k.id === suggestion.id)!.status).toBe("approved");
    expect(recentDays(later)).toHaveLength(7);
    expect(summarize(later.knowledge, later.runs, recentDays(later)).atRisk).toBe(0);
    expect(JSON.stringify(later).length).toBeLessThan(300_000);
  } finally { vi.useRealTimers(); }
});
