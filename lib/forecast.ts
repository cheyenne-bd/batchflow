import type { Plan, Task } from "./domain";
import type { Setup } from "./engine";

/** Plays a plan forward with other durations than planned; delays push later work on the same station or baker. */
export function playForward(plan: Plan, setup: Setup, minutes: (t: Task) => number): Map<string, { start: number; end: number }> {
  const real = new Map<string, { start: number; end: number }>();
  for (const t of [...plan.tasks].sort((a, b) => a.start - b.start || a.end - b.end)) {
    let start = t.start;
    const before = (o: Task) => real.has(o.id);
    for (const o of plan.tasks.filter(before)) {
      const end = real.get(o.id)!.end;
      const follows = o.end <= t.start;
      const sameBatch = o.batchId !== null && o.batchId === t.batchId;
      const sameBaker = o.baker !== null && o.baker === t.baker;
      const preheat = o.step === "preheat" && o.station === t.station;
      const clash = o.station === t.station && o.step === "bake" && t.step === "bake" && setup.incompatible(o.product!, t.product!);
      if (follows && (sameBatch || sameBaker || preheat || clash)) start = Math.max(start, end);
    }
    // Wait for a free slot on the station.
    for (;;) {
      const busy = plan.tasks.filter((o) => before(o) && o.station === t.station && o.step !== "preheat")
        .map((o) => real.get(o.id)!).filter((x) => x.start <= start && x.end > start);
      if (t.step === "preheat" || busy.length < setup.capacity[t.station]) break;
      start = Math.min(...busy.map((x) => x.end));
    }
    real.set(t.id, { start, end: start + minutes(t) });
  }
  return real;
}
