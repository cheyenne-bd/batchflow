import { BAKERS, DAY_END, DAY_START, DEFAULT_CAPACITY, STATIONS, describeRule, label, type DayEvent, type KnowledgeItem, type Order, type Plan, type Run, type Station, type Step, type Target, type Task } from "./domain";
import { generateProductionPlan, resolveSetup, type Setup } from "./engine";
import { playForward } from "./forecast";

export interface PlannedDay { date: string; orders: Order[]; plan: Plan; events: DayEvent[];
  /** What was approved that day. Sample days used the starting profile. */
  knowledge?: KnowledgeItem[];
}
/** Two figures to compare, drawn as bars. */
export interface Comparison { title: string; unit: string; rows: [name: string, value: number][] }
export interface Recommendation {
  title: string; why: string; compare: Comparison | null;
  /** The suggestion that can be approved right here. */
  knowledgeId?: string;
  /** Advice about buying equipment. */
  equipment?: boolean;
}
export interface Summary {
  from: string; to: string; days: number; orders: number;
  atRisk: number;
  perDay: { date: string; orders: number; late: number }[];
  /** The reported step without which the fewest orders would have been at risk. */
  cause: { target: Target; step: Step; without: number } | null;
  customers: { name: string; days: number; worst: number }[];
  full: { name: string; minutes: number }[];
  overruns: { target: Target; step: Step; days: number; extra: number; planned: number }[];
  /** Orders at risk if the same week were planned with what is approved now. */
  now: number;
  /** What the approved lessons change, compared with the starting knowledge. The gap is between planned and reported minutes. */
  learning: { from: Record<string, number>; atRisk: Comparison; gap: Comparison | null };
  recommendations: Recommendation[];
}

const targetOf = (t: Task) => (t.product ?? t.station) as Target;
const sameStep = (r: { target: Target; step: Step }, x: { target: Target; step: Step }) => r.target === x.target && r.step === x.step;
const EQUIPMENT: [Station, string][] = [["mixer", "mixer"], ["worktable", "worktable"], ["proofing_area", "place in the proofing area"], ["oven_1", "deck in oven 1"], ["oven_2", "deck in oven 2"]];

/** Orders that miss their time when the reported durations are played through the plan. Other steps are assumed to go to plan. */
function late(day: PlannedDay, plan: Plan, setup: Setup, reports: Run[]): { customer: string; minutes: number }[] {
  const real = playForward(plan, setup, (t) => reports.find((r) => r.date === day.date && sameStep(r, { target: targetOf(t), step: t.step }))?.minutes ?? t.end - t.start);
  return day.orders.flatMap((o) => {
    const ends = plan.batches.filter((b) => b.allocations.some((a) => a.orderId === o.id)).map((b) => {
      const bake = plan.tasks.find((t) => t.batchId === b.id && t.step === "bake");
      return bake ? real.get(bake.id)!.end : DAY_END;
    });
    const minutes = Math.max(...ends) - o.due;
    return minutes > 0 ? [{ customer: o.customer, minutes }] : [];
  });
}

