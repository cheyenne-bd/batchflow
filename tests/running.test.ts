import { describe, expect, it } from "vitest";
import { BAKERS, OVENS, addDays, type Resource, type Rule } from "@/lib/domain";
import { resolveSetup, validateProductionPlan } from "@/lib/engine";
import { applyExtraction, createSeedState, currentSetup, decide, ovenStatus, recentDays, replanRunning, runningSetup, startDay, undoLast, upgrade, workingAt, type Extraction, type State } from "@/lib/state";
import { summarize } from "@/lib/summary";

const empty: Extraction = { reply: "", orders: [], dayRules: [], back: [], lastingRules: [], reports: [], notes: [] };
const TODAY = "2026-01-20", TOMORROW = "2026-01-21";
const at = (time: string, date = TODAY) => new Date(`${date}T${time}:00-05:00`);
const seed = () => createSeedState(TOMORROW);
const out = (resource: Resource, date: string | null = null, unavailableFrom = 0, unavailableTo = 1440): Extraction => ({ ...empty, dayRules: [{ rule: { type: "availability", resource, unavailableFrom, unavailableTo }, date }] });
const back = (resource: Resource, date: string | null = null): Extraction => ({ ...empty, back: [{ resource, date }] });
const order = (date: string | null): Extraction => ({ ...empty, orders: [{ action: "add", orderId: null, customer: "Yoga place", customerType: "private", date, due: 540, lines: [{ product: "bagels", quantity: 10 }] }] });
const uses = (s: State, station: string, from = 0) => ({ today: s.running!.plan.tasks.some((t) => t.station === station && t.end > from), next: s.plan!.tasks.some((t) => t.station === station) });

