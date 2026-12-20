import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { createHash, createPublicKey, verify } from "node:crypto";
import { createGroupHost } from "../src/group-host.ts";
import type { Account } from "../src/groups.ts";

const HOST = "https://groups.example";
const GROUP = "did:plc:group";
const PLAYER = "did:plc:player";
const SPACE = `at:space/${GROUP}/org.atgrp.members/self`;
const TOKEN = "group-token";

/** A session, with a PDS that hands out service tokens naming their method. */
const account = {
  did: "did:plc:service",
  fetchHandler: async (path: string) => {
    const params = new URL(path, "https://pds.example").searchParams;
    assert.equal(params.get("aud"), "did:web:groups.example");
    return Response.json({ token: `for ${params.get("lxm")}` });
  },
} as unknown as Account;

const decoded = (part: string) =>
  JSON.parse(Buffer.from(part, "base64url").toString());

/** Checks a DPoP proof as a host does, and gives its key and its nonce. */
function checkProof(proof: string, url: URL, token?: string) {
  const [header, claims, signature] = proof.split(".") as [
    string,
    string,
    string,
  ];
  const { typ, jwk } = decoded(header);
  assert.equal(typ, "dpop+jwt");
  assert.equal(jwk.d, undefined, "sent the private key");
  assert.ok(
    verify(
      "sha256",
      Buffer.from(`${header}.${claims}`),
      {
        key: createPublicKey({ key: jwk, format: "jwk" }),
        dsaEncoding: "ieee-p1363",
      },
      Buffer.from(signature, "base64url"),
    ),
  );
  const { htm, htu, ath, nonce } = decoded(claims);
  assert.equal(htm, "POST");
  assert.equal(htu, url.href);
  assert.equal(
    ath,
    token && createHash("sha256").update(token).digest("base64url"),
  );
  return { key: jwk.x as string, nonce: nonce as string | undefined };
}

/** A group host that answers calls that aren't about logging in with `reply`. */
function groupHost(
  t: TestContext,
  reply: () => Response,
  { wantsNonce = false } = {},
) {
  const calls: { method: string; body: unknown }[] = [];
  const revoked: (string | null)[] = [];
  let key: string | undefined;
  t.mock.method(
    globalThis,
    "fetch",
    async (url: URL, init: RequestInit = {}) => {
      assert.equal(url.origin, HOST);
      if (url.pathname === "/oauth/revoke") {
        revoked.push((init.body as URLSearchParams).get("token"));
        return new Response();
      }
      const method = url.pathname.replace("/xrpc/", "");
      if (method === "com.atproto.server.describeServer") {
        return Response.json({ did: "did:web:groups.example" });
      }
      const headers = new Headers(init.headers);
      const body = JSON.parse(init.body as string);
      const authorization = headers.get("authorization");
      if (method === "org.atgrp.requestJoin") {
        assert.equal(authorization, `Bearer for ${method}`);
        calls.push({ method, body });
        return reply();
      }
      const gettingToken = method === "org.atgrp.internal.getGroupAuth";
      const proof = checkProof(
        headers.get("dpop")!,
        url,
        gettingToken ? undefined : TOKEN,
      );
      if (wantsNonce && proof.nonce !== "nonce") {
        return new Response(null, {
          status: 401,
          headers: {
            "dpop-nonce": "nonce",
            "www-authenticate": 'DPoP error="use_dpop_nonce"',
          },
        });
      }
      if (gettingToken) {
        assert.equal(authorization, `Bearer for ${method}`);
        assert.deepEqual(body, { group: GROUP, space: SPACE });
        key = proof.key;
        return Response.json({ accessJwt: TOKEN });
      }
      assert.equal(authorization, `DPoP ${TOKEN}`);
      assert.equal(proof.key, key, "used another key than the token's");
      calls.push({ method, body });
      return reply();
    },
  );
  const host = createGroupHost({ url: HOST }, () =>
    assert.fail("asked a member's server"),
  );
  return { host, calls, revoked };
}

const refused = (error: string) => () =>
  Response.json({ error }, { status: 400 });

test("asks to join, and says whether that let them in", async (t) => {
  const { host, calls } = groupHost(t, () =>
    Response.json({ status: "pending", request: {} }),
  );
  assert.equal(await host.requestJoin(account, GROUP), "pending");
  assert.deepEqual(calls, [
    { method: "org.atgrp.requestJoin", body: { group: GROUP } },
  ]);
});

test("lets a member in as the group, with the member role", async (t) => {
  const { host, calls, revoked } = groupHost(t, () => Response.json({}));
  await host.admitMember(account, GROUP, PLAYER, ["player", "member"]);
  assert.equal(calls.length, 1);
  const { method, body } = calls[0] as {
    method: string;
    body: { record: { createdAt: string } };
  };
  assert.equal(method, "com.atproto.space.createRecord");
  const { createdAt } = body.record;
  assert.ok(Date.parse(createdAt));
  assert.deepEqual(body, {
    repo: GROUP,
    space: SPACE,
    collection: "org.atgrp.membership",
    rkey: PLAYER,
    record: {
      $type: "org.atgrp.membership",
      roles: ["member", "player"],
      createdAt,
    },
  });
  assert.deepEqual(revoked, [TOKEN]);
});

test("removes a member as the group", async (t) => {
  const { host, calls, revoked } = groupHost(t, () => Response.json({}));
  await host.removeMember(account, GROUP, PLAYER);
  assert.deepEqual(calls, [
    {
      method: "com.atproto.space.deleteRecord",
      body: {
        repo: GROUP,
        space: SPACE,
        collection: "org.atgrp.membership",
        rkey: PLAYER,
      },
    },
  ]);
  assert.deepEqual(revoked, [TOKEN]);
});

test("sends the host's nonce when it asks for one", async (t) => {
  const { host, calls } = groupHost(t, () => Response.json({}), {
    wantsNonce: true,
  });
  await host.removeMember(account, GROUP, PLAYER);
  assert.equal(calls.length, 1);
});

test("says why the host refused, and still gives up the token", async (t) => {
  const { host, revoked } = groupHost(t, refused("NotAssignable"));
  await assert.rejects(
    host.admitMember(account, GROUP, PLAYER, ["admin"]),
    /Letting a member in failed: 400 NotAssignable/,
  );
  assert.deepEqual(revoked, [TOKEN]);
});
