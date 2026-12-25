import {
  BAKERS, DAY_END, DAY_START, DEFAULT_CAPACITY, DEFAULT_PREHEAT, OVENS, PROOF_HOLD, RECIPES, SHIFTS, STATIONS,
  clock, label, weekdayOf,
  type Baker, type Batch, type CustomerType, type KnowledgeItem, type Order, type Oven, type Plan, type Problem,
  type Product, type Resource, type Rule, type Station, type Step, type Target, type Task,
} from "./domain";

type Window = [number, number];

/** Everything the scheduler needs, after knowledge and the day's events are applied. */
export interface Setup {
  duration(target: Target, step: Step): number;
  capacity: Record<Station, number>;
  incompatible(a: Product, b: Product): boolean;
  canMake(baker: Baker, product: Product): boolean;
  blocked: Partial<Record<Resource, Window[]>>;
  rank(type: CustomerType): number;
}

export function resolveSetup(knowledge: KnowledgeItem[], events: { rule: Rule }[], date: string): Setup {
  const today = weekdayOf(date);
  const approved = knowledge.filter((k) => k.status === "approved" && (k.weekday === null || k.weekday === today));
  // General rules first, then weekday rules, then today's events: the most specific wins.
  const rules = [
    ...approved.filter((k) => k.weekday === null),
    ...approved.filter((k) => k.weekday !== null),
    ...events,
  ].map((x) => x.rule);

  const durations = new Map<string, number>();
  const capacity = { ...DEFAULT_CAPACITY };
  const pairs = new Set<string>();
  const skills = new Map<string, boolean>();
  const blocked: Setup["blocked"] = {};
  const ranks = new Map<CustomerType, number>();
  const pair = (a: string, b: string) => [a, b].sort().join("+");

  for (const r of rules) {
    if (r.type === "duration") durations.set(`${r.target}:${r.step}`, r.minutes);
    else if (r.type === "capacity") capacity[r.resource] = r.units;
    else if (r.type === "incompatibility") pairs.add(pair(r.a, r.b));
    else if (r.type === "skill") skills.set(`${r.baker}:${r.product}`, r.allowed);
    else if (r.type === "priority") ranks.set(r.customerType, r.rank);
    else (blocked[r.resource] ??= []).push([r.unavailableFrom, r.unavailableTo]);
  }
  return {
    capacity, blocked,
    duration(target, step) {
      const known = durations.get(`${target}:${step}`);
      if (known !== undefined) return known;
      if (step === "preheat") return DEFAULT_PREHEAT;
      const found = RECIPES[target as Product].steps.find(([s]) => s === step);
      if (!found) throw new Error(`${target} has no ${step} step`);
      return found[1];
    },
    incompatible: (a, b) => pairs.has(pair(a, b)),
    canMake: (b, p) => skills.get(`${b}:${p}`) ?? true,
    rank: (t) => ranks.get(t) ?? 5,
  };
}

const overlaps = (s: number, e: number, a: number, b: number) => s < b && a < e;
const roundUp = (n: number) => Math.ceil(n / 5) * 5;

function isOpen(setup: Setup, resource: Resource, s: number, e: number): boolean {
  if (s < DAY_START || e > DAY_END) return false;
  const windows = [...(setup.blocked[resource] ?? []), ...(setup.blocked.bakery ?? [])];
  if (windows.some(([a, b]) => overlaps(s, e, a, b))) return false;
  const shift = SHIFTS[resource as Baker];
  return !shift || (s >= shift[0] && e <= shift[1]);
}

/** Highest number of tasks running at once within [s, e). */
function peak(tasks: Task[], s: number, e: number): number {
  const hits = tasks.filter((t) => overlaps(s, e, t.start, t.end));
  const points = [s, ...hits.map((t) => t.start).filter((x) => x > s)];
  return Math.max(0, ...points.map((p) => hits.filter((t) => t.start <= p && t.end > p).length));
}

