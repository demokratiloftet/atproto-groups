// Asks a group host for things on behalf of someone signed in, with service
// tokens from their own PDS.

import { Client } from "@atproto/lex-client";
import { l } from "@atproto/lex-schema";
import type { Account } from "./groups.ts";

const serverDescription = l.object({ did: l.string({ format: "did" }) });
const serviceToken = l.object({ token: l.string() });
const refusal = l.object({ error: l.string() });

/** An answer of the shape `schema` describes, in `res`. */
export async function answer<T>(
  res: Response,
  schema: {
    safeParse(input: unknown): { success: true; value: T } | { success: false };
  },
  what: string,
): Promise<T> {
  await accepted(res, what);
  const parsed = schema.safeParse(await res.json());
  if (!parsed.success) throw new Error(`${what} gave an unexpected answer`);
  return parsed.value;
}

/** Throws unless `res` is a success, naming the reason if it gives one. */
export async function accepted(res: Response, what: string): Promise<void> {
  if (res.ok) return;
  const body = refusal.safeParse(await res.json().catch(() => undefined));
  const reason = body.success ? ` ${body.value.error}` : "";
  throw new Error(`${what} failed: ${res.status}${reason}`);
}

/**
 * The header that shows the group host at `host` who `account` is. It holds
 * for calls to `method` only.
 */
export async function authorize(
  host: string,
  account: Account,
  method: string,
  fetch: typeof globalThis.fetch,
): Promise<{ authorization: string }> {
  const { did } = await answer(
    await fetch(new URL("/xrpc/com.atproto.server.describeServer", host)),
    serverDescription,
    "Describing the group host",
  );
  const auth = new URLSearchParams({ aud: did, lxm: method });
  const { token } = await answer(
    await new Client(account).agent.fetchHandler(
      `/xrpc/com.atproto.server.getServiceAuth?${auth}`,
      { method: "GET" },
    ),
    serviceToken,
    "Getting a service token",
  );
  return { authorization: `Bearer ${token}` };
}