describe("a fault while work is under way", () => {
  it("changes today from now on and keeps what is done", () => {
    const s = seed(), now = at("06:30");
    const o = applyExtraction(s, out("oven_2"), "Oven 2 is broken", now);
    expect(uses(o.state, "oven_2", 390)).toEqual({ today: false, next: false });
    for (const t of s.running!.plan.tasks.filter((t) => t.end <= 390)) expect(o.state.running!.plan.tasks).toContainEqual(t);
    expect(o.updates.map((u) => u.day)).toEqual(["running", "next"]);
    expect(o.updates[0].title).toBe("Today's plan is updated from 06:30.");
    expect(o.saved).toEqual(["Today: Oven 2 is unavailable from 06:30", "Oven 2 stays out of the plans until you say that it works"]);
  });
  it("always gives a valid plan, whatever breaks and whenever", () => {
    let checks = 0;
    for (let d = 0; d < 20; d++) {
      const s = createSeedState(addDays("2026-03-01", d));
      for (const now of [151, 243, 317, 391, 452, 505]) for (const r of [...OVENS, ...BAKERS, "mixer", "proofing_area"] as Resource[]) {
        const event = { id: "e", text: "", rule: { type: "availability", resource: r, unavailableFrom: now, unavailableTo: 1440 } as Rule };
        const broken = replanRunning({ ...s.running!, events: [event] }, now); // throws when invalid
        checks += broken.checks.length;
        const fixed = replanRunning({ ...broken, events: [{ ...event, rule: { ...event.rule, unavailableTo: now + 40 } as Rule }] }, now + 40);
        expect(validateProductionPlan(fixed.plan, fixed.orders, runningSetup(fixed), now + 40)).toEqual([]);
        expect(new Set(fixed.plan.tasks.map((t) => t.id)).size).toBe(fixed.plan.tasks.length);
      }
    }
    expect(checks).toBeGreaterThan(0);
  });
  it("asks the baker to check dough that was in the oven", () => {
    const s = seed(), bake = s.running!.plan.tasks.find((t) => t.step === "bake")!;
    const mid = `${String(Math.floor((bake.start + 10) / 60)).padStart(2, "0")}:${String((bake.start + 10) % 60).padStart(2, "0")}`;
    const o = applyExtraction(s, out(bake.station), "", at(mid));
    expect(o.updates[0].text).toMatch(/Please check the dough: \d+ .+: stopped during baking/);
  });
  it("lasts until the equipment is fixed, also over the next days", () => {
    const broken = applyExtraction(seed(), out("oven_2"), "", at("05:00")).state;
    const next = startDay(broken, "2026-01-22");
    expect(next.running!.date).toBe(TOMORROW);
    expect(uses(next, "oven_2")).toEqual({ today: false, next: false });
    expect(uses(startDay(broken, "2026-01-28"), "oven_2")).toEqual({ today: false, next: false }); // after a break
    const fixed = applyExtraction(next, back("oven_2"), "", at("05:00", TOMORROW));
    expect(fixed.saved).toEqual(["Oven 2 is available again"]);
    expect(fixed.state.events).toEqual([]);
    expect(ovenStatus(runningSetup(fixed.state.running!), 300).available).toBe(2);
    expect(fixed.updates).toHaveLength(2);
  });
  it("counts an absent baker, or a repair with a known time, for today only", () => {
    const maria = applyExtraction(seed(), out("maria"), "", at("05:00"));
    expect(maria.updates.map((u) => u.day)).toEqual(["running"]);
    expect(maria.state.events).toEqual([]);
    const short = applyExtraction(seed(), out("oven_2", null, 300, 420), "", at("05:00"));
    expect(short.updates.map((u) => u.day)).toEqual(["running"]);
    expect(applyExtraction(seed(), out("maria", TOMORROW), "", at("05:00")).updates.map((u) => u.day)).toEqual(["next"]);
    expect(applyExtraction(seed(), out("maria", TODAY, 0, 240), "", at("05:00")).saved[0]).toMatch(/already over/);
  });
  it("does not mistake an earlier day for today, but a broken oven is still broken", () => {
    const yesterday = addDays(TODAY, -1);
    const late = applyExtraction(seed(), out("luis", yesterday, 0, 720), "", at("06:30"));
    expect([late.updates, late.saved]).toEqual([[], ["Nothing to change: that day is over"]]);
    expect(applyExtraction(seed(), out("oven_2", yesterday), "", at("06:30")).updates.map((u) => u.day)).toEqual(["running", "next"]);
  });
  it("affects only the next day when nobody is working", () => {
    for (const time of ["20:00", "01:00"]) {
      const s = time === "01:00" ? createSeedState(TODAY) : seed();
      const o = applyExtraction(s, out("oven_2"), "", at(time));
      expect(o.updates.map((u) => u.day)).toEqual(["next"]);
      expect(o.state.running).toEqual(s.running);
    }
    expect(applyExtraction(seed(), out("oven_2", TODAY), "", at("20:00")).updates.map((u) => u.day)).toEqual(["next"]); // still broken tomorrow
    const late = applyExtraction(seed(), out("maria", TODAY), "", at("20:00"));
    expect([late.updates, late.saved]).toEqual([[], ["Nothing to change: today's work is finished"]]);
  });
});

describe("orders", () => {
  it("go into the next day at once and leave today alone", () => {
    const s = seed(), o = applyExtraction(s, order(null), "", at("06:00"));
    expect(o.state.running).toEqual(s.running);
    expect(o.state.plan!.batches.some((b) => b.allocations.some((a) => a.orderId === o.state.orders.at(-1)!.id))).toBe(true);
    expect(o.updates).toEqual([{ day: "next", title: "Tomorrow's plan is updated.", text: "Every order is on time." }]);
  });
  it("are not accepted for a day that has started or is too far away", () => {
    const s = seed();
    for (const [date, why] of [[TODAY, /fixed once work starts/], ["2026-01-23", /one day ahead/]] as const) {
      const o = applyExtraction(s, order(date), "", at("06:00"));
      expect(o.state).toBe(s);
      expect(o.saved[0]).toMatch(why);
    }
  });
});