function hasRoom(setup: Setup, tasks: Task[], station: Station, product: Product, s: number, e: number): boolean {
  if (!isOpen(setup, station, s, e)) return false;
  const here = tasks.filter((t) => t.station === station);
  if (peak(here, s, e) >= setup.capacity[station]) return false;
  return !here.some((t) => t.step === "bake" && t.product && setup.incompatible(product, t.product) && overlaps(s, e, t.start, t.end));
}

function stationFor(step: Step): Station {
  return step === "mix" ? "mixer" : step === "shape" ? "worktable" : "proofing_area";
}

function makeBatches(orders: Order[], setup: Setup, done: Batch[]): Batch[] {
  const made = new Map<string, number>();
  for (const b of done) for (const a of b.allocations) {
    const k = `${a.orderId}:${b.product}`;
    made.set(k, (made.get(k) ?? 0) + a.quantity);
  }
  const batches: Batch[] = [];
  for (const product of Object.keys(RECIPES) as Product[]) {
    const size = RECIPES[product].batchSize;
    const wanted = orders
      .map((o) => {
        const total = o.lines.filter((l) => l.product === product).reduce((n, l) => n + l.quantity, 0);
        return { order: o, left: total - (made.get(`${o.id}:${product}`) ?? 0) };
      })
      .filter((w) => w.left > 0)
      .sort((a, b) => a.order.due - b.order.due || setup.rank(a.order.customerType) - setup.rank(b.order.customerType) || a.order.id.localeCompare(b.order.id));
    let current: Batch | null = null;
    for (const w of wanted) {
      while (w.left > 0) {
        if (!current || current.quantity >= size) {
          let n = batches.length + 1;
          while (done.some((d) => d.id === `b${n}`) || batches.some((d) => d.id === `b${n}`)) n++;
          current = { id: `b${n}`, product, quantity: 0, due: w.order.due, allocations: [] };
          batches.push(current);
        }
        const take = Math.min(w.left, size - current.quantity);
        current.quantity += take;
        current.allocations.push({ orderId: w.order.id, quantity: take });
        w.left -= take;
      }
    }
  }
  return batches;
}

interface Placed { tasks: Task[]; end: number; waits: { name: string; minutes: number }[] }

/** Places the remaining steps of one batch, or returns null when they do not fit in the day. */
function placeBatch(batch: Batch, setup: Setup, existing: Task[], earliest: number, started: Task[], hot: Set<Oven>, openFrom: number): Placed | null {
  const steps = RECIPES[batch.product].steps.map(([s]) => s);
  const doneSteps = new Set(started.map((t) => t.step));
  const mine: Task[] = [];
  const waits: Placed["waits"] = [];
  let ready = roundUp(Math.max(earliest, ...started.map((t) => t.end)));
  const add = (step: Step, station: Station, baker: Baker | null, start: number, end: number) =>
    mine.push({ id: `${batch.id}-${step}`, batchId: batch.id, product: batch.product, step, station, baker, start, end });

  for (const step of steps.filter((s) => s === "mix" || s === "shape")) {
    if (doneSteps.has(step)) continue;
    const length = setup.duration(batch.product, step);
    const station = stationFor(step);
    let found = false;
    for (let s = ready; s + length <= DAY_END; s += 5) {
      const all = [...existing, ...mine];
      if (!hasRoom(setup, all, station, batch.product, s, s + length)) continue;
      const load = (b: Baker) => all.filter((t) => t.baker === b).reduce((n, t) => n + t.end - t.start, 0);
      const baker = BAKERS
        .filter((b) => setup.canMake(b, batch.product) && isOpen(setup, b, s, s + length) &&
          !all.some((t) => t.baker === b && overlaps(s, s + length, t.start, t.end)))
        .sort((a, b) => load(a) - load(b))[0];
      if (!baker) continue;
      add(step, station, baker, s, s + length);
      waits.push({ name: `${label(station).toLowerCase()} and baker time`, minutes: s - ready });
      ready = roundUp(s + length);
      found = true;
      break;
    }
    if (!found) return null;
  }

  const bake = setup.duration(batch.product, "bake");
  const ovenAt = (s: number): Oven | undefined => OVENS
    .filter((o) => {
      if (!hasRoom(setup, existing, o, batch.product, s, s + bake)) return false;
      if (hot.has(o)) return true;
      const warm = setup.duration(o, "preheat");
      return s - warm >= openFrom && isOpen(setup, o, s - warm, s);
    })
    .sort((a, b) => existing.filter((t) => t.station === a).length - existing.filter((t) => t.station === b).length)[0];
  const finish = (oven: Oven, s: number): Placed => {
    add("bake", oven, null, s, s + bake);
    return { tasks: mine, end: s + bake, waits };
  };

  if (steps.includes("proof") && !doneSteps.has("proof")) {
    const proof = setup.duration(batch.product, "proof");
    for (let p = ready; p + proof + bake <= DAY_END; p += 5) {
      if (!hasRoom(setup, existing, "proofing_area", batch.product, p, p + proof)) continue;
      for (let s = roundUp(p + proof); s <= p + proof + PROOF_HOLD; s += 5) {
        const oven = ovenAt(s);
        if (!oven) continue;
        add("proof", "proofing_area", null, p, p + proof);
        waits.push({ name: "oven or proofing space", minutes: s - ready - proof });
        return finish(oven, s);
      }
    }
    return null;
  }
  for (let s = ready; s + bake <= DAY_END; s += 5) {
    const oven = ovenAt(s);
    if (!oven) continue;
    waits.push({ name: "oven space", minutes: s - ready });
    return finish(oven, s);
  }
  return null;
}

