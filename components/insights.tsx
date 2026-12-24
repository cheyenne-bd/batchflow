"use client";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { describeRule, label, type Source, type Step, type Target } from "@/lib/domain";
import { generateInsights, type State } from "@/lib/state";
import type { Summary } from "@/lib/summary";
import replay from "@/lib/synthetic/replay-result.json";
import { post } from "./api";
import { STEP_NAME } from "./gantt";

function Pair({ title, before, after, unit }: { title: string; before: number; after: number; unit: string }) {
  const max = Math.max(before, after, 1);
  return (
    <div className="pair"><h3>{title}</h3>
      {([["Starting knowledge", before, "was"], ["After learning", after, "now"]] as const).map(([name, v, c]) => (
        <div key={name}><span>{name}</span><div className="meter"><i className={c} style={{ width: `${(v / max) * 100}%` }} /></div><strong>{v}{unit}</strong></div>
      ))}</div>
  );
}

function Messages({ sources = [] }: { sources?: Source[] }) {
  if (!sources.length) return null;
  return (
    <details className="sources"><summary>{sources.length === 1 ? "Original message" : `Original messages (${sources.length})`}</summary>
      <ul>{sources.map((s, i) => <li key={i}><span>{s.about}</span> <q dir="auto">{s.text}</q></li>)}</ul></details>
  );
}

const shortDate = (d: string) => new Date(`${d}T12:00:00Z`).toLocaleDateString("en-US", { month: "long", day: "numeric", timeZone: "UTC" });
const stepOf = (x: { target: Target; step: Step }) => `${label(x.target)}, ${STEP_NAME[x.step].toLowerCase()}`;

function Week({ s }: { s: Summary }) {
  return (
    <section className="week"><h1>The week at a glance</h1>
      <p className="dates">{shortDate(s.from)} to {shortDate(s.to)}, {s.days} production days. Estimated from the plans and what bakers reported.</p>
      <p className="headline">{s.atRisk === 0 ? `None of the ${s.orders} orders was at risk of being late.` : `${s.atRisk} of ${s.orders} orders were at risk of being late.`}
        {s.cause && ` The main cause was ${label(s.cause.target).toLowerCase()} taking longer to ${s.cause.step === "preheat" ? "heat up" : s.cause.step}: without that, ${s.cause.without === 0 ? "none" : `only ${s.cause.without}`} would have been.`}</p>

      <h2>Recommendations</h2>
      <ol className="advice">{s.recommendations.map((r) => <li key={r.title}><h3>{r.title}</h3><p>{r.why}</p><p><strong>{r.effect}</strong></p></li>)}</ol>

      <div className="answers">
        <div><h2>Orders at risk</h2>
          {s.customers.length === 0 ? <p>None this week.</p> : <ul>{s.customers.map((c) => <li key={c.name}><strong>{c.name}</strong><span>{c.days} of {s.days} days, up to {c.worst} min late</span></li>)}</ul>}</div>
        <div><h2>Steps that ran over</h2>
          {s.overruns.length === 0 ? <p>None reported this week.</p> : <ul>{s.overruns.map((o) => <li key={stepOf(o)}><strong>{stepOf(o)}</strong><span>{o.extra} min over on average, reported on {o.days} of {s.days} days</span></li>)}</ul>}</div>
        <div><h2>Bottlenecks</h2>
          <ul>{s.full.map((f) => <li key={f.name}><strong>{f.name}</strong><span>Fully used for {f.minutes} min a day</span></li>)}</ul></div>
      </div>
      <details className="sources"><summary>How this is worked out</summary>
        <p>Bakers do not record start, finish or delivery times, so these are estimates. Orders at risk come from playing the reported delays through each day&apos;s plan, assuming that everything else went to plan. Bottlenecks show how long all of something was in use at once, according to the plans. Each recommendation about late orders was tested by planning the same week again. All data is synthetic.</p></details>
    </section>
  );
}

