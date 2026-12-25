"use client";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useRef, useState, useTransition } from "react";
import { describeRule, label, type KnowledgeItem, type Run, type Source, type Step, type Target } from "@/lib/domain";
import { generateInsights, type State } from "@/lib/state";
import type { Comparison, Summary } from "@/lib/summary";
import replay from "@/lib/synthetic/replay-result.json";
import { post } from "./api";
import { STEP_NAME } from "./gantt";
import { TourGuide, useTour } from "./tour";

function Pair({ title, rows, unit }: Comparison) {
  const max = Math.max(...rows.map(([, v]) => v), 1);
  return (
    <div className="pair"><h3>{title}</h3>
      {rows.map(([name, v], i) => (
        <div key={name}><span>{name}</span><div className="meter"><i className={i === rows.length - 1 ? "now" : "was"} style={{ width: `${(v / max) * 100}%` }} /></div><strong>{v}{unit}</strong></div>
      ))}</div>
  );
}

function Messages({ sources = [], title, open }: { sources?: Source[]; title?: string; open?: boolean }) {
  if (!sources.length) return null;
  return (
    <details className="sources" open={open}><summary>{title ?? (sources.length === 1 ? "Original message" : `Original messages (${sources.length})`)}</summary>
      <ul>{sources.map((s, i) => <li key={i}><span>{shortDate(s.about)}{s.minutes !== undefined && `, ${s.minutes} min`}</span> <q dir="auto">{s.text}</q></li>)}</ul></details>
  );
}

/** Everything a baker needs to decide, next to the buttons. Reasons stay visible, because they may mean that a day was unusual. */
/** One mark for each production day. What sets a pattern apart from a single message. */
function Pattern({ item, runs }: { item: KnowledgeItem; runs: Run[] }) {
  const { rule } = item;
  if (item.source !== "repeated_reports" || rule.type !== "duration") return null;
  const last = runs.filter((r) => r.target === rule.target && r.step === rule.step).sort((a, b) => a.date.localeCompare(b.date)).slice(-10);
  return <div className="pattern"><strong>{item.evidence[0]}</strong>
    {item.evidence[0].includes(` ${last.filter((r) => r.reported).length} of the last ${last.length} `) && <span aria-hidden="true">{last.map((r) => <i key={r.date} className={r.reported ? "yes" : undefined} title={`${shortDate(r.date)}: ${r.reported ? `${r.minutes} min reported` : "no report"}`} />)}</span>}</div>;
}

function Decision({ item, runs, from, busy, onDecide }: { item: KnowledgeItem; runs: Run[]; from: string; busy: boolean; onDecide: (item: KnowledgeItem, approve: boolean) => void }) {
  const name = describeRule(item.rule, item.weekday);
  const touring = useTour()?.phase === "approve"; // the evidence is part of the story
  const reasons = [...new Set((item.sources ?? []).flatMap((s) => s.reason ?? []))];
  return <>
    <Pattern item={item} runs={runs} />
    {reasons.length > 0 && <p>Reasons given: {reasons.join(", ")}.</p>}
    <div className="actions">
      <button className="primary" data-tour={`approve-${item.id}`} disabled={busy} onClick={() => onDecide(item, true)} aria-label={`Approve: ${name}`}>Approve</button>
      <button disabled={busy} onClick={() => onDecide(item, false)} aria-label={`Reject: ${name}`}>Reject</button>
    </div>
    <p className="when">If you approve, it is used from {from}&apos;s plan on.</p>
    {item.sources?.length ? <Messages sources={item.sources} open={touring && item.source === "repeated_reports"} title={item.source === "repeated_reports" ? `What bakers reported (${item.sources.length})` : undefined} />
      : item.evidence.length > 1 && <details className="sources"><summary>Evidence</summary><ul>{item.evidence.slice(1).map((e) => <li key={e}>{e}</li>)}</ul></details>}
  </>;
}

const shortDate = (d: string) => new Date(`${d}T12:00:00Z`).toLocaleDateString("en-US", { month: "long", day: "numeric", timeZone: "UTC" });
const stepOf = (x: { target: Target; step: Step }) => `${label(x.target)}, ${STEP_NAME[x.step].toLowerCase()}`;

/** One mark for each order, one column for each day. */
function Days({ s }: { s: Summary }) {
  return (
    <figure className="days"><div role="img" aria-label={s.perDay.map((d) => `${shortDate(d.date)}: ${d.late} of ${d.orders} orders at risk`).join(". ")}>
      {s.perDay.map((d) => <div key={d.date}>{Array.from({ length: d.orders }, (_, i) => <i key={i} className={i < d.late ? "late" : undefined} />)}<span>{new Date(`${d.date}T12:00:00Z`).toLocaleDateString("en-US", { weekday: "short", timeZone: "UTC" })}</span></div>)}
    </div><figcaption>Each square is one order. <i className="late" /> At risk <i /> As planned</figcaption></figure>
  );
}

