import { createHmac } from "node:crypto";
import { createClient } from "@supabase/supabase-js";
import { createSeedState, tomorrow, type State } from "./state";

type Verdict = "ok" | "visitor_limit" | "budget";
interface Store {
  read(): Promise<{ version: number; state: State } | null>;
  /** Saves only if nobody else saved since `version` was read (0 = nothing stored yet). */
  write(version: number, state: State): Promise<boolean>;
  reserve(day: string, visitor: string, limit: number, cost: number, budget: number): Promise<Verdict>;
  settle(day: string, difference: number): Promise<void>;
}

function supabaseStore(url: string, key: string): Store {
  const db = createClient(url, key, { auth: { persistSession: false } });
  const check = (error: { message: string } | null) => { if (error) throw new Error(`Database: ${error.message}`); };
  return {
    async read() {
      const { data, error } = await db.from("bakery_state").select("version, state").eq("id", 1).maybeSingle();
      check(error);
      return data as { version: number; state: State } | null;
    },
    async write(version, state) {
      if (version === 0) {
        const { error } = await db.from("bakery_state").insert({ id: 1, version: 1, state });
        if (error?.code === "23505") return false;
        check(error);
        return true;
      }
      const { data, error } = await db.from("bakery_state").update({ version: version + 1, state }).eq("id", 1).eq("version", version).select("version");
      check(error);
      return (data?.length ?? 0) === 1;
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
  let row: { version: number; state: State } | null = null;
  const counts = new Map<string, number>();
  const spent = new Map<string, number>();
  return {
    async read() { return row && structuredClone(row); },
    async write(version, state) {
      if ((row?.version ?? 0) !== version) return false;
      row = structuredClone({ version: version + 1, state });
      return true;
    },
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

/** Reads the shared bakery, changes it and saves it. Retries when another visitor saved first. */
export async function mutate<T>(change: (s: State) => { state: State; result: T }): Promise<{ state: State; result: T }> {
  for (let attempt = 0; attempt < 6; attempt++) {
    const row = await store().read();
    // A new production day starts from the sample data, which is the nightly reset.
    const fresh = row && row.state.productionDate === tomorrow() ? row.state : createSeedState(tomorrow());
    const out = change(fresh);
    if (out.state === row?.state || (await store().write(row?.version ?? 0, out.state))) return out;
  }
  throw new Error("The demo is busy. Please try again.");
}
export async function loadState(): Promise<State> { return (await mutate((state) => ({ state, result: null }))).state; }
export async function resetState(): Promise<State> { return (await mutate(() => ({ state: createSeedState(tomorrow()), result: null }))).state; }

const number = (name: string, fallback: number) => {
  const n = Number(process.env[name]);
  return process.env[name] && Number.isFinite(n) && n >= 0 ? n : fallback;
};
export async function reserveUsage(ip: string, cost: number): Promise<{ verdict: Verdict; settle(actual: number): Promise<void> }> {
  const day = new Date().toISOString().slice(0, 10);
  // Addresses are never stored, only a keyed hash that changes daily.
  const visitor = createHmac("sha256", process.env.SUPABASE_SECRET_KEY ?? "local").update(`${day}:${ip}`).digest("hex").slice(0, 32);
  const verdict = await store().reserve(day, visitor, number("DAILY_MESSAGES_PER_VISITOR", 20), cost, number("DAILY_BUDGET_USD", 1));
  return { verdict, settle: (actual) => store().settle(day, actual - cost) };
}
