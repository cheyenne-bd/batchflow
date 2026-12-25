"use client";
import { useEffect, useRef, useState } from "react";
import { BAKERS, OVENS, clock, label, type Order, type Plan, type Product, type Step, type Task } from "@/lib/domain";

export const STEP_NAME: Record<Step, string> = { mix: "Mix", shape: "Shape", preheat: "Preheat", proof: "Proof", bake: "Bake" };
const where = (t: Task) => [t.baker && label(t.baker), label(t.station)].filter(Boolean).join(", ");
const SHORT: Partial<Record<Product, string>> = { sandwich_bread: "Sandwich", bread_rolls: "Rolls" };
const HOUR_PX = 120; // narrower than this and the chart scrolls sideways

interface Block { id: string; batchId: string | null; start: number; end: number; tasks: Task[] }

/** Puts overlapping items on separate lines. */
export function lanes<T extends { start: number; end: number }>(items: T[]): T[][] {
  const out: T[][] = [];
  for (const item of [...items].sort((a, b) => a.start - b.start)) {
    const free = out.find((l) => l[l.length - 1].end <= item.start);
    if (free) free.push(item); else out.push([item]);
  }
  return out;
}
/** Mixing and then shaping the same batch without a break is one block of work for the baker. */
export function blocks(tasks: Task[]): Block[] {
  const out: Block[] = [];
  for (const t of [...tasks].sort((a, b) => a.start - b.start)) {
    const last = out[out.length - 1];
    if (last && t.batchId && last.batchId === t.batchId && last.end === t.start) { last.tasks.push(t); last.end = t.end; }
    else out.push({ id: t.id, batchId: t.batchId, start: t.start, end: t.end, tasks: [t] });
  }
  return out;
}

/** A name that is wider than its block goes beside it, so it always reads as one straight line. The space it takes is kept free. */
export function place(b: Block, text: string, to: number) {
  const width = ((text.length * 7.3 + 14) / HOUR_PX) * 60;
  if (width <= b.end - b.start) return { b, side: "inside", start: b.start, end: b.end };
  return b.end + width <= to ? { b, side: "after", start: b.start, end: b.end + width } : { b, side: "before", start: b.start - width, end: b.end };
}