function List({ title, empty, rows }: { title: string; empty: string; rows: { name: string; value: number; text: string }[] }) {
  const max = Math.max(...rows.map((r) => r.value), 1);
  return (
    <div><h2>{title}</h2>{rows.length === 0 ? <p>{empty}</p> : <ul>{rows.map((r) => (
      <li key={r.name}><strong>{r.name}</strong><span>{r.text}</span><div className="meter" aria-hidden="true"><i className="now" style={{ width: `${(r.value / max) * 100}%` }} /></div></li>
    ))}</ul>}</div>
  );
}

function Glance({ s }: { s: Summary }) {
  return (
    <div className="glance"><div><h1>The week at a glance</h1>
    <p className="dates">{shortDate(s.from)} to {shortDate(s.to)}, estimated from plans and reports</p>
    <p className="headline">{s.atRisk === 0 ? `None of the ${s.orders} orders was at risk of being late.` : `${s.atRisk} of ${s.orders} orders were at risk of being late.`}</p>
    {s.cause && <p>Main cause: {label(s.cause.target).toLowerCase()} took longer to {s.cause.step === "preheat" ? "heat up" : s.cause.step}. Without that, {s.cause.without === 0 ? "none" : `only ${s.cause.without}`} would have been.</p>}
    </div><Days s={s} /></div>
  );
}

function WeekInDetail({ s }: { s: Summary }) {
  return (
    <section><h2>The week in detail</h2>
      <div className="answers">
        <List title="Orders at risk" empty="None this week." rows={s.customers.map((c) => ({ name: c.name, value: c.days, text: `${c.days} of ${s.days} days, up to ${c.worst} min late` }))} />
        <List title="Steps that ran over" empty="None reported this week." rows={s.overruns.map((o) => ({ name: stepOf(o), value: o.extra, text: `+${o.extra} min, ${o.days} of ${s.days} days` }))} />
        <List title="Bottlenecks" empty="None this week." rows={s.full.map((f) => ({ name: f.name, value: f.minutes, text: `Full ${f.minutes} min a day` }))} />
      </div>
      <details className="sources"><summary>How this is worked out</summary>
        <p>Bakers do not record start, finish or delivery times, so these are estimates. Orders at risk come from playing the reported delays through each day&apos;s plan, assuming that everything else went to plan. Bottlenecks show how long all of something was in use at once, according to the plans. Each recommendation about late orders was tested by planning the same week again, and so was the effect of what BatchFlow has learned. This explains the past and is not a forecast. All data is synthetic.</p></details>
    </section>
  );
}

/** What the bakery has taught BatchFlow, and what that changed. */
function Learned({ state, summary }: { state: State; summary: Summary }) {
  const learned = state.knowledge.filter((k) => k.status === "approved" && k.source !== "starting_profile");
  const starting = state.knowledge.filter((k) => k.status === "approved" && k.source === "starting_profile");
  const lasting = state.notes.filter((n) => n.lasting);
  const { from, gap, atRisk } = summary.learning;
  // What was approved last comes first.
  const last = learned.find((k) => state.undo?.before.knowledge.some((b) => b.id === k.id && b.status === "proposed"))?.id;
  return (
    <aside className="learned" aria-labelledby="learned"><h2 id="learned">What BatchFlow has learned</h2>
      {learned.length === 0 && <p className="empty">Nothing yet. Approve a suggestion and it appears here.</p>}
      <ul className="facts">{[...learned].sort((a, b) => Number(b.id === last) - Number(a.id === last)).map((k) => (
        <li key={k.id}>
          {k.rule.type === "duration" && k.weekday === null
            ? <><strong>{stepOf(k.rule)}</strong><b className="change"><s aria-label={`from ${from[k.id]}`}>{from[k.id]}</s> <span aria-hidden="true">→</span> {k.rule.minutes} min</b></>
            : <strong>{describeRule(k.rule, k.weekday)}</strong>}
          <span>{k.evidence[0]}</span><Messages sources={k.sources} />
        </li>
      ))}</ul>
      {learned.length > 0 && <div className="impact"><h3>What it changes</h3>{gap && <Pair {...gap} />}<Pair {...atRisk} /></div>}
      {lasting.length > 0 && <><h3>Notes that the planner cannot enforce</h3><ul>{lasting.map((n) => <li key={n.id}>{n.text}</li>)}</ul></>}
      <details className="sources"><summary>Starting knowledge ({starting.length})</summary><ul>{starting.map((k) => <li key={k.id}>{describeRule(k.rule, k.weekday)}</li>)}</ul></details>
    </aside>
  );
}

