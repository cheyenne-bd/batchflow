import { expect, it } from "vitest";
import { applyExtraction, createSeedState, currentSetup, decide, replan, startDay, type Extraction, type State } from "@/lib/state";
import { advance, batchesOf, isModified, lesson, parseTour, plannedMinutes, type Tour } from "@/lib/tour";

const empty: Extraction = { reply: "", orders: [], dayRules: [], lastingRules: [], reports: [], notes: [], forStartedDay: false };
const beach: Extraction = { ...empty, orders: [{ action: "add", orderId: null, customer: "Beach restaurant", customerType: "restaurant", due: 420, lines: [{ product: "sourdough", quantity: 40 }, { product: "croissants", quantity: 40 }] }] };
const broken: Extraction = { ...empty, dayRules: [{ type: "availability", resource: "oven_2", unavailableFrom: 0, unavailableTo: 1440 }] };
const say = (s: State, x: Extraction) => applyExtraction(s, x).state;
const seed = () => createSeedState("2026-12-25");
const start = (s: State) => advance({ phase: "order" }, s, "production");
const go = (t: Tour, phase: Tour["phase"]): Tour => ({ ...t, phase });

it("moves on only when the bakery's data shows that the action worked", () => {
  let s = seed(), t = start(s);
  expect(t.phase).toBe("order");
  s = say(s, beach); t = advance(t, s, "production");
  expect(t.phase).toBe("orderPlan"); // understood, but not planned
  s = replan(s); t = advance(t, s, "production");
  expect(t.phase).toBe("orderDone");
  expect(batchesOf(s.plan, t.orderId).length).toBeGreaterThan(1);

  t = advance(go(t, "oven"), s, "production");
  expect(t.phase).toBe("oven");
  s = say(s, broken); t = advance(t, s, "production");
  expect(t.phase).toBe("ovenPlan");
  s = replan(s); t = advance(t, s, "production");
  expect(t.phase).toBe("ovenDone");
  expect(s.plan!.tasks.some((x) => x.station === "oven_2")).toBe(false);

  t = advance(t, s, "insights"); // opening Insights is enough
  const open = lesson(s, "proposed")!;
  expect(t).toMatchObject({ phase: "approve", lessonId: open.id, before: 120 });
  s = decide(s, open.id, true); t = advance(t, s, "insights");
  expect(t.phase).toBe("learnPlan");
  expect(advance(t, s, "production").phase).toBe("learnPlan");
  s = replan(s); t = advance(t, s, "production");
  expect(t).toMatchObject({ phase: "learnDone", before: 120 });
  expect(plannedMinutes(s.plan, open.rule)).toBe(currentSetup(s).duration("croissants", "proof"));
  expect(advance(t, s, "insights").phase).toBe("decide");
  expect(advance(go(t, "evidence"), s, "insights").phase).toBe("evidence"); // the visitor finishes it
});
it("does not count other updates, and goes back when an action is undone", () => {
  let s = seed(); const t = start(s);
  expect(advance(t, replan(s), "production").phase).toBe("order");
  s = say(s, beach); const waiting = advance(t, s, "production");
  const cancelled = { ...s, orders: s.orders.filter((o) => o.id !== waiting.orderId) };
  expect(advance(waiting, cancelled, "production").phase).toBe("order");
});
it("stays at the suggestion when it is rejected or was approved before", () => {
  const s = seed(), id = lesson(s, "proposed")!.id;
  const t = advance({ ...start(s), phase: "approve" }, s, "insights");
  expect(advance(t, decide(s, id, false), "insights").phase).toBe("approve");
  const before = replan(decide(s, id, true));
  expect(advance({ phase: "approve", day: s.productionDate }, before, "insights").phase).toBe("approve");
});
it("starts the first steps again on a new production day, and keeps later ones", () => {
  const s = replan(say(seed(), beach)), next = startDay(s, "2026-12-26");
  const t: Tour = { ...start(seed()), phase: "orderDone", orderId: "x" };
  expect(advance(t, next, "production").phase).toBe("order");
  expect(advance({ ...t, phase: "decide" }, next, "insights").phase).toBe("decide");
});
it("knows when the sample data has changed, and ignores a damaged saved tour", () => {
  const s = seed();
  expect(isModified(s)).toBe(false);
  for (const x of [replan(s), say(s, beach), say(s, broken), decide(s, lesson(s, "proposed")!.id, false)]) expect(isModified(x)).toBe(true);
  expect([parseTour(null), parseTour("{"), parseTour('{"phase":"old"}')]).toEqual([null, null, null]);
  expect(parseTour('{"phase":"oven"}')).toEqual({ phase: "oven" });
});
