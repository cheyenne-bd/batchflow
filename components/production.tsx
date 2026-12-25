"use client";
import { useEffect, useRef, useState } from "react";
import { DAY_START, clock, label } from "@/lib/domain";
import { currentSetup, describeProblem, movedTasks, ovenStatus, plannedDay, planningDate, runningSetup, suggestionStatus, workingAt, type Day, type Outcome, type State, type Suggestion } from "@/lib/state";
import { advance, example as nextExample } from "@/lib/tour";
import { longDate, post } from "./api";
import { Gantt, TaskList } from "./gantt";
import { TourGuide, useTour } from "./tour";
import { MicIcon, VoiceBar, useVoice } from "./voice";

interface Message { role: "user" | "assistant"; text: string; saved?: string[]; suggestions?: Suggestion[]; updates?: Outcome["updates"]; undo?: string; undone?: boolean; error?: boolean }
const HELLO: Message = { role: "assistant", text: "A sample plan is ready. Send me orders, problems or anything you learn about the baking. The plan updates itself." };
const EXAMPLES = [
  "The beach restaurant needs 40 sourdough and 40 croissants by 7:00",
  "Oven 2 is broken",
  "The croissants needed another 30 minutes of proofing today",
];

interface Figures { orders: number; ovens: number; late: number }
function figuresOf(s: State, day: Day, at: number | null): Figures | null {
  if (day === "running") return s.running && at !== null ? { orders: s.running.orders.length, ovens: ovenStatus(runningSetup(s.running), at).available, late: s.running.plan.problems.length } : null;
  return { orders: s.orders.length, ovens: ovenStatus(currentSetup(s)).available, late: s.plan!.problems.length };
}
const deliveries = (late: number) => (late ? `${late} ${late === 1 ? "problem" : "problems"}` : "On time");

