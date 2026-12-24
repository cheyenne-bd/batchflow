import { expect, it } from "vitest";
import { blocks, lanes } from "@/components/gantt";
import { createSeedState } from "@/lib/state";

it("shows every task once and never overlaps two on one line", () => {
  const { plan } = createSeedState("2026-01-20");
  const all = plan!.tasks;
  const groups = [...["carlos", "maria", "luis"].map((b) => all.filter((t) => t.baker === b)), all.filter((t) => t.step === "proof"), ...["oven_1", "oven_2"].map((o) => all.filter((t) => t.station === o))];
  const shown = groups.flatMap((g) => blocks(g).flatMap((b) => b.tasks.map((t) => t.id)));
  expect(shown.sort()).toEqual(all.map((t) => t.id).sort());
  for (const g of groups) for (const lane of lanes(blocks(g))) lane.slice(1).forEach((b, i) => expect(b.start).toBeGreaterThanOrEqual(lane[i].end));
});