/** Answers a manager's questions from plans and reports. Nothing here is measured beyond what bakers reported. */
export function summarize(knowledge: KnowledgeItem[], runs: Run[], week: PlannedDay[]): Summary {
  const from = week[0].date, to = week[week.length - 1].date;
  const reports = runs.filter((r) => r.reported && r.date >= from && r.date <= to);
  const orders = week.reduce((n, d) => n + d.orders.length, 0);

  // What happened: the plans that were really used, with the reported durations and the rules of that day.
  const starting = knowledge.filter((k) => k.source === "starting_profile").map((k) => ({ ...k, status: "approved" as const }));
  const asPlanned = (used: Run[]) => week.map((d) => late(d, d.plan, resolveSetup(d.knowledge ?? starting, d.events, d.date), used));
  const happened = asPlanned(reports);
  const count = (days: { length: number }[]) => days.reduce((n, d) => n + d.length, 0);
  const atRisk = count(happened);
  const customers = new Map<string, { name: string; days: number; worst: number }>();
  for (const l of happened.flat()) {
    const c = customers.get(l.customer) ?? { name: l.customer, days: 0, worst: 0 };
    customers.set(l.customer, { ...c, days: c.days + 1, worst: Math.max(c.worst, l.minutes) });
  }

  const overruns: Summary["overruns"] = [];
  for (const r of reports) {
    if (overruns.some((o) => sameStep(o, r))) continue;
    const same = reports.filter((x) => sameStep(x, r));
    const extra = Math.round(same.reduce((n, x) => n + x.minutes - x.planned, 0) / same.length);
    const planned = Math.round(same.reduce((n, x) => n + x.planned, 0) / same.length);
    if (extra > 0) overruns.push({ target: r.target, step: r.step, days: same.length, extra, planned });
  }
  overruns.sort((a, b) => b.days * b.extra - a.days * a.extra);
  const causes = overruns.map((o) => ({ target: o.target, step: o.step, without: count(asPlanned(reports.filter((r) => !sameStep(r, o)))) })).sort((a, b) => a.without - b.without);
  const cause = causes[0] && causes[0].without < atRisk ? causes[0] : null;

  // Time with no spare capacity, from the plans.
  const fullMinutes = (busy: (t: Task) => boolean, units: number) => {
    let n = 0;
    for (const d of week) {
      const tasks = d.plan.tasks.filter((t) => t.step !== "preheat" && busy(t));
      for (let m = DAY_START; m < DAY_END; m += 5) if (tasks.filter((t) => t.start <= m && t.end > m).length >= units) n += 5;
    }
    return Math.round(n / week.length);
  };
  const full = [
    ...STATIONS.map((s) => ({ name: label(s), minutes: fullMinutes((t) => t.station === s, DEFAULT_CAPACITY[s]) })),
    { name: "All bakers", minutes: fullMinutes((t) => t.baker !== null, BAKERS.length) },
  ].sort((a, b) => b.minutes - a.minutes).slice(0, 3).filter((f) => f.minutes > 0);

  // What would have helped: plan the same week again with one change at a time.
  const replanned = (items: KnowledgeItem[], extra?: Station) => count(week.map((d) => {
    const base = resolveSetup(items, d.events, d.date);
    const setup = extra ? { ...base, capacity: { ...base.capacity, [extra]: base.capacity[extra] + 1 } } : base;
    return late(d, generateProductionPlan({ date: d.date, orders: d.orders, setup }), setup, reports);
  }));
  const now = replanned(knowledge);
  const compare = (name: string, after: number): Comparison => ({ title: `Orders at risk this week, out of ${orders}`, unit: "", rows: [["Without this change", now], [name, after]] });
  const isLesson = (k: KnowledgeItem) => k.status === "approved" && k.source !== "starting_profile";
  const first = resolveSetup(starting, [], to), current = resolveSetup(knowledge, [], to);
  const gap = (s: Setup) => Math.round(reports.reduce((n, r) => n + Math.abs(r.minutes - s.duration(r.target, r.step)), 0) / reports.length);
  const versus = (title: string, unit: string, before: number, after: number): Comparison => ({ title, unit, rows: [["Starting knowledge", before], ["With what it learned", after]] });
  const learning: Summary["learning"] = {
    from: Object.fromEntries(knowledge.flatMap((k) => (isLesson(k) && k.rule.type === "duration" ? [[k.id, first.duration(k.rule.target, k.rule.step)]] : []))),
    atRisk: versus(`Orders at risk this week, out of ${orders}`, "", knowledge.some(isLesson) ? replanned(starting) : now, now),
    gap: reports.length ? versus("Gap between planned and reported times", " min", gap(first), gap(current)) : null,
  };
  const allowed = (r: { target: Target; step: Step }) => current.duration(r.target, r.step);

  const approvals = knowledge.filter((k) => k.status === "proposed" && k.rule.type === "duration")
    .map((k) => ({ k, after: replanned(knowledge.map((x) => (x.id === k.id ? { ...x, status: "approved" as const } : x))) }))
    .filter((a) => a.after < now).sort((a, b) => a.after - b.after)
    .map(({ k, after }): Recommendation => ({
      title: describeRule(k.rule, k.weekday), knowledgeId: k.id, compare: compare("With this change", after),
      why: `${k.rule.type === "duration" ? `The plan allows ${allowed(k.rule)} minutes. ` : ""}${k.evidence[0]}.`,
    }));

  const units = EQUIPMENT.map(([s, name]) => ({ name, after: now ? replanned(knowledge, s) : 0 }));
  const best = [...units].sort((a, b) => a.after - b.after)[0];
  const worth = now > 0 && best.after <= now / 2;
  const saved = now - best.after;
  const equipment: Recommendation = worth
    ? { equipment: true, title: `Consider one more ${best.name}`, why: "This is where extra capacity would have helped most.", compare: compare("With one more", best.after) }
    : { equipment: true, title: "Hold off on new equipment", compare: now ? compare("With the best addition", best.after) : null,
        why: now ? `One more mixer, worktable, proofing place or oven deck would have saved ${saved === 0 ? "none" : saved === 1 ? "only 1" : `at most ${saved}`} of these orders.`
          : `With what is approved now, none of this week's ${orders} orders would have been at risk.` };

  // Steps the plan already allows for still cost time every day.
  const checks = overruns.filter((o) => o.days >= 3 && o.extra >= 10 && knowledge.some((k) => k.status === "approved" && k.rule.type === "duration" && sameStep(k.rule, o)))
    .map((o): Recommendation => {
      const name = label(o.target).toLowerCase();
      return {
        title: o.step === "preheat" ? `Have ${name} checked` : `Find out why ${name} need longer to ${o.step}`,
        why: `Slower on ${o.days} of ${week.length} days. The plan already allows for this, so fixing it saves time but does not prevent late orders.`,
        compare: { title: o.step === "preheat" ? "Time to heat up" : `Time to ${o.step}`, unit: " min", rows: [["First planned", o.planned], ["Reported, on average", o.planned + o.extra]] },
      };
    });
  const recommendations = [...approvals, ...(worth ? [equipment] : []), ...checks, ...(worth ? [] : [equipment])].slice(0, 3);
  return { from, to, days: week.length, orders, atRisk, perDay: week.map((d, i) => ({ date: d.date, orders: d.orders.length, late: happened[i].length })), cause, customers: [...customers.values()].sort((a, b) => b.days - a.days || b.worst - a.worst), full, overruns: overruns.slice(0, 3), now, learning, recommendations };
}
