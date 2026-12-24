import { describe, expect, it } from "vitest";
import type { KnowledgeItem, Order, Rule } from "@/lib/domain";
import { generateProductionPlan, resolveSetup, validateProductionPlan } from "@/lib/engine";
import { STARTING_KNOWLEDGE, sampleOrders } from "@/lib/synthetic/history";

const date = "2026-01-20";
const setupWith = (...rules: Rule[]) => resolveSetup(STARTING_KNOWLEDGE, rules.map((rule) => ({ rule })), date);
const order = (id: string, due: number, lines: Order["lines"]): Order => ({ id, customer: id, customerType: "restaurant", due, lines });
const broken: Rule = { type: "availability", resource: "oven_2", unavailableFrom: 0, unavailableTo: 1440 };

describe("planning engine", () => {
  it("builds valid plans for 100 different days, with and without disruptions", () => {
    for (let day = 1; day <= 100; day++) {
      const orders = sampleOrders(day);
      for (const setup of [setupWith(), setupWith(broken), setupWith({ type: "availability", resource: "maria", unavailableFrom: 0, unavailableTo: 1440 })]) {
        const plan = generateProductionPlan({ date, orders, setup });
        expect(validateProductionPlan(plan, orders, setup)).toEqual([]);
      }
    }
  });
  it("gives the same plan for the same input", () => {
    const run = () => generateProductionPlan({ date, orders: sampleOrders(3), setup: setupWith() });
    expect(run()).toEqual(run());
  });
  it("does not use an unavailable oven", () => {
    const plan = generateProductionPlan({ date, orders: sampleOrders(1), setup: setupWith(broken) });
    expect(plan.tasks.some((t) => t.station === "oven_2")).toBe(false);
  });
  it("reports impossible orders instead of hiding them", () => {
    const early = generateProductionPlan({ date, orders: [order("early", 240, [{ product: "croissants", quantity: 40 }])], setup: setupWith() });
    expect(early.problems[0]).toMatchObject({ kind: "late", orderIds: ["early"] });
    const orders = [order("none", 600, [{ product: "bagels", quantity: 40 }])];
    const setup = setupWith({ type: "availability", resource: "bakery", unavailableFrom: 0, unavailableTo: 1440 });
    const none = generateProductionPlan({ date, orders, setup });
    expect(none.problems[0].kind).toBe("unscheduled");
    expect(validateProductionPlan(none, orders, setup)).toEqual([]);
  });
  it("applies weekday knowledge only on that weekday", () => {
    const friday: KnowledgeItem = { id: "f", rule: { type: "duration", target: "bagels", step: "bake", minutes: 30 }, weekday: 5, status: "approved", source: "baker_statement", evidence: [] };
    expect(resolveSetup([friday], [], "2026-01-23").duration("bagels", "bake")).toBe(30);
    expect(resolveSetup([friday], [], "2026-01-22").duration("bagels", "bake")).toBe(20);
  });
  it("keeps started work when replanning during the day", () => {
    for (let day = 1; day <= 30; day++) for (const now of [240, 330, 400]) {
      const orders = sampleOrders(day);
      const previous = generateProductionPlan({ date, orders, setup: setupWith() });
      const setup = setupWith({ ...broken, unavailableFrom: now } as Rule);
      const plan = generateProductionPlan({ date, orders, setup, previous, now });
      for (const t of previous.tasks.filter((t) => t.end <= now)) expect(plan.tasks).toContainEqual(t);
      expect(plan.tasks.some((t) => t.station === "oven_2" && t.end > now)).toBe(false);
      expect(validateProductionPlan(plan, orders, setup, now)).toEqual([]);
    }
  });
  it("has a validator that catches tampering", () => {
    const orders = sampleOrders(1);
    const setup = setupWith();
    const plan = generateProductionPlan({ date, orders, setup });
    const bake = plan.tasks.find((t) => t.step === "bake")!;
    const changed = { ...plan, tasks: plan.tasks.map((t) => (t === bake ? { ...t, start: t.start - 60, end: t.end - 60 } : t)) };
    expect(validateProductionPlan(changed, orders, setup).length).toBeGreaterThan(0);
    expect(validateProductionPlan({ ...plan, batches: plan.batches.slice(1) }, orders, setup).length).toBeGreaterThan(0);
  });
});
