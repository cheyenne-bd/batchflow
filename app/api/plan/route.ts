import { replan } from "@/lib/state";
import { mutate } from "@/lib/store";
export async function POST() {
  try {
    return Response.json({ state: (await mutate((s) => ({ state: replan(s), result: null }))).state });
  } catch (e) {
    console.error(e);
    return Response.json({ error: "The plan could not be updated. The current plan is unchanged." }, { status: 500 });
  }
}