export interface PlanInput {
  date: string;
  orders: Order[];
  setup: Setup;
  /** Pass these two to replan during the day: work that has started is kept. */
  previous?: Plan;
  now?: number;
}

const BUFFER = 15; // aim to finish this long before the deadline

export function generateProductionPlan({ date, orders, setup, previous, now = 0 }: PlanInput): Plan {
  const openFrom = Math.max(DAY_START, roundUp(now));
  // Work under way on something that has just become unavailable has to be redone.
  const kept = (previous?.tasks ?? []).filter((t) => t.start < now &&
    (t.end <= now || (isOpen(setup, t.station, now, t.end) && (!t.baker || isOpen(setup, t.baker, now, t.end)))));
  const startedIds = new Set(kept.map((t) => t.batchId));
  const started = (previous?.batches ?? []).filter((b) => startedIds.has(b.id));
  // An oven that has been out since it was heated has to be heated again.
  const hot = new Set(kept.filter((t) => t.step === "preheat" && !(setup.blocked[t.station] ?? []).some(([a, b]) => a <= now && b > t.start)).map((t) => t.station as Oven));

  const finished = (b: Batch) => kept.some((t) => t.batchId === b.id && t.step === "bake");
  const batches = [...started, ...makeBatches(orders, setup, started)];
  const todo = batches.filter((b) => !finished(b));
  const byId = new Map(orders.map((o) => [o.id, o]));
  const rank = (b: Batch) => Math.min(9, ...b.allocations.map((a) => {
    const o = byId.get(a.orderId);
    return o ? setup.rank(o.customerType) : 9;
  }));
  const length = (b: Batch) => RECIPES[b.product].steps.reduce((n, [s]) => n + setup.duration(b.product, s), 0);
  const latest = (b: Batch) => b.due - length(b);

  function build(sequence: Batch[]) {
    const tasks = [...kept];
    const problems: Problem[] = [];
    let cost = 0;
    for (const b of sequence) {
      const own = kept.filter((t) => t.batchId === b.id);
      const orderIds = [...new Set(b.allocations.map((a) => a.orderId))];
      const relaxed = Math.max(openFrom, Math.floor((latest(b) - BUFFER) / 5) * 5);
      let placed = placeBatch(b, setup, tasks, relaxed, own, hot, openFrom);
      if ((!placed || placed.end > b.due) && relaxed > openFrom) {
        const sooner = placeBatch(b, setup, tasks, openFrom, own, hot, openFrom);
        if (sooner && (!placed || sooner.end < placed.end)) placed = sooner;
      }
      if (!placed) {
        cost += 1e6 / rank(b);
        const nobody = RECIPES[b.product].steps.some(([s]) => s === "shape") && !BAKERS.some((k) => setup.canMake(k, b.product));
        problems.push({ kind: "unscheduled", orderIds, product: b.product, minutesLate: null,
          reason: nobody ? `No baker makes ${label(b.product).toLowerCase()}` : `Not enough oven, station or baker time before ${clock(DAY_END)}` });
        continue;
      }
      tasks.push(...placed.tasks);
      const late = placed.end - b.due;
      if (late > 0) {
        cost += (late * 100) / rank(b) + 500;
        const worst = [...placed.waits].sort((x, y) => y.minutes - x.minutes)[0];
        problems.push({ kind: "late", orderIds, product: b.product, minutesLate: late,
          reason: worst && worst.minutes > 0
            ? `Waits ${worst.minutes} min for ${worst.name}`
            : `Needs ${length(b)} min of work, more than is left before ${clock(b.due)}` });
      }
      cost += placed.end / 1000;
    }
    return { tasks, problems, cost };
  }

  const by = (f: (b: Batch) => number) => [...todo].sort((a, b) => f(a) - f(b) || a.id.localeCompare(b.id, "en", { numeric: true }));
  const sequences = [
    by((b) => Math.floor(latest(b) / 30) * 10 + rank(b)),
    by((b) => b.due * 10 + rank(b)),
    by((b) => rank(b) * 10_000 + latest(b)),
    by((b) => -length(b)),
  ];
  let bestSequence = sequences[0];
  let best = build(bestSequence);
  for (const s of sequences.slice(1)) {
    const r = build(s);
    if (r.cost < best.cost) { best = r; bestSequence = s; }
  }
  // If something is still late, try moving the problem batches earlier. Deterministic and bounded.
  for (let round = 0; round < 3 && best.problems.length > 0; round++) {
    const before = best.cost;
    for (let i = 1; i < bestSequence.length; i++) {
      const s = [...bestSequence];
      const [moved] = s.splice(i, 1);
      s.splice(Math.floor(i / 2), 0, moved);
      const r = build(s);
      if (r.cost < best.cost) { best = r; bestSequence = s; }
    }
    if (best.cost === before) break;
  }

  const tasks = best.tasks;
  for (const oven of OVENS) {
    if (hot.has(oven)) continue;
    const first = Math.min(...tasks.filter((t) => t.station === oven && t.step === "bake" && !kept.includes(t)).map((t) => t.start));
    if (!Number.isFinite(first)) continue;
    const again = kept.filter((t) => t.step === "preheat" && t.station === oven).length;
    tasks.push({ id: `${oven}-preheat${again ? `-${again + 1}` : ""}`, batchId: null, product: null, step: "preheat", station: oven, baker: null, start: first - setup.duration(oven, "preheat"), end: first });
  }
  tasks.sort((a, b) => a.start - b.start || a.id.localeCompare(b.id));
  // A batch that was already baked, or is in the oven, too late is still late.
  const fixed = started.filter(finished).flatMap((b): Problem[] => {
    const late = kept.find((t) => t.batchId === b.id && t.step === "bake")!.end - b.due;
    const orderIds = [...new Set(b.allocations.map((a) => a.orderId))];
    const known = previous!.problems.find((p) => p.product === b.product && p.kind === "late" && p.minutesLate === late && p.orderIds.join() === orderIds.join());
    return late > 0 ? [known ?? { kind: "late", orderIds, product: b.product, minutesLate: late, reason: "Baked after the delivery time" }] : [];
  });
  return { date, batches, tasks, problems: [...fixed, ...best.problems] };
}

