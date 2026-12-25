"use client";
import { useEffect, useRef, useState } from "react";
import { DAY_START, clock, label } from "@/lib/domain";
import { ovenStatus, plannedDay, suggestionStatus, type State, type Suggestion } from "@/lib/state";
import { EXAMPLE } from "@/lib/tour";
import { longDate, post } from "./api";
import { Gantt, TaskList } from "./gantt";
import { TourGuide, useTour } from "./tour";
import { MicIcon, VoiceBar, useVoice } from "./voice";

interface Message { role: "user" | "assistant"; text: string; saved?: string[]; suggestions?: Suggestion[]; impact?: string | null; error?: boolean; day?: string; planVersion?: number }
/** What a message says about the plan now, which changes once the plan is updated. */
export function planNote(m: Pick<Message, "impact" | "day" | "planVersion">, s: Pick<State, "productionDate" | "planVersion" | "changes">): string | null {
  if (!m.impact || m.day !== s.productionDate || m.planVersion === undefined) return null;
  if (m.planVersion < s.planVersion) return `Plan ${m.planVersion + 1} takes this into account.`;
  return s.changes.length ? m.impact : null;
}
const HELLO: Message = { role: "assistant", text: "A sample plan is ready. Send me orders, problems or anything you learn about the baking." };
const EXAMPLES = [
  "The beach restaurant needs 40 sourdough and 40 croissants by 7:00",
  "Oven 2 is broken",
  "The croissants needed another 30 minutes of proofing today",
];

