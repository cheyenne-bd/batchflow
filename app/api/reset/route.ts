import { resetState } from "@/lib/store";
export async function POST() {
  try {
    return Response.json({ state: await resetState() });
  } catch (e) {
    console.error(e);
    return Response.json({ error: "The demo could not be reset. Please try again." }, { status: 500 });
  }
}