it("uses an approved lesson from the next day on, not in the middle of today", () => {
  const s = seed(), k = s.knowledge.find((x) => x.status === "proposed")!, minutes = (k.rule as { minutes: number }).minutes;
  const proof = (tasks: NonNullable<State["plan"]>["tasks"]) => [...new Set(tasks.filter((t) => t.product === "croissants" && t.step === "proof").map((t) => t.end - t.start))];
  const yes = decide(s, k.id, true, at("06:00"));
  expect(proof(yes.plan!.tasks)).toEqual([minutes]);
  expect(yes.running).toEqual(s.running);
  const broken = applyExtraction(yes, out("oven_2"), "", at("03:00")).state;
  expect(proof(broken.running!.plan.tasks).every((m) => m === 120)).toBe(true);
});
it("keeps a time reported during work for learning, and does not move today", () => {
  const s = seed();
  const o = applyExtraction(s, { ...empty, dayRules: [{ rule: { type: "duration", target: "croissants", step: "proof", minutes: 150 }, date: null }] }, "", at("06:00"));
  expect(o.updates).toEqual([]);
  expect(o.state.running).toEqual(s.running);
  expect(o.state.runs.at(-1)).toMatchObject({ date: TODAY, planned: 120, minutes: 150 });
});

describe("undo", () => {
  it("takes back the last message only", () => {
    const s = seed(), one = applyExtraction(s, order(null), "", at("06:00")).state, two = applyExtraction(one, out("oven_2"), "", at("06:01")).state;
    expect(undoLast(two, one.undo!.id)).toBe(two);
    const undone = undoLast(two, two.undo!.id, at("06:01"));
    expect([undone.plan, undone.orders, undone.events, undone.running]).toEqual([one.plan, one.orders, one.events, one.running]);
    expect(undone.undo).toBeUndefined();
  });
  it("plans the rest of today again when time has passed", () => {
    const s = seed(), broken = applyExtraction(s, out("oven_2"), "", at("04:00")).state;
    const undone = undoLast(broken, broken.undo!.id, at("06:00"));
    expect(undone.running!.events).toEqual([]);
    expect(ovenStatus(runningSetup(undone.running!)).available).toBe(2);
    for (const t of broken.running!.plan.tasks.filter((t) => t.end <= 360)) expect(undone.running!.plan.tasks).toContainEqual(t);
    expect(validateProductionPlan(undone.running!.plan, undone.running!.orders, runningSetup(undone.running!), 360)).toEqual([]);
  });
  it("takes back an approval, and offers nothing when nothing changed", () => {
    const s = seed(), k = s.knowledge.find((x) => x.status === "proposed")!, yes = decide(s, k.id, true, at("06:00"));
    const undone = undoLast(yes, yes.undo!.id, at("06:05"));
    expect([undone.plan, undone.knowledge]).toEqual([s.plan, s.knowledge]);
    expect(applyExtraction(s, empty).state).toBe(s);
  });
});

it("moves a day from planned to running to history", () => {
  const s = applyExtraction(seed(), out("oven_2"), "", at("06:00")).state;
  expect(workingAt(s, at("06:00"))).toBe(360);
  expect([workingAt(s, at("02:00")), workingAt(s, at("20:00")), workingAt(s, at("06:00", TOMORROW))]).toEqual([null, null, null]);
  const next = startDay(s, "2026-01-22");
  expect(next.running).toMatchObject({ date: TOMORROW, plan: s.plan, orders: s.orders });
  expect(recentDays(next).at(-1)).toMatchObject({ date: TODAY, plan: s.running!.plan });
  expect(next.runs.filter((r) => r.date === TODAY).length).toBeGreaterThan(5);
  expect(summarize(next.knowledge, next.runs, recentDays(next)).orders).toBeGreaterThan(10);
});
it("reads copies that were saved before plans updated themselves", () => {
  const s = seed();
  const { running, ...old } = s;
  const extra = { ...old.orders[0], id: "o999", customer: "Never planned" };
  const later = upgrade({ ...old, orders: [...old.orders, extra], days: [{ date: TODAY, plan: running!.plan, orders: running!.orders, events: [] }], changes: ["New order: Never planned"], earlierPlans: [] });
  expect(later.running!.date).toBe(TODAY);
  expect(later.days).toEqual([]);
  expect(later.plan!.batches.some((b) => b.allocations.some((a) => a.orderId === "o999"))).toBe(true);
  expect(upgrade(old as State).running!.date).toBe(TODAY);
  expect(upgrade(s)).toBe(s);
  expect(resolveSetup(later.knowledge, later.events, TOMORROW).capacity).toEqual(currentSetup(s).capacity);
});