/**
 * Checks a plan without trusting the scheduler. Returns every broken rule.
 * Late or unscheduled work is allowed only if the plan reports it.
 */
export function validateProductionPlan(plan: Plan, orders: Order[], setup: Setup, now = 0): string[] {
  const errors: string[] = [];
  const live = (t: Task) => t.start >= now; // started work cannot be changed
  const unscheduled = plan.problems.filter((p) => p.kind === "unscheduled");

  for (const o of orders) for (const product of new Set(o.lines.map((l) => l.product))) {
    const wanted = o.lines.filter((l) => l.product === product).reduce((n, l) => n + l.quantity, 0);
    const made = plan.batches.filter((b) => b.product === product).flatMap((b) => b.allocations)
      .filter((a) => a.orderId === o.id).reduce((n, a) => n + a.quantity, 0);
    if (made < wanted) errors.push(`${o.customer}: ${product} ${made}/${wanted}`);
  }
  for (const b of plan.batches) {
    const recipe = RECIPES[b.product];
    if (b.quantity > recipe.batchSize) errors.push(`${b.id}: batch is too large`);
    const own = plan.tasks.filter((t) => t.batchId === b.id);
    const bake = own.find((t) => t.step === "bake");
    if (!bake) {
      if (!unscheduled.some((p) => p.product === b.product)) errors.push(`${b.id}: missing and not reported`);
      continue;
    }
    if (bake.end > b.due && !plan.problems.some((p) => p.kind === "late" && p.product === b.product)) errors.push(`${b.id}: late and not reported`);
    let previous: Task | null = null;
    for (const [step] of recipe.steps) {
      const t = own.find((x) => x.step === step);
      if (!t) { errors.push(`${b.id}: no ${step}`); continue; }
      if (previous && t.start < previous.end) errors.push(`${b.id}: ${step} starts too early`);
      if (previous?.step === "proof" && live(previous) && t.start - previous.end > PROOF_HOLD) errors.push(`${b.id}: over-proofed`);
      previous = t;
    }
  }
  for (const t of plan.tasks) {
    if (!live(t)) continue;
    const expected = setup.duration((t.product ?? t.station) as Target, t.step);
    if (t.end - t.start !== expected) errors.push(`${t.id}: wrong duration`);
    if (!isOpen(setup, t.station, t.start, t.end)) errors.push(`${t.id}: ${t.station} is unavailable`);
    if ((t.step === "mix" || t.step === "shape") && !t.baker) errors.push(`${t.id}: no baker`);
    if (t.baker) {
      if (!isOpen(setup, t.baker, t.start, t.end)) errors.push(`${t.id}: ${t.baker} is unavailable`);
      if (t.product && !setup.canMake(t.baker, t.product)) errors.push(`${t.id}: ${t.baker} lacks the skill`);
      if (plan.tasks.some((o) => o.id !== t.id && o.baker === t.baker && overlaps(t.start, t.end, o.start, o.end))) errors.push(`${t.id}: ${t.baker} is double-booked`);
    }
    if (t.step === "bake") {
      const clash = plan.tasks.find((o) => o.step === "bake" && o.id !== t.id && o.station === t.station &&
        setup.incompatible(o.product!, t.product!) && overlaps(t.start, t.end, o.start, o.end));
      if (clash) errors.push(`${t.id}: shares an oven with ${clash.id}`);
      if (!plan.tasks.some((o) => o.step === "preheat" && o.station === t.station && o.end <= t.start)) errors.push(`${t.id}: oven is cold`);
    }
  }
  for (const s of STATIONS) {
    const here = plan.tasks.filter((t) => t.station === s && t.step !== "preheat");
    for (const t of here.filter(live)) if (peak(here, t.start, t.start + 1) > setup.capacity[s]) errors.push(`${s}: over capacity at ${clock(t.start)}`);
  }
  return errors;
}
