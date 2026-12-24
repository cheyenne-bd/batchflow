import { clock, label, type Plan, type Step, type Task } from "@/lib/domain";

const PHASE: Record<Step, "prep" | "proof" | "bake"> = { mix: "prep", shape: "prep", preheat: "prep", proof: "proof", bake: "bake" };
export const STEP_NAME: Record<Step, string> = { mix: "Mix", shape: "Shape", preheat: "Preheat", proof: "Proof", bake: "Bake" };
const where = (t: Task) => [t.baker && label(t.baker), label(t.station)].filter(Boolean).join(", ");

export function Gantt({ plan }: { plan: Plan }) {
  if (!plan.tasks.length) return <p className="empty">Nothing is scheduled. Send an order, then select Update plan.</p>;
  const from = Math.floor(Math.min(...plan.tasks.map((t) => t.start)) / 60) * 60;
  const to = Math.ceil(Math.max(...plan.tasks.map((t) => t.end), ...plan.batches.map((b) => b.due)) / 60) * 60;
  const x = (m: number) => `${((m - from) / (to - from)) * 100}%`;
  const hours = Array.from({ length: (to - from) / 60 + 1 }, (_, i) => from + i * 60);
  const rows = [
    ...plan.tasks.filter((t) => t.step === "preheat").map((t) => ({ id: t.id, name: label(t.station), detail: "", due: null as number | null, late: false, tasks: [t] })),
    ...plan.batches.map((b) => {
      const tasks = plan.tasks.filter((t) => t.batchId === b.id);
      return { id: b.id, name: label(b.product), detail: `${b.quantity}`, due: b.due as number | null, late: !tasks.length || tasks.some((t) => t.end > b.due), tasks };
    }).sort((a, b) => (a.tasks[0]?.start ?? 9999) - (b.tasks[0]?.start ?? 9999)),
  ];
  return (
    <div className="gantt">
      <ul className="legend" aria-label="Colours">
        <li><i className="prep" />Preparation</li><li><i className="proof" />Proofing</li><li><i className="bake" />Baking</li><li><i className="due" />Due</li>
      </ul>
      <div className="row axis" aria-hidden="true"><div /><div className="track">{hours.map((h) => <span key={h} style={{ left: x(h) }}>{clock(h)}</span>)}</div></div>
      {rows.map((r) => (
        <div className="row" key={r.id}>
          <div className="name">{r.name} {r.detail && <span>{r.detail}</span>}{r.late && <em>{r.tasks.length ? "Late" : "Not scheduled"}</em>}</div>
          <div className="track">
            {hours.map((h) => <b key={h} className="grid" style={{ left: x(h) }} />)}
            {r.tasks.map((t) => {
              const text = `${STEP_NAME[t.step]} ${clock(t.start)}–${clock(t.end)}, ${where(t)}`;
              return (
                <button key={t.id} className={`bar ${PHASE[t.step]}`} style={{ left: x(t.start), width: `calc(${((t.end - t.start) / (to - from)) * 100}% - 2px)` }} aria-label={`${r.name}: ${text}`}>
                  <span className={(t.start - from) / (to - from) > 0.5 ? "tip end" : "tip"} aria-hidden="true">{text}</span>
                </button>
              );
            })}
            {r.due !== null && <b className="due" style={{ left: x(r.due) }} />}
          </div>
        </div>
      ))}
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