export function Insights({ state, summary }: { state: State; summary: Summary }) {
  const router = useRouter();
  const [saving, setSaving] = useState(false);
  const [refreshing, startRefresh] = useTransition();
  const busy = saving || refreshing;
  const [error, setError] = useState<string | null>(null);
  async function decide(id: string, approve: boolean) {
    setSaving(true); setError(null);
    try { await post("/api/knowledge", { id, approve }); startRefresh(() => router.refresh()); } catch (e) { setError((e as Error).message); } finally { setSaving(false); }
  }
  const pending = state.knowledge.filter((k) => k.status === "proposed");
  const learned = state.knowledge.filter((k) => k.status === "approved" && k.source !== "starting_profile");
  const starting = state.knowledge.filter((k) => k.status === "approved" && k.source === "starting_profile");
  const lasting = state.notes.filter((n) => n.lasting);
  return (
    <div className="insights">
      <Week s={summary} />
      <section><h2>Waiting for your approval</h2>
        {error && <p className="alert" role="alert">{error}</p>}
        {pending.length === 0 && <p className="empty">Nothing is waiting. Suggestions appear after repeated reports, or when you say that something is always true.</p>}
        {pending.map((k) => (
          <article key={k.id}><div><h3>{describeRule(k.rule, k.weekday)}</h3><ul>{k.evidence.map((e, i) => <li key={i}>{e}</li>)}</ul><Messages sources={k.sources} /></div>
            <div className="actions"><button className="primary" disabled={busy} onClick={() => decide(k.id, true)}>Approve</button><button disabled={busy} onClick={() => decide(k.id, false)}>Reject</button></div></article>
        ))}
        {state.changes.length > 0 && <p role="status"><strong>Approved changes take effect when you select Update plan on the Production screen.</strong></p>}
      </section>

      <section><h2>Learned so far</h2>
        {learned.length === 0 && <p className="empty">Nothing has been approved yet.</p>}
        <ul className="facts">{learned.map((k) => <li key={k.id}><strong>{describeRule(k.rule, k.weekday)}</strong><span>{k.evidence[0]}</span><Messages sources={k.sources} /></li>)}</ul>
        {lasting.length > 0 && <><h3>Notes that the planner cannot enforce</h3><ul>{lasting.map((n) => <li key={n.id}>{n.text}</li>)}</ul></>}
        <details className="tasks"><summary>Starting knowledge ({starting.length})</summary><ul>{starting.map((k) => <li key={k.id}>{describeRule(k.rule, k.weekday)}</li>)}</ul></details>
      </section>

      <section><h2>Reported times compared with the plan</h2>
        <p>Only days when a baker reported a difference. On other days the work is assumed to have gone to plan, but was not measured. The dark line marks the planned time.</p>
        <div className="deviations">{generateInsights(state).slice(0, 6).map((g) => {
          const max = Math.max(...g.reports.flatMap((r) => [r.minutes, r.planned])) * 1.05;
          return (
            <div key={`${g.target}${g.step}`}><h3>{label(g.target)}, {STEP_NAME[g.step].toLowerCase()}</h3><p>Reported on {g.reports.length} of {g.days} days. Current estimate {g.current} min.</p>
              {g.reports.map((r) => (
                <div className="dev" key={r.date} title={`${r.date}: ${r.minutes} min, planned ${r.planned}`}><span>{r.date.slice(5)}</span>
                  <div className="meter"><i className="now" style={{ width: `${(r.minutes / max) * 100}%` }} /><b style={{ left: `${(r.planned / max) * 100}%` }} /></div><strong>{r.minutes} min</strong></div>
              ))}</div>
          );
        })}</div>
      </section>

      <section className="proof"><h2>Does learning improve the plan?</h2>
        <p>A replay on synthetic data. BatchFlow learned from the baker messages of days 1–10, then planned days 11–14 with and without that knowledge. The simulated bakery has two slow steps that BatchFlow was never told about.</p>
        <div className="pairs">
          <Pair title={`Late orders, out of ${replay.totalOrders}`} before={replay.before.lateOrders} after={replay.after.lateOrders} unit="" />
          <Pair title="Average error on the two slow steps" before={replay.before.durationError} after={replay.after.durationError} unit=" min" />
          <Pair title="Average error in finish time, all batches" before={replay.before.finishError} after={replay.after.finishError} unit=" min" />
        </div>
        <p>It learned: {replay.learned.join("; ")}. {replay.extraction === "labels"
          ? "This run used the generator's own labels for the messages, so it tests learning and planning, not how well the language model reads."
          : "The language model read the original messages."}</p>
      </section>
    </div>
  );
}
