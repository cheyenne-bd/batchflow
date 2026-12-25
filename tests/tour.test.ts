import { expect, it } from "vitest";
import { applyExtraction, createSeedState, currentSetup, decide, replan, startDay, undoLast, type Extraction, type State } from "@/lib/state";
import { advance, batchesOf, example, isModified, lesson, parseTour, plannedMinutes, type Tour } from "@/lib/tour";

const empty: Extraction = { reply: "", orders: [], dayRules: [], back: [], lastingRules: [], reports: [], notes: [] };
const beach: Extraction = { ...empty, orders: [{ action: "add", orderId: null, customer: "Beach restaurant", customerType: "restaurant", date: null, due: 420, lines: [{ product: "sourdough", quantity: 40 }, { product: "croissants", quantity: 40 }] }] };
const broken: Extraction = { ...empty, dayRules: [{ rule: { type: "availability", resource: "oven_2", unavailableFrom: 0, unavailableTo: 1440 }, date: null }] };
const say = (s: State, x: Extraction) => applyExtraction(s, x, "", new Date("2026-12-24T20:00:00-05:00")).state;
const seed = () => createSeedState("2026-12-25");
const start = (s: State) => advance({ phase: "order" }, s, "production");
const go = (t: Tour, phase: Tour["phase"]): Tour => ({ ...t, phase });

it("moves on only when the bakery's data shows that the action worked", () => {
  let s = seed(), t = start(s);
  expect(t.phase).toBe("order");
  s = say(s, { ...beach, dayRules: broken.dayRules }); t = advance(t, s, "production");
  expect(t.phase).toBe("orderDone");
  expect(batchesOf(s.plan, t.orderId).length).toBeGreaterThan(1);
  expect(s.plan!.tasks.some((x) => x.station === "oven_2")).toBe(false);

  t = advance(t, s, "insights"); // opening Insights is enough
  const open = lesson(s, "proposed")!;
  expect(t).toMatchObject({ phase: "approve", lessonId: open.id, before: 120 });
  s = decide(s, open.id, true); t = advance(t, s, "insights");
  expect(t).toMatchObject({ phase: "learned", before: 120 });
  expect(plannedMinutes(s.plan, open.rule)).toBe(currentSetup(s).duration("croissants", "proof"));
  expect(advance(t, undoLast(s, s.undo!.id), "insights").phase).toBe("approve");
  expect(advance(go(t, "evidence"), s, "insights").phase).toBe("evidence"); // the visitor finishes it
});
it("needs both the order and the oven, and offers only what is missing", () => {
  const s = seed(), t = start(s), both = { ...beach, dayRules: broken.dayRules };
  expect(example(t, s)).toMatch(/croissants.*oven 2 is broken/);
  const oven = say(s, broken), order = say(s, beach);
  expect([advance(t, oven, "production").phase, advance(t, order, "production").phase]).toEqual(["order", "order"]);
  expect(example(t, oven)).not.toMatch(/oven/);
  expect(example(t, order)).toBe("Oven 2 is broken.");
  expect(advance(t, say(order, broken), "production")).toMatchObject({ phase: "orderDone", ovens: 2 });
  const done = say(s, both), t2 = advance(t, done, "production");
  expect(advance(t2, undoLast(done, done.undo!.id, new Date("2026-12-24T20:00:00-05:00")), "production").phase).toBe("order"); // undone
});
it("does not take the sample orders for a new one after a reset", () => {
  const changed = say(startDay(say(seed(), beach), "2026-12-26"), { ...beach, dayRules: broken.dayRules }), fresh = createSeedState("2026-12-26");
  const t = start(changed); // the old page saw the old orders
  expect(advance(t, fresh, "production")).toMatchObject({ phase: "order", known: fresh.orders.map((o) => o.id), ovens: 2 });
});
it("stays at the suggestion when it is rejected or was approved before", () => {
  const s = seed(), id = lesson(s, "proposed")!.id;
  const t = advance({ ...start(s), phase: "approve" }, s, "insights");
  expect(advance(t, decide(s, id, false), "insights").phase).toBe("approve");
  const before = decide(s, id, true);
  expect(advance({ phase: "approve", day: s.productionDate }, before, "insights").phase).toBe("approve");
});
it("starts the first step again on a new production day, and keeps later ones", () => {
  const s = say(seed(), beach), next = startDay(s, "2026-12-26");
  const t: Tour = { ...start(seed()), phase: "orderDone", orderId: "x" };
  expect(advance(t, next, "production").phase).toBe("order");
  expect(advance({ ...t, phase: "evidence" }, next, "insights").phase).toBe("evidence");
});
it("knows when the sample data has changed, and ignores a damaged saved tour", () => {
  const s = seed();
  expect(isModified(s)).toBe(false);
  for (const x of [replan(s), say(s, beach), say(s, broken), decide(s, lesson(s, "proposed")!.id, false)]) expect(isModified(x)).toBe(true);
  expect([parseTour(null), parseTour("{"), parseTour('{"phase":"oven"}')]).toEqual([null, null, null]);
  expect(parseTour('{"phase":"approve"}')).toEqual({ phase: "approve" });
});
