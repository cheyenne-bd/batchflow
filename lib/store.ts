import { createHmac, randomUUID } from "node:crypto";
import { createClient } from "@supabase/supabase-js";
import { createSeedState, planningDate, startDay, upgrade, type State } from "./state";
import { rememberVisitor, visitorId } from "./visitor";

const MAX_BAKERIES = 1000; // keeps the database small even if someone creates copies on purpose

type Verdict = "ok" | "visitor_limit" | "budget";
interface Row { version: number; state: State }
/** One bakery per visitor. Usage counts are shared, because they protect the total budget. */
interface Store {
  read(id: string): Promise<Row | null>;
  /** Saves only if nothing else was saved since `version` was read (0 = nothing stored yet). */
  write(id: string, version: number, state: State): Promise<boolean>;
  remove(id: string): Promise<void>;
  reserve(day: string, visitor: string, limit: number, cost: number, budget: number): Promise<Verdict>;
  settle(day: string, difference: number): Promise<void>;
}

function supabaseStore(url: string, key: string): Store {
  const db = createClient(url, key, { auth: { persistSession: false } });
  const check = (error: { message: string } | null) => { if (error) throw new Error(`Database: ${error.message}`); };
  return {
    async read(id) {
      const { data, error } = await db.from("bakeries").select("version, state").eq("id", id).maybeSingle();
      check(error);
      return data as Row | null;
    },
    async write(id, version, state) {
      if (version === 0) {
        const { data, error } = await db.rpc("create_bakery", { p_id: id, p_state: state, p_max: MAX_BAKERIES });
        check(error);
        return data === true;
      }
      const { data, error } = await db.from("bakeries").update({ version: version + 1, state, updated_at: new Date().toISOString() }).eq("id", id).eq("version", version).select("version");
      check(error);
      return (data?.length ?? 0) === 1;
    },
    async remove(id) {
      const { error } = await db.from("bakeries").delete().eq("id", id);
      check(error);
    },
    async reserve(day, visitor, limit, cost, budget) {
      const { data, error } = await db.rpc("reserve_usage", { p_day: day, p_visitor: visitor, p_limit: limit, p_cost: cost, p_budget: budget });
      check(error);
      return data as Verdict;
    },
    async settle(day, difference) {
      const { error } = await db.rpc("settle_usage", { p_day: day, p_difference: difference });
      check(error);
    },
  };
}

/** For local development: data lives in this process only. */
function memoryStore(): Store {
  const rows = new Map<string, Row>();
  const counts = new Map<string, number>();
  const spent = new Map<string, number>();
  return {
    async read(id) { return structuredClone(rows.get(id) ?? null); },
    async write(id, version, state) {
      if ((rows.get(id)?.version ?? 0) !== version) return false;
      rows.set(id, structuredClone({ version: version + 1, state }));
      return true;
    },
    async remove(id) { rows.delete(id); },
    async reserve(day, visitor, limit, cost, budget) {
      const k = `${day}:${visitor}`;
      if ((counts.get(k) ?? 0) >= limit) return "visitor_limit";
      if ((spent.get(day) ?? 0) + cost > budget) return "budget";
      counts.set(k, (counts.get(k) ?? 0) + 1);
      spent.set(day, (spent.get(day) ?? 0) + cost);
      return "ok";
    },
    async settle(day, difference) { spent.set(day, (spent.get(day) ?? 0) + difference); },
  };
}

const shared = globalThis as typeof globalThis & { batchflowStore?: Store };
function store(): Store {
  if (shared.batchflowStore) return shared.batchflowStore;
  const url = process.env.SUPABASE_URL;
  const key = process.env.SUPABASE_SECRET_KEY;
  if (url && key) return (shared.batchflowStore = supabaseStore(url, key));
  if (process.env.NODE_ENV === "production" && process.env.ALLOW_MEMORY_STORE !== "1") {
    throw new Error("SUPABASE_URL and SUPABASE_SECRET_KEY are required in production");
  }
  return (shared.batchflowStore = memoryStore());
}

/** A visitor without a stored copy sees the sample data. A stored copy moves on to the next production day and keeps what it learned. */
function current(row: Row | null): State {
  const date = planningDate();
  if (!row) return createSeedState(date);
  try {
    const state = upgrade(row.state);
    return state.productionDate === date ? state : startDay(state, date);
  } catch (e) { // never lock a visitor out of the demo
    console.error("Could not start a new day", e);
    return createSeedState(date);
  }
}

/** Only reads. Nothing is stored until the visitor changes something, so crawlers leave no copies behind. */
export async function loadState(): Promise<State> {
  const id = await visitorId();
  return current(id ? await store().read(id) : null);
}
/** Reads this visitor's bakery, changes it and saves it. Retries when another tab saved first. */
export async function mutate<T>(change: (s: State) => { state: State; result: T }): Promise<{ state: State; result: T }> {
  const id = (await visitorId()) ?? randomUUID();
  for (let attempt = 0; attempt < 6; attempt++) {
    const row = await store().read(id);
    const before = current(row);
    const out = change(before);
    if (out.state === before) return out;
    if (await store().write(id, row?.version ?? 0, out.state)) {
      await rememberVisitor(id);
      return out;
    }
  }
  throw new Error("Too many changes at once. Please try again.");
}
export async function resetState(): Promise<State> {
  const id = await visitorId();
  if (id) await store().remove(id);
  return current(null);
}

const number = (name: string, fallback: number) => {
  const n = Number(process.env[name]);
  return process.env[name] && Number.isFinite(n) && n >= 0 ? n : fallback;
};
/** Vercel sets x-forwarded-for itself, so visitors cannot choose this value. */
export const visitorIp = (req: Request) => req.headers.get("x-forwarded-for")?.split(",")[0].trim() || "unknown";
/** Messages and voice recordings are counted separately, because one spoken message uses both. */
export async function reserveUsage(ip: string, cost: number, kind: "message" | "voice" = "message"): Promise<{ verdict: Verdict; settle(actual: number): Promise<void> }> {
  const day = new Date().toISOString().slice(0, 10);
  // Addresses are never stored, only a keyed hash that changes daily.
  const visitor = createHmac("sha256", process.env.SUPABASE_SECRET_KEY ?? "local").update(`${day}:${kind === "voice" ? "voice:" : ""}${ip}`).digest("hex").slice(0, 32);
  const verdict = await store().reserve(day, visitor, number("DAILY_MESSAGES_PER_VISITOR", 20), cost, number("DAILY_BUDGET_USD", 1));
  return { verdict, settle: (actual) => store().settle(day, actual - cost) };
}
