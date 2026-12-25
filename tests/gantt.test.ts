import { expect, it } from "vitest";
import { blocks, lanes, place } from "@/components/gantt";
import { resolveSetup } from "@/lib/engine";
import { createSeedState, currentSetup, movedTasks, ovenStatus } from "@/lib/state";

it("shows every task once and never overlaps two on one line", () => {
  const { plan } = createSeedState("2026-01-20");
  const all = plan!.tasks;
  const groups = [...["carlos", "maria", "luis"].map((b) => all.filter((t) => t.baker === b)), all.filter((t) => t.step === "proof"), ...["oven_1", "oven_2"].map((o) => all.filter((t) => t.station === o))];
  const shown = groups.flatMap((g) => blocks(g).flatMap((b) => b.tasks.map((t) => t.id)));
  expect(shown.sort()).toEqual(all.map((t) => t.id).sort());
  for (const g of groups) for (const lane of lanes(blocks(g))) lane.slice(1).forEach((b, i) => expect(b.start).toBeGreaterThanOrEqual(lane[i].end));
});

it("gives every name its own straight line and free space", () => {
  const items = blocks(createSeedState("2026-01-20").plan!.tasks.filter((t) => t.station === "oven_1")).map((b) => place(b, "Croissants 40", 540));
  expect(items.some((x) => x.side !== "inside")).toBe(true);
  for (const x of items) expect(x.side === "before" || x.end <= 540).toBe(true);
  for (const lane of lanes(items)) lane.slice(1).forEach((x, i) => expect(x.start).toBeGreaterThanOrEqual(lane[i].end));
});

it("counts available ovens for the rest of a day", () => {
  const s = createSeedState("2026-01-20");
  const out = (unavailableFrom: number, unavailableTo: number, from?: number) => ovenStatus(resolveSetup(s.knowledge, [{ rule: { type: "availability", resource: "oven_2", unavailableFrom, unavailableTo } }], s.productionDate), from);
  expect(ovenStatus(currentSetup(s))).toEqual({ available: 2, total: 2, out: [] });
  expect(out(0, 1440)).toEqual({ available: 1, total: 2, out: ["Oven 2 out"] });
  expect(out(300, 360).out).toEqual(["Oven 2 out from 05:00 until 06:00"]);
  expect(out(300, 1440, 330).out).toEqual(["Oven 2 out"]);
  expect(out(300, 360, 400).out).toEqual([]);
});
it("marks only what moved", () => {
  const { plan } = createSeedState("2026-01-20");
  expect(movedTasks(plan, plan!)).toEqual([]);
  const [first, ...rest] = plan!.tasks;
  expect(movedTasks(plan, { ...plan!, tasks: [{ ...first, start: first.start - 5 }, ...rest] })).toEqual([first.id]);
});
