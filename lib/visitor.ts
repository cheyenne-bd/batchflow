import { cookies } from "next/headers";

const NAME = "batchflow_visitor";
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

/** The random ID of this visitor's private bakery, or null before their first change. */
export async function visitorId(): Promise<string | null> {
  const id = (await cookies()).get(NAME)?.value;
  return id && UUID.test(id) ? id : null;
}
/** Only route handlers can call this. Lasts as long as an unchanged copy does. */
export async function rememberVisitor(id: string): Promise<void> {
  (await cookies()).set(NAME, id, { httpOnly: true, sameSite: "lax", secure: process.env.NODE_ENV === "production", path: "/", maxAge: 30 * 24 * 60 * 60 });
}
