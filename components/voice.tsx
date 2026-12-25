"use client";
import { useEffect, useRef, useState } from "react";

const FORMATS = ["audio/webm;codecs=opus", "audio/mp4", "audio/ogg;codecs=opus"];
const MAX_SECONDS = 60;
const BARS = 24;
type Phase = "idle" | "starting" | "recording" | "working" | "failed";
type Then = "send" | "edit";

function problem(e: unknown): string {
  const name = (e as DOMException)?.name;
  if (name === "NotAllowedError") return "The microphone is blocked. Allow it for this site in your browser settings, or type instead.";
  if (name === "NotFoundError") return "No microphone was found. Please type instead.";
  return "The microphone could not be started. Please try again or type instead.";
}

/** Records one voice message and hands over its text. Used in place of Send while the text box is empty. */
export function useVoice(onText: (text: string, then: Then) => void) {
  const [phase, setPhase] = useState<Phase>("idle");
  const [error, setError] = useState<string | null>(null);
  const [seconds, setSeconds] = useState(0);
  const [levels, setLevels] = useState<number[]>([]);
  const [supported, setSupported] = useState(false);
  const live = useRef<{ recorder: MediaRecorder; close(): void } | null>(null);
  const attempt = useRef(0); // a cancelled start or upload must not come back later
  const failed = useRef<{ blob: Blob; then: Then } | null>(null);
  const deliver = useRef(onText);
  useEffect(() => { deliver.current = onText; });
  useEffect(() => {
    setSupported(typeof MediaRecorder !== "undefined" && !!navigator.mediaDevices?.getUserMedia && FORMATS.some((f) => MediaRecorder.isTypeSupported(f)));
    return () => { attempt.current++; live.current?.close(); };
  }, []);

  async function upload(blob: Blob, then: Then) {
    const mine = ++attempt.current;
    setPhase("working"); setError(null);
    try {
      const res = await fetch("/api/transcribe", { method: "POST", headers: { "content-type": blob.type }, body: blob });
      const data = await res.json().catch(() => ({}));
      if (mine !== attempt.current) return;
      if (!res.ok) throw new Error(data.error ?? "The recording could not be turned into text.");
      setPhase("idle");
      if (data.text) deliver.current(data.text, then);
      else setError("I did not hear any words. Please try again.");
    } catch (e) {
      if (mine !== attempt.current) return;
      failed.current = { blob, then };
      setError(e instanceof TypeError ? "No connection." : (e as Error).message);
      setPhase("failed");
    }
  }

  async function start() {
    const mine = ++attempt.current;
    setPhase("starting"); setError(null); setSeconds(0); setLevels([]);
    let stream: MediaStream | undefined;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } });
      if (mine !== attempt.current) { stream.getTracks().forEach((t) => t.stop()); return; }
      const recorder = new MediaRecorder(stream, { mimeType: FORMATS.find((f) => MediaRecorder.isTypeSupported(f)), audioBitsPerSecond: 32_000 });
      const context = new AudioContext();
      const analyser = context.createAnalyser();
      analyser.fftSize = 512;
      context.createMediaStreamSource(stream).connect(analyser);
      const wave = new Uint8Array(analyser.fftSize);
      const began = performance.now();
      const timer = setInterval(() => {
        analyser.getByteTimeDomainData(wave);
        const loud = Math.sqrt(wave.reduce((n, v) => n + ((v - 128) / 128) ** 2, 0) / wave.length);
        setLevels((l) => [...l, Math.min(1, loud * 5)].slice(-BARS));
        const passed = (performance.now() - began) / 1000;
        setSeconds(Math.floor(passed));
        if (passed >= MAX_SECONDS) finish("edit");
      }, 100);
      const tracks = stream.getTracks();
      live.current = { recorder, close() { clearInterval(timer); if (recorder.state !== "inactive") recorder.stop(); tracks.forEach((t) => t.stop()); void context.close(); live.current = null; } };
      recorder.start();
      setPhase("recording");
    } catch (e) {
      stream?.getTracks().forEach((t) => t.stop());
      if (mine !== attempt.current) return;
      setError(problem(e)); setPhase("idle");
    }
  }
  function finish(then: Then) {
    const now = live.current;
    if (!now) return;
    now.recorder.ondataavailable = (e) => { void upload(new Blob([e.data], { type: now.recorder.mimeType }), then); };
    setPhase("working");
    now.close();
  }
  function cancel() {
    attempt.current++;
    live.current?.close();
    failed.current = null;
    setPhase("idle"); setError(null);
  }
  const retry = () => { if (failed.current) void upload(failed.current.blob, failed.current.then); };
  return { phase, error, seconds, levels, supported, start, finish, cancel, retry };
}

const Icon = ({ d }: { d: string }) => <svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={d} /></svg>;
export const MicIcon = () => <Icon d="M12 3a3 3 0 0 0-3 3v5a3 3 0 0 0 6 0V6a3 3 0 0 0-3-3ZM5.5 11a6.5 6.5 0 0 0 13 0M12 17.5V21" />;

export function VoiceBar({ voice: v }: { voice: ReturnType<typeof useVoice> }) {
  const time = `${Math.floor(v.seconds / 60)}:${String(v.seconds % 60).padStart(2, "0")}`;
  return (
    <div className="voice" role="group" aria-label="Voice message">
      <button type="button" className="round" onClick={v.cancel} aria-label="Cancel voice message"><Icon d="M6 6l12 12M18 6 6 18" /></button>
      {v.phase === "recording" ? <>
        <div className="wave" aria-hidden="true">{Array.from({ length: BARS }, (_, i) => <i key={i} style={{ height: `${8 + 92 * (v.levels[i - BARS + v.levels.length] ?? 0)}%` }} />)}</div>
        <span className="time" role="timer">{time}</span>
        <button type="button" className="round" onClick={() => v.finish("edit")} aria-label="Turn into text to check first"><Icon d="M5 12.5l4.5 4.5L19 7.5" /></button>
        <button type="button" className="round go" autoFocus onClick={() => v.finish("send")} aria-label="Send voice message"><Icon d="M12 19V5M5.5 11.5 12 5l6.5 6.5" /></button>
      </> : v.phase === "failed" ? <><span className="state" />
        <button type="button" className="primary" onClick={v.retry}>Try again</button></>
        : <span className="state" role="status">{v.phase === "starting" ? "Allow the microphone to start" : "Writing down what you said…"}</span>}
    </div>
  );
}