export function Gantt({ plan, orders, now, moved = [] }: { plan: Plan; orders: Order[]; now?: number; moved?: string[] }) {
  const [selected, setSelected] = useState<string | null>(null);
  // On a narrow screen, today opens around the current time.
  const scroller = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const box = scroller.current, line = box?.querySelector<HTMLElement>(".now");
    if (box && line) box.scrollLeft = line.offsetLeft - box.clientWidth / 2;
  }, []);
  if (!plan.tasks.length) return <p className="empty">Nothing is scheduled. Send an order, then it appears here.</p>;

  const batches = new Map(plan.batches.map((b) => [b.id, b]));
  const active = selected && batches.has(selected) ? selected : null;
  const bakeEnd = new Map(plan.tasks.filter((t) => t.step === "bake").map((t) => [t.batchId, t.end]));
  const late = (id: string | null) => { const b = id && batches.get(id); return !!b && (bakeEnd.get(b.id) ?? Infinity) > b.due; };
  // Deliveries come from the plan, so an order that is not planned yet does not look planned.
  const planned = new Map<string, { due: number; late: boolean }>();
  for (const b of plan.batches) for (const a of b.allocations) {
    const o = orders.find((x) => x.id === a.orderId);
    if (o) planned.set(o.id, { due: b.due > o.due ? b.due : o.due, late: (planned.get(o.id)?.late ?? false) || (bakeEnd.get(b.id) ?? Infinity) > o.due });
  }
  const deliveries = [...planned].map(([id, d]) => ({ id, ...d, name: orders.find((o) => o.id === id)!.customer }));

  const from = Math.floor(Math.min(...plan.tasks.map((t) => t.start)) / 30) * 30;
  const to = Math.ceil((Math.max(...plan.tasks.map((t) => t.end), ...deliveries.map((d) => d.due)) + 5) / 30) * 30;
  const pct = (m: number) => ((m - from) / (to - from)) * 100;
  const hours: number[] = [];
  for (let h = Math.ceil(from / 60) * 60; h <= to; h += 60) hours.push(h);

  const name = (b: Block) => {
    const batch = b.batchId ? batches.get(b.batchId) : undefined;
    return batch ? `${SHORT[batch.product] ?? label(batch.product)} ${batch.quantity}` : "Heat up";
  };
  const block = (b: Block, kind: string, side: string) => {
    const batch = b.batchId ? batches.get(b.batchId) : undefined;
    const steps = b.tasks.map((t) => `${STEP_NAME[t.step]} ${clock(t.start)}–${clock(t.end)}`).join(", ");
    const className = ["block", kind, side, late(b.batchId) && "late", b.tasks.some((t) => moved.includes(t.id)) && "moved", active && (b.batchId === active ? "on" : "off")].filter(Boolean).join(" ");
    const style = { left: `${pct(b.start)}%`, width: `calc(${pct(b.end) - pct(b.start)}% - 2px)` };
    if (!batch) return <div key={b.id} className={className} style={style} title={steps}><span>{name(b)}</span></div>;
    return (
      <button key={b.id} data-tour={now !== undefined ? undefined : `batch-${batch.id}${b.tasks[0].step === "proof" ? ` ${batch.product}-proof` : ""}`} className={className} style={style} aria-pressed={batch.id === active} title={steps}
        aria-label={`${batch.quantity} ${label(batch.product).toLowerCase()}, ${steps}${late(batch.id) ? ", late" : ""}`}
        onClick={() => setSelected(batch.id === active ? null : batch.id)}>
        <span>{name(b)}</span>
      </button>
    );
  };
  const row = (id: string, title: string, items: Block[], kind: (b: Block) => string) => (
    <div className={`row ${id}`} key={id}>
      <div className="name">{title}</div>
      <div className="track">
        {items.length === 0 && <div className="lane idle">Nothing planned</div>}
        {lanes(items.map((b) => place(b, name(b), to))).map((l, i) => <div className="lane" key={i}>{l.map(({ b, side }) => block(b, kind(b), side))}</div>)}
      </div>
    </div>
  );

  // Labels need room, so a delivery takes about as much time on the axis as its text is wide.
  const flags = lanes(deliveries.map((d) => {
    const width = ((d.name.length + (d.late ? 6 : 0)) * 8 + 24) / HOUR_PX * 60;
    const flip = d.due + width > to;
    return { ...d, flip, start: flip ? d.due - width : d.due, end: flip ? d.due : d.due + width };
  }));
  const chosen = active ? batches.get(active)! : null;
  return (
    <div className="gantt">
      <div className="scroll" ref={scroller} tabIndex={0} role="region" aria-label="Plan by station">
        <div className="chart" style={{ minWidth: 84 + ((to - from) / 60) * HOUR_PX }}>
          <div className="row axis" aria-hidden="true"><div className="name" /><div className="track">{hours.map((h) => <span key={h} className={pct(h) > 97 ? "last" : pct(h) < 3 ? "first" : undefined} style={{ left: `${pct(h)}%` }}>{clock(h)}</span>)}</div></div>
          <div className="lines" aria-hidden="true">
            {now !== undefined && now >= from && now <= to && <i className="now" style={{ left: `${pct(now)}%` }}><b>Now</b></i>}
            {hours.map((h) => <i key={h} style={{ left: `${pct(h)}%` }} />)}
            {[...new Set(deliveries.map((d) => d.due))].map((d) => <i key={`d${d}`} className="due" style={{ left: `${pct(d)}%` }} />)}
          </div>
          {BAKERS.map((b) => row(b, label(b), blocks(plan.tasks.filter((t) => t.baker === b)), () => "prep"))}
          {row("proofing", "Proofing", blocks(plan.tasks.filter((t) => t.step === "proof")), () => "proof")}
          {OVENS.map((o) => row(o, label(o), blocks(plan.tasks.filter((t) => t.station === o)), (b) => (b.batchId ? "bake" : "heat")))}
          <div className="row deliveries"><div className="name">Deliveries</div><div className="track">
            {flags.map((l, i) => <div className="lane" key={i}>{l.map((d) => (
              <div key={d.id} className={`flag${d.flip ? " flip" : ""}${d.late ? " late" : ""}`} style={d.flip ? { right: `${100 - pct(d.due)}%` } : { left: `${pct(d.due)}%` }}>{d.name}{d.late && ", late"}</div>
            ))}</div>)}
          </div></div>
        </div>
      </div>
      <p className="follow" aria-live="polite">{chosen ? <>
        <strong>{chosen.quantity} {label(chosen.product).toLowerCase()}</strong> for {[...new Set(chosen.allocations.map((a) => orders.find((o) => o.id === a.orderId)?.customer ?? "an earlier order"))].join(", ")}, due {clock(chosen.due)}.{" "}
        {plan.tasks.filter((t) => t.batchId === chosen.id).map((t) => `${STEP_NAME[t.step]} ${clock(t.start)}–${clock(t.end)} (${t.baker ? label(t.baker) : label(t.station).toLowerCase()})`).join(", ")}.
      </> : "Select a batch to follow it from one station to the next."}</p>
    </div>
  );
}

export function TaskList({ plan }: { plan: Plan }) {
  const batches = new Map(plan.batches.map((b) => [b.id, b]));
  return (
    <details className="tasks">
      <summary>Task list</summary>
      <div className="scroll"><table>
        <thead><tr><th>Time</th><th>Task</th><th>Who and where</th></tr></thead>
        <tbody>{plan.tasks.map((t) => (
          <tr key={t.id}><td>{clock(t.start)}–{clock(t.end)}</td>
            <td>{STEP_NAME[t.step]} {t.product ? `${label(t.product).toLowerCase()} (${batches.get(t.batchId!)?.quantity})` : label(t.station).toLowerCase()}</td>
            <td>{where(t)}</td></tr>
        ))}</tbody>
      </table></div>
    </details>
  );
}
