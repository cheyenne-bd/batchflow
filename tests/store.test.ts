import { beforeEach, expect, it, vi } from "vitest";
import { replan } from "@/lib/state";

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