export function Insights({ state, from, summary }: { state: State; from: string; summary: Summary }) {
  const router = useRouter();
  const [saving, setSaving] = useState(false);
  const [refreshing, startRefresh] = useTransition();
  const busy = saving || refreshing;
  const [error, setError] = useState<string | null>(null);
  const [decided, setDecided] = useState<{ text: string; approved: boolean; undo?: string } | null>(null);
  const status = useRef<HTMLDivElement>(null);
  async function decide(item: KnowledgeItem, approve: boolean) {
    setSaving(true); setError(null);
    try {
      const { state: next } = await post("/api/knowledge", { id: item.id, approve });
      setDecided({ text: `${approve ? "Approved" : "Rejected"}: ${describeRule(item.rule, item.weekday)}.`, approved: approve, undo: next.undo?.id });
      startRefresh(() => router.refresh());
      status.current?.focus(); // the buttons are about to disappear
    } catch (e) { setError((e as Error).message); } finally { setSaving(false); }
  }
  async function undo(id: string) {
    setSaving(true); setError(null);
    try { await post("/api/undo", { id }); setDecided(null); startRefresh(() => router.refresh()); } catch (e) { setError((e as Error).message); } finally { setSaving(false); }
  }
  const pending = state.knowledge.filter((k) => k.status === "proposed");
  const advised = new Set(summary.recommendations.map((r) => r.knowledgeId));
  const others = pending.filter((k) => !advised.has(k.id));
  return <>
    <TourGuide state={state} screen="insights" summary={summary} />
    <div className="insights">
      <section className="week"><Glance s={summary} />
        <div className="loop"><div><h2>Recommendations</h2>
        {error && <p className="alert" role="alert">{error}</p>}
        <div className="decided" role="status" ref={status} tabIndex={-1}>
          {decided && <><p><strong>{decided.text}</strong>{decided.approved && ` It is in ${from}'s plan, and in every plan after it.`}</p>
            <div className="msg-actions">{decided.approved && <Link href="/?day=next" data-tour="see-plan">See the plan</Link>}{decided.undo && decided.undo === state.undo?.id && <button disabled={busy} onClick={() => undo(decided.undo!)}>Undo</button>}</div></>}
        </div>
        <div className="advice">{summary.recommendations.map((r) => {
          const item = pending.find((k) => k.id === r.knowledgeId);
          return (
            <article key={r.title} className={item ? "decide" : undefined}>
              <div><h3>{r.title}</h3><p>{r.why}</p>{item && <Decision runs={state.runs} item={item} from={from} busy={busy} onDecide={decide} />}</div>
              {r.compare && <Pair {...r.compare} />}
            </article>
          );
        })}</div>
        {others.length > 0 && <><h2>Also waiting for your approval</h2>
          <div className="advice">{others.map((k) => <article key={k.id} className="decide"><div><h3>{describeRule(k.rule, k.weekday)}</h3>{k.source !== "repeated_reports" && <p>{k.evidence[0]}.</p>}<Decision runs={state.runs} item={k} from={from} busy={busy} onDecide={decide} /></div></article>)}</div></>}
        </div><Learned state={state} summary={summary} /></div>
      </section>

      <section className="proof" id="results" data-tour="evidence"><h2>Does learning improve the plan?</h2>
        <p>A replay on synthetic data. BatchFlow learned from the baker messages of days 1–10, then planned days 11–14 with and without that knowledge. The simulated bakery has two slow steps that BatchFlow was never told about.</p>
        <div className="pairs">
          <Pair title={`Late orders, out of ${replay.totalOrders}`} rows={[["Starting knowledge", replay.before.lateOrders], ["After learning", replay.after.lateOrders]]} unit="" />
          <Pair title="Average error on the two slow steps" rows={[["Starting knowledge", replay.before.durationError], ["After learning", replay.after.durationError]]} unit=" min" />
          <Pair title="Average error in finish time, all batches" rows={[["Starting knowledge", replay.before.finishError], ["After learning", replay.after.finishError]]} unit=" min" />
        </div>
        <p>It learned: {replay.learned.join("; ")}. {replay.extraction === "labels"
          ? "This run used the generator's own labels for the messages, so it tests learning and planning, not how well the language model reads."
          : "The language model read the original messages."}</p>
      </section>

      <WeekInDetail s={summary} />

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
    </div>
  </>;
}
