import { ruleKey, type KnowledgeItem, type Run, type Step, type Target } from "./domain";

const WINDOW = 10;
const MIN_REPORTS = 3;
const MIN_CHANGE = 5;

export function median(values: number[]): number {
  const v = [...values].sort((a, b) => a - b);
  const mid = Math.floor(v.length / 2);
  return v.length % 2 ? v[mid] : (v[mid - 1] + v[mid]) / 2;
}

/**
 * Suggests a new duration after at least three reports in the last ten runs, when
 * all of them point the same way. The estimate is the median of the reports.
 * Silence is not evidence: bakers do not mention every delay, so unreported runs
 * neither support nor block a suggestion. They are listed for the baker to weigh.
 */
export function proposeFromRuns(runs: Run[], current: (target: Target, step: Step) => number, knowledge: KnowledgeItem[]): KnowledgeItem[] {
  const groups = new Map<string, Run[]>();
  for (const r of runs) {
    const k = `${r.target}:${r.step}`;
    groups.set(k, [...(groups.get(k) ?? []), r]);
  }
  const out: KnowledgeItem[] = [];
  for (const group of groups.values()) {
    const { target, step } = group[0];
    const same = knowledge.filter((k) => k.rule.type === "duration" && k.rule.target === target && k.rule.step === step);
    // After a decision, only newer runs count.
    const decided = Math.max(0, ...same.map((k) => k.runsAtDecision ?? 0));
    const last = [...group].sort((a, b) => a.date.localeCompare(b.date)).slice(decided).slice(-WINDOW);
    const reports = last.filter((r) => r.reported);
    if (reports.length < MIN_REPORTS) continue;
    const now = current(target, step);
    if (!reports.every((r) => r.minutes > now) && !reports.every((r) => r.minutes < now)) continue;
    const minutes = Math.round(median(reports.map((r) => r.minutes)) / 5) * 5;
    if (Math.abs(minutes - now) < MIN_CHANGE) continue;
    const item: KnowledgeItem = {
      id: "", rule: { type: "duration", target, step, minutes }, weekday: null, status: "proposed", source: "repeated_reports",
      evidence: [
        `Reported by bakers on ${reports.length} of the last ${last.length} production days`,
        ...reports.map((r) => {
          const reason = r.sources?.at(-1)?.reason;
          return `${r.date}: ${r.minutes} min, planned ${r.planned}${reason ? `. Reason given: ${reason}` : ""}`;
        }),
      ],
      sources: reports.flatMap((r) => r.sources ?? []),
    };
    // An open suggestion is refreshed when there is new evidence, even if the estimate stays the same.
    const unchanged = (k: KnowledgeItem) => k.status === "proposed" && k.rule.type === "duration" && k.rule.minutes === minutes && k.evidence.join() === item.evidence.join();
    if (!same.some(unchanged)) out.push(item);
  }
  return out;
}

/** Adds a proposal, replacing an open one about the same thing. */
export function addProposal(knowledge: KnowledgeItem[], item: KnowledgeItem): KnowledgeItem[] {
  const key = ruleKey(item.rule, item.weekday);
  return [
    ...knowledge.map((k) => (k.status === "proposed" && ruleKey(k.rule, k.weekday) === key ? { ...k, status: "replaced" as const } : k)),
    item,
  ];
}

/** The baker's decision is the only way knowledge changes. */
export function updateBakeryKnowledge(knowledge: KnowledgeItem[], id: string, approve: boolean, runs: Run[]): KnowledgeItem[] {
  const item = knowledge.find((k) => k.id === id && k.status === "proposed");
  if (!item) return knowledge;
  const key = ruleKey(item.rule, item.weekday);
  const count = item.rule.type === "duration"
    ? runs.filter((r) => item.rule.type === "duration" && r.target === item.rule.target && r.step === item.rule.step).length
    : undefined;
  return knowledge.map((k) => {
    if (k.id === id) return { ...k, status: approve ? "approved" : "rejected", runsAtDecision: count };
    if (approve && k.status === "approved" && ruleKey(k.rule, k.weekday) === key) return { ...k, status: "replaced" };
    return k;
  });
}
