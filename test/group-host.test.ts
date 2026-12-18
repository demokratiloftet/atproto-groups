import { test } from "node:test";
import assert from "node:assert/strict";
import { createGroupHost } from "../src/group-host.ts";
import type { Account } from "../src/groups.ts";

const HOST = "https://groups.example";
const riders = { did: "did:plc:riders", handle: "riders.groups.example" };
const hawks = { did: "did:plc:hawks", handle: "hawks.groups.example" };

/** A session, with a PDS that hands out service tokens. */
const account = {
  did: "did:plc:player",
  fetchHandler: async () => Response.json({ token: "service-token" }),
} as unknown as Account;

/** Nothing here should be read from a member's server. */
const publicFetch = () => assert.fail("asked a member's server");

test("gives the groups someone is in, each ready to read", async (t) => {
  t.mock.method(globalThis, "fetch", async (input: URL) =>
    input.pathname.endsWith("describeServer")
      ? Response.json({ did: "did:web:groups.example" })
      : Response.json({
          groups: [{ ...riders, displayName: "Riders" }, hawks],
        }),
  );
  const host = createGroupHost({ url: HOST }, publicFetch);
  const groups = await host.groupsOf(account);
  assert.deepEqual(
    groups.map(({ did, handle, name }) => ({ did, handle, name })),
    [
      { ...riders, name: "Riders" },
      { ...hawks, name: undefined },
    ],
  );
  // Each reads its own group.
  for (const group of groups) {
    assert.equal((await group.locate()).did, group.did);
  }
  // The next time, the groups are the same ones, with what they remember.
  const again = await host.groupsOf(account);
  assert.equal(
    (await again[0]!.locate()).didResolver,
    (await groups[0]!.locate()).didResolver,
  );
});
