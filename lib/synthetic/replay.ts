import { OVENS, describeRule, type KnowledgeItem, type Rule, type Run, type Target } from "../domain";
import { generateProductionPlan, resolveSetup, validateProductionPlan } from "../engine";
import { playForward } from "../forecast";
import { addProposal, proposeFromRuns, updateBakeryKnowledge } from "../learning";
import { STARTING_KNOWLEDGE, generateHistory, runsFromDay, type HistoryMessage, type MessageLabel } from "./history";
import { trueDuration } from "./truth";

interface Score { durationError: number; finishError: number; lateOrders: number; plannedLate: number }
export interface ReplayResult {
  extraction: "labels" | "llm";
  trainDays: number[];
  testDays: number[];
  totalOrders: number;
  learned: string[];
  before: Score;
  after: Score;
}

export async function runReplay(understand?: (m: HistoryMessage) => Promise<MessageLabel & { lastingRules?: Rule[] }>): Promise<ReplayResult> {
  const history = generateHistory("2026-01-05");
  const train = history.slice(0, 10);
  const test = history.slice(10);

  let knowledge: KnowledgeItem[] = [...STARTING_KNOWLEDGE];
  const runs: Run[] = [];
  const stated: Rule[] = [];
  for (const day of train) {
    const reports: MessageLabel["reports"] = [];
    for (const m of day.messages) {
      const meaning = understand ? await understand(m) : m.label;
      reports.push(...meaning.reports);
      stated.push(...((meaning as { lastingRules?: Rule[] }).lastingRules ?? []));
    }
    runs.push(...runsFromDay(day, reports));
  }
  const base = resolveSetup(knowledge, [], train[0].date);
  const proposals: KnowledgeItem[] = [
    ...stated.map((rule) => ({ id: "", rule, weekday: null, status: "proposed", source: "baker_statement", evidence: [] }) as KnowledgeItem),
    ...proposeFromRuns(runs, base.duration, knowledge),
  ];
  proposals.forEach((p, i) => {
    knowledge = addProposal(knowledge, { ...p, id: `r${i}` });
    knowledge = updateBakeryKnowledge(knowledge, `r${i}`, true, runs);
  });

  const score = (items: KnowledgeItem[]): Score => {
    let errors = 0, tasks = 0, finish = 0, batches = 0, lateOrders = 0, plannedLate = 0;
    for (const day of test) {
      const setup = resolveSetup(items, [], day.date);
      const plan = generateProductionPlan({ date: day.date, orders: day.orders, setup });
      const broken = validateProductionPlan(plan, day.orders, setup);
      if (broken.length) throw new Error(`Invalid replay plan: ${broken.join("; ")}`);
      const real = playForward(plan, setup, (t) => trueDuration((t.product ?? t.station) as Target, t.step, t.end - t.start, plan.date));
      for (const t of plan.tasks) {
        const target = (t.product ?? t.station) as Target;
        const inDoubt = (target === "croissants" && t.step === "proof") || (target === OVENS[1] && t.step === "preheat");
        if (!inDoubt) continue;
        const r = real.get(t.id)!;
        errors += Math.abs(r.end - r.start - (t.end - t.start));
        tasks++;
      }
      const late = new Set<string>();
      for (const b of plan.batches) {
        const bake = plan.tasks.find((t) => t.batchId === b.id && t.step === "bake");
        if (!bake) { b.allocations.forEach((a) => late.add(a.orderId)); continue; }
        const end = real.get(bake.id)!.end;
        finish += Math.abs(end - bake.end);
        batches++;
        for (const a of b.allocations) if (end > day.orders.find((o) => o.id === a.orderId)!.due) late.add(a.orderId);
      }
      lateOrders += late.size;
      plannedLate += new Set(plan.problems.flatMap((p) => p.orderIds)).size;
    }
    const one = (n: number) => Math.round(n * 10) / 10;
    return { durationError: tasks ? one(errors / tasks) : 0, finishError: batches ? one(finish / batches) : 0, lateOrders, plannedLate };
  };

  return {
    extraction: understand ? "llm" : "labels",
    trainDays: train.map((d) => d.day), testDays: test.map((d) => d.day),
    totalOrders: test.reduce((n, d) => n + d.orders.length, 0),
    learned: knowledge.filter((k) => k.status === "approved" && k.source !== "starting_profile").map((k) => describeRule(k.rule, k.weekday)),
    before: score(STARTING_KNOWLEDGE), after: score(knowledge),
  };
}