export function Production({ initial, chatReady, voiceReady }: { initial: State; chatReady: boolean; voiceReady: boolean }) {
  const [state, setState] = useState(initial);
  const [messages, setMessages] = useState<Message[]>([HELLO]);
  const [text, setText] = useState("");
  const [busy, setBusy] = useState<"plan" | "chat" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const log = useRef<HTMLDivElement>(null);
  const loaded = useRef(false);

  // The conversation stays in this browser tab. The server keeps only messages that something was learned from.
  useEffect(() => {
    try { const m = JSON.parse(sessionStorage.getItem("batchflow-chat") ?? "null"); if (Array.isArray(m) && m.length) setMessages(m); } catch { /* start fresh */ }
    loaded.current = true;
  }, []);
  useEffect(() => {
    if (loaded.current && messages.length > 1) sessionStorage.setItem("batchflow-chat", JSON.stringify(messages.slice(-40)));
    log.current?.scrollTo({ top: log.current.scrollHeight });
  }, [messages, busy]);

  async function send(value: string) {
    const clean = value.trim();
    if (!clean || busy) return;
    const history = messages.slice(1).filter((m) => !m.error).slice(-6).map(({ role, text }) => ({ role, text: text.slice(0, 1000) }));
    setMessages((m) => [...m, { role: "user", text: clean }]);
    setText("");
    setBusy("chat");
    try {
      const a = await post("/api/message", { text: clean, history });
      setState(a.state);
      setMessages((m) => [...m, { role: "assistant", text: a.reply || "Done.", saved: a.saved, suggestions: a.suggestions, impact: a.impact, day: a.state.productionDate, planVersion: a.state.planVersion }]);
    } catch (e) {
      setMessages((m) => [...m, { role: "assistant", text: (e as Error).message, error: true }]);
      setText(clean);
    } finally { setBusy(null); }
  }
  // Spoken messages go through the same steps as typed ones.
  const voice = useVoice((spoken, then) => { if (then === "send" && !busy) void send(spoken); else setText(spoken); });
  async function update() {
    setBusy("plan"); setError(null);
    try { setState((await post("/api/plan")).state); } catch (e) { setError((e as Error).message); } finally { setBusy(null); }
  }

  // The tour writes the message, and the visitor sends it. Text that is already there is left alone.
  const tour = useTour();
  const example = tour?.phase === "order" ? EXAMPLE : undefined;
  useEffect(() => { if (example) setText((t) => t || example); }, [example]);

  const plan = state.plan!;
  const ovens = ovenStatus(state);
  const pending = state.changes.length;
  const problemOrders = new Map(state.orders.map((o) => [o.id, o]));
  return <>
    <TourGuide state={state} screen="production" chat={{ failed: !chatReady || !!messages.at(-1)?.error, empty: !text && busy === null && voice.phase === "idle", useExample: setText }} />
    <div className="production">
      <section className="board" aria-label="Production plan">
        <div className="title">
          <div><h1 suppressHydrationWarning>{plannedDay(state.productionDate) === "today" ? "Today" : "Tomorrow"}&apos;s production</h1><p>{longDate(state.productionDate)}, plan {state.planVersion}. Open for changes until work starts at {clock(DAY_START)}.</p></div>
          <button className="primary" data-tour="update" onClick={update} disabled={busy !== null}>{busy === "plan" ? "Updating…" : "Update plan"}</button>
        </div>
        <dl className="status" aria-label="Production status">
          <div className={pending ? "warn" : "ok"}><dt>Plan</dt><dd>{pending ? "Needs update" : "Up to date"}</dd></div>
          <div><dt>Customer orders</dt><dd>{state.orders.length}</dd></div>
          <div className={ovens.out.length ? "warn" : undefined}><dt>Available ovens</dt><dd>{ovens.available}/{ovens.total}{ovens.out.length > 0 && <small>{ovens.out.join(", ")}</small>}</dd></div>
          <div className={pending ? "warn" : undefined}><dt>Pending changes</dt><dd>{pending}</dd></div>
        </dl>
        {error && <p className="alert" role="alert">{error}</p>}
        {state.changes.length > 0 && (
          <div className="changes" role="status"><strong>Not in the plan yet</strong>
            <ul>{state.changes.map((c, i) => <li key={i}>{c}</li>)}</ul></div>
        )}
        {plan.problems.length > 0 && (
          <div className="alert"><strong>Not everything fits</strong>
            <ul>{plan.problems.map((p, i) => (
              <li key={i}>{label(p.product)} for {p.orderIds.map((id) => problemOrders.get(id)?.customer ?? "an earlier order").join(", ")}: {p.kind === "late" ? `${p.minutesLate} min late` : "not scheduled"}. {p.reason}.</li>
            ))}</ul></div>
        )}
        <Gantt key={state.planVersion} plan={plan} orders={state.orders} />
        <TaskList plan={plan} />
        <details className="tasks"><summary>Orders ({state.orders.length})</summary>
          <ul className="orders">{[...state.orders].sort((a, b) => a.due - b.due).map((o) => (
            <li key={o.id}><strong>{clock(o.due)} {o.customer}</strong><span>{o.lines.map((l) => `${l.quantity} ${label(l.product).toLowerCase()}`).join(", ")}</span></li>
          ))}</ul></details>
      </section>

      <section className="chat" aria-label="Chat">
        <h2>Tell BatchFlow</h2>
        <div className="log" ref={log} aria-live="polite">
          {messages.map((m, i) => { const note = planNote(m, state), lines = [...(m.saved ?? []), ...(m.suggestions ?? []).map((x) => suggestionStatus(x, state))]; return (
            <div key={i} className={`msg ${m.role}${m.error ? " error" : ""}`} dir="auto">
              <p>{m.text}</p>
              {lines.length > 0 && <ul dir="ltr">{lines.map((s, j) => <li key={j}>{s}</li>)}</ul>}
              {note && <p dir="ltr"><strong>{note}</strong></p>}
              {note && pending > 0 && i === messages.length - 1 && <button className="primary" data-tour="update-chat" onClick={update} disabled={busy !== null}>{busy === "plan" ? "Updating…" : "Update plan"}</button>}
            </div>
          ); })}
          {busy === "chat" && <div className="msg assistant"><p>Reading your message…</p></div>}
        </div>
        {chatReady ? <>
          {messages.length < 3 && !tour && <div className="examples">{EXAMPLES.map((e) => <button key={e} onClick={() => send(e)} disabled={busy !== null || voice.phase !== "idle"}>{e}</button>)}</div>}
          <form onSubmit={(e) => { e.preventDefault(); send(text); }}>
            {voice.phase !== "idle" ? <VoiceBar voice={voice} /> : <><label htmlFor="message">Message</label>
            <textarea id="message" data-tour="message" dir="auto" rows={text.length > 50 ? 4 : 2} maxLength={1000} value={text} placeholder="An order, a problem, or how it went"
              onChange={(e) => setText(e.target.value)}
              onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); send(text); } }} />
            {voiceReady && voice.supported && !text.trim()
              ? <button type="button" className="round go mic" onClick={voice.start} disabled={busy !== null} aria-label="Record a voice message"><MicIcon /></button>
              : <button className="primary" data-tour="send" disabled={busy !== null || !text.trim()}>Send</button>}</>}
            {voice.error && <p className="voice-error" role="alert">{voice.error}</p>}
          </form>
        </> : <p className="empty">Chat is not set up on this deployment.</p>}
      </section>
    </div>
  </>;
}
