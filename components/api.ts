import type { Outcome, State, Suggestion } from "@/lib/state";
export interface Answer { state: State; reply?: string; saved?: string[]; suggestions?: Suggestion[]; updates?: Outcome["updates"]; undo?: string }
export async function post(url: string, body?: unknown): Promise<Answer> {
  let res: Response;
  try {
    res = await fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body ?? {}) });
  } catch { throw new Error("No connection. Please try again."); }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error ?? "Something went wrong. Please try again.");
  return data;
}
export const longDate = (d: string) => new Date(`${d}T12:00:00Z`).toLocaleDateString("en-US", { weekday: "long", month: "long", day: "numeric", timeZone: "UTC" });