export function Production({ initial, openedAt, showNext, chatReady, voiceReady }: { initial: State; openedAt: string; showNext: boolean; chatReady: boolean; voiceReady: boolean }) {
  const [state, setState] = useState(initial);
  const [messages, setMessages] = useState<Message[]>([HELLO]);
  const [text, setText] = useState("");
  const [busy, setBusy] = useState<"undo" | "chat" | null>(null);
  const [now, setNow] = useState(() => new Date(openedAt));
  const at = workingAt(state, now);
  const [view, setView] = useState<Day>(showNext ? "next" : "running");
  const [moved, setMoved] = useState<Record<Day, string[]>>({ running: [], next: [] });
  const [figures, setFigures] = useState<Record<Day, Figures | null> | null>(null);
  const board = useRef<HTMLElement>(null);
  const log = useRef<HTMLDivElement>(null);
  const loaded = useRef(false);

  useEffect(() => { const t = setInterval(() => setNow(new Date()), 15_000); return () => clearInterval(t); }, []);
  // A page that is left open moves on when a new production day starts. Once only, in case this device's clock is wrong.
  const newDay = planningDate(now) > state.productionDate && busy === null && !text ? planningDate(now) : null;
  useEffect(() => {
    if (!newDay || sessionStorage.getItem("batchflow-day") === newDay) return;
    sessionStorage.setItem("batchflow-day", newDay);
    location.reload();
  }, [newDay]);
  // What moved stands out for a moment.
  useEffect(() => { const t = setTimeout(() => setMoved({ running: [], next: [] }), 8000); return () => clearTimeout(t); }, [moved.running, moved.next]);

  // The conversation stays in this browser tab. The server keeps only messages that something was learned from.
  useEffect(() => {
    try { const m = JSON.parse(sessionStorage.getItem("batchflow-chat") ?? "null"); if (Array.isArray(m) && m.length) setMessages(m); } catch { /* start fresh */ }
    loaded.current = true;
  }, []);
  useEffect(() => {
    if (loaded.current && messages.length > 1) sessionStorage.setItem("batchflow-chat", JSON.stringify(messages.slice(-40)));
    log.current?.scrollTo({ top: log.current.scrollHeight });
  }, [messages, busy]);

  // The tour writes the message, and the visitor sends it. Text that is already there is left alone.
  const tour = useTour();
  const step = tour && advance(tour, state, "production");
  const example = step?.phase === "order" ? nextExample(step, state) : undefined;
  const settled = step?.phase !== "order" && step?.phase !== "orderDone";
  // The figures that changed stand out too, and stay marked while the tour talks about them.
  useEffect(() => { if (!figures || !settled) return; const t = setTimeout(() => setFigures(null), 8000); return () => clearTimeout(t); }, [figures, settled]);
  useEffect(() => { if (example) setText((t) => t || example); }, [example]);

  /** Shows a new state, and opens the day that changed. Today comes first, because it is urgent. */
  function show(next: State) {
    const running = next.running && next.running.date === state.running?.date ? movedTasks(state.running.plan, next.running.plan) : [];
    const planned = next.productionDate === state.productionDate ? movedTasks(state.plan, next.plan!) : [];
    // During the first step of the tour, the comparison is with the start of that step.
    if (settled || !figures) setFigures({ running: running.length ? figuresOf(state, "running", at) : null, next: planned.length ? figuresOf(state, "next", at) : null });
    setNow(new Date()); setState(next); setMoved({ running, next: planned });
    if (running.length) setView("running"); else if (planned.length) setView("next");
  }
  async function send(value: string) {
    const clean = value.trim();
    if (!clean || busy) return;
    // What was undone never happened, so it is left out together with its message.
    const history = messages.slice(1).filter((m, i, all) => !m.error && !m.undone && !(m.role === "user" && (all[i + 1]?.undone || all[i + 1]?.error))).slice(-6).map(({ role, text }) => ({ role, text: text.slice(0, 1000) }));
    setMessages((m) => [...m, { role: "user", text: clean }]);
    setText("");
    setBusy("chat");
    try {
      const a = await post("/api/message", { text: clean, history });
      show(a.state);
      setMessages((m) => [...m, { role: "assistant", text: a.reply || "Done.", saved: a.saved, suggestions: a.suggestions, updates: a.updates, undo: a.undo }]);
    } catch (e) {
      setMessages((m) => [...m, { role: "assistant", text: (e as Error).message, error: true }]);
      setText(clean);
    } finally { setBusy(null); }
  }
  // Spoken messages go through the same steps as typed ones.
  const voice = useVoice((spoken, then) => { if (then === "send" && !busy) void send(spoken); else setText(spoken); });
  async function undo(id: string) {
    setBusy("undo");
    try {
      show((await post("/api/undo", { id })).state);
      setMessages((m) => m.map((x) => (x.undo === id ? { ...x, undone: true } : x)));
    } catch (e) { setMessages((m) => [...m, { role: "assistant", text: (e as Error).message, error: true }]); } finally { setBusy(null); }
  }

  const today = view === "running" && at !== null ? state.running! : null;
  const { plan, orders, setup } = today ? { ...today, setup: runningSetup(today) } : { plan: state.plan!, orders: state.orders, setup: currentSetup(state) };
  const ovens = ovenStatus(setup, today ? at! : undefined);
  const late = plan.problems.length;
  const was = figures?.[today ? "running" : "next"];
  const mark = (kind: string, changed: unknown) => [kind, changed && "changed"].filter(Boolean).join(" ") || undefined;
  const planned = plannedDay(state.productionDate, now);
  const open = (day: Day) => { setView(day); board.current?.scrollIntoView({ block: "nearest" }); };
  return <>
    <TourGuide state={state} screen="production" working={at !== null} chat={{ failed: !chatReady || !!messages.at(-1)?.error, empty: !text && busy === null && voice.phase === "idle", useExample: setText }} />
    <div className="production">
      <section className="board" ref={board} aria-label="Production plan">
        <div className="title">
          <div><h1>{today || planned === "today" ? "Today" : "Tomorrow"}&apos;s production</h1><p>{today
            ? `${longDate(today.date)}. Work is under way. Faults change this plan at once; orders go into tomorrow.`
            : `${longDate(state.productionDate)}. Updates itself until work starts at ${clock(DAY_START)}.`}</p></div>
          {at !== null && <div className="days-switch" role="group" aria-label="Day">
            {(["running", "next"] as const).map((d) => <button key={d} data-tour={`day-${d}`} aria-pressed={(d === "running") === !!today} onClick={() => setView(d)}>{d === "running" ? "Today" : "Tomorrow"}</button>)}
          </div>}
        </div>
        <dl className="status" data-tour="status" aria-label="Production status">
          <div className={mark(late ? "warn" : "ok", was && was.late !== late)}><dt>Deliveries</dt><dd>{was && was.late !== late && <><s>{deliveries(was.late)}</s> </>}{deliveries(late)}</dd></div>
          <div className={mark("", was && was.orders !== orders.length)}><dt>Customer orders</dt><dd>{was && was.orders !== orders.length && <><s>{was.orders}</s> </>}{orders.length}</dd></div>
          <div className={mark(ovens.out.length ? "warn" : "", was && was.ovens !== ovens.available)}><dt>Available ovens</dt><dd>{was && was.ovens !== ovens.available && <><s>{was.ovens}/{ovens.total}</s> </>}{ovens.available}/{ovens.total}{ovens.out.length > 0 && <small>{ovens.out.join(", ")}</small>}</dd></div>
        </dl>
        {today && today.checks.length > 0 && <div className="notice"><strong>Please check this dough</strong><ul>{today.checks.map((c) => <li key={c}>{c}</li>)}</ul></div>}
        {late > 0 && (
          <div className="alert"><strong>Not everything fits</strong>
            <ul>{plan.problems.map((p, i) => <li key={i}>{describeProblem(p, orders)}.</li>)}</ul></div>
        )}
        <Gantt key={today ? "running" : "next"} plan={plan} orders={orders} now={today ? at! : undefined} moved={moved[today ? "running" : "next"]} />
        {today && <p className="assume">Bakers do not record start and finish times, so work before {clock(at!)} is assumed to have gone to plan.</p>}
        <TaskList plan={plan} />
        <details className="tasks"><summary>Orders ({orders.length})</summary>
          <ul className="orders">{[...orders].sort((a, b) => a.due - b.due).map((o) => (
            <li key={o.id}><strong>{clock(o.due)} {o.customer}</strong><span>{o.lines.map((l) => `${l.quantity} ${label(l.product).toLowerCase()}`).join(", ")}</span></li>
          ))}</ul></details>
      </section>

      <section className="chat" aria-label="Chat">
        <h2>Tell BatchFlow</h2>
        <div className="log" ref={log} aria-live="polite">
          {messages.map((m, i) => { const lines = m.undone ? [] : [...(m.saved ?? []), ...(m.suggestions ?? []).map((x) => suggestionStatus(x, state))]; return (
            <div key={i} className={`msg ${m.role}${m.error ? " error" : ""}`} dir="auto">
              <p>{m.text}</p>
              {lines.length > 0 && <ul dir="ltr">{lines.map((s, j) => <li key={j}>{s}</li>)}</ul>}
              {m.undone ? <p dir="ltr"><strong>Undone.</strong></p> : m.updates?.map((u) => <p key={u.day} dir="ltr"><strong>{u.title}</strong> {u.text}</p>)}
              {!m.undone && i === messages.length - 1 && (!!m.updates?.length || !!m.undo) && <div className="msg-actions" dir="ltr">
                {m.updates?.map((u) => <button key={u.day} onClick={() => open(u.day)}>{m.updates!.length > 1 ? (u.day === "running" ? "See today" : "See tomorrow") : "See the plan"}</button>)}
                {m.undo && m.undo === state.undo?.id && <button onClick={() => undo(m.undo!)} disabled={busy !== null}>{busy === "undo" ? "Undoing…" : "Undo"}</button>}
              </div>}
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
