import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import type { Run } from "@/lib/domain";
import { addProposal, proposeFromRuns, updateBakeryKnowledge } from "@/lib/learning";
import { runReplay } from "@/lib/synthetic/replay";

const runs = (extras: (number | null)[]): Run[] => extras.map((x, i) => ({
  date: `2026-01-${String(i + 1).padStart(2, "0")}`, target: "croissants", step: "proof", planned: 120, minutes: 120 + (x ?? 0), reported: x !== null,
}));
const current = () => 120;

describe("learning", () => {
  it("ignores one or two bad days", () => {
    expect(proposeFromRuns(runs([null, 60, null, null, 30]), current, [])).toEqual([]);
  });
  it("ignores reports that disagree", () => {
    expect(proposeFromRuns(runs([20, -20, 25, 30]), current, [])).toEqual([]);
  });
  it("suggests the median after repeated reports", () => {
    expect(proposeFromRuns(runs([25, null, 30, null, 20]), current, [])[0].rule).toMatchObject({ minutes: 145 });
  });
  it("does not bring back a rejected idea without new evidence", () => {
    const r = runs([25, null, 30, null, 20]);
    const [p] = proposeFromRuns(r, current, []);
    const rejected = updateBakeryKnowledge(addProposal([], { ...p, id: "p" }), "p", false, r);
    expect(rejected[0].status).toBe("rejected");
    expect(proposeFromRuns(r, current, rejected)).toEqual([]);
  });
});

describe("replay", () => {
  it("finds both hidden facts, nothing else, and plans more accurately on unseen days", async () => {
    const r = await runReplay();
    expect(r.learned.sort()).toEqual(["Preheating oven 2 takes 35 minutes", "Proofing croissants takes 145 minutes"]);
    expect(r.after.durationError).toBeLessThan(r.before.durationError);
    expect(r.after.finishError).toBeLessThan(r.before.finishError);
  });
  it("keeps the hidden truth out of the product code", () => {
    for (const f of ["engine", "learning", "domain"]) expect(readFileSync(`lib/${f}.ts`, "utf8")).not.toContain("synthetic/truth");
  });
});
