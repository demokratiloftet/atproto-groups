import { test } from "node:test";
import assert from "node:assert/strict";
import {
  type Account,
  GROUP_SCOPE,
  groupsOf,
  membersOf,
} from "../src/groups.ts";

const GROUP = "did:plc:group";
const COACH = "did:plc:coach";
const PLAYER = "did:plc:player";

type Records = Parameters<typeof membersOf>[1];

const record = (
  repo: string,
  collection: string,
  rkey: string,
  value: object,
) => ({ valid: true, repo, collection, rkey, record: value });

const adminRole = (repo: string, rkey = "admin") =>
  record(repo, "org.atgrp.role", rkey, {
    displayName: "Admin",
  });
const playerRole = record(GROUP, "org.atgrp.role", "member", {
  displayName: "Member",
});
const membership = (repo: string, did: string, roles: string[]) =>
  record(repo, "org.atgrp.membership", did, {
    roles,
    createdAt: "2026-12-01T00:00:00.000Z",
  });
const takedown = (repo: string, uri: string, exp?: string) =>
  record(repo, "com.atproto.label.record", "3kabc", {
    uri,
    val: "!takedown",
    cts: "2026-12-01T00:00:00.000Z",
    exp,
  });

const team = [
  adminRole(GROUP),
  playerRole,
  membership(GROUP, COACH, ["admin"]),
  membership(GROUP, PLAYER, ["member"]),
];
const read = (records: object[]) => membersOf(GROUP, records as Records);

test("lists members with their roles and confirmations", async () => {
  const found = await read([
    ...team,
    record(PLAYER, "org.atgrp.confirmation", "self", {}),
  ]);
  assert.deepEqual(found, [
    {
      did: COACH,
      roles: ["Admin"],
      roleKeys: ["admin"],
      confirmed: false,
    },
    {
      did: PLAYER,
      roles: ["Member"],
      roleKeys: ["member"],
      confirmed: true,
    },
  ]);
});

test("a member can't make themselves an admin", async () => {
  const found = await read([
    ...team,
    membership(PLAYER, PLAYER, ["admin"]),
    adminRole(PLAYER, "member"),
  ]);
  const player = found.find((m) => m.did === PLAYER);
  assert.deepEqual(player?.roleKeys, ["member"]);
  assert.deepEqual(player?.roles, ["Member"]);
});

test("a member can't add anyone, or take anyone down", async () => {
  const found = await read([
    ...team,
    membership(PLAYER, "did:plc:stranger", ["member"]),
    takedown(PLAYER, COACH),
  ]);
  assert.deepEqual(
    found.map((m) => m.did),
    [COACH, PLAYER],
  );
});

test("a member the group takes down isn't a member, until it lapses", async () => {
  const gone = await read([...team, takedown(GROUP, PLAYER)]);
  assert.deepEqual(
    gone.map((m) => m.did),
    [COACH],
  );
  const lapsed = await read([
    ...team,
    takedown(GROUP, PLAYER, "2020-01-01T00:00:00.000Z"),
  ]);
  assert.equal(lapsed.length, 2);
});

test("records that don't match their lexicon are ignored", async () => {
  const found = await read([
    ...team,
    { ...membership(GROUP, "did:plc:stranger", []), valid: false },
  ]);
  assert.equal(found.length, 2);
});

test("asks only to read the records it uses in groups' two spaces", () => {
  assert.equal(
    GROUP_SCOPE,
    "space:org.atgrp.meta?authority=*&skey=self" +
      "&collection=org.atgrp.about&action=read " +
      "space:org.atgrp.members?authority=*&skey=self" +
      "&collection=org.atgrp.role&collection=org.atgrp.membership" +
      "&collection=org.atgrp.confirmation&collection=com.atproto.label.record" +
      "&action=read",
  );
});

// groupsOf: a fake session with the player's PDS, and a fake group host.
const HOST = "https://groups.example";
const HOST_DID = "did:web:groups.example";
const RIDERS = {
  did: "did:plc:riders",
  handle: "riders.groups.example",
  displayName: "Riders",
};

/** A session that hands out `token` for service auth, and what it was asked. */
function session(did: string | undefined, token = "service-token") {
  const asked: string[] = [];
  const account = {
    did,
    fetchHandler: async (path: string) => {
      asked.push(path);
      return Response.json({ token });
    },
  } as unknown as Account;
  return { account, asked };
}

/** A group host that answers with `groups`, and what it was asked. */
function groupHost(groups: unknown) {
  const asked: { url: URL; authorization: string | null }[] = [];
  const fetch = async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(input instanceof Request ? input.url : input);
    asked.push({
      url,
      authorization: new Headers(init?.headers).get("authorization"),
    });
    if (url.pathname === "/xrpc/com.atproto.server.describeServer") {
      return Response.json({ did: HOST_DID });
    }
    return Response.json({ groups });
  };
  return { fetch: fetch as typeof globalThis.fetch, asked };
}

test("lists the groups of whoever is signed in", async () => {
  const { account, asked: pds } = session(PLAYER);
  const host = groupHost([RIDERS]);
  const groups = await groupsOf(HOST, account, host.fetch);
  assert.deepEqual(groups, [
    { did: RIDERS.did, handle: RIDERS.handle, name: "Riders" },
  ]);
  // The token is for this host and this one method.
  const auth = new URL(pds[0]!, "https://pds.example").searchParams;
  assert.equal(auth.get("aud"), HOST_DID);
  assert.equal(auth.get("lxm"), "org.atgrp.internal.getActorGroups");
  // Asked with that token, about the user themself.
  const list = host.asked.at(-1)!;
  assert.equal(list.url.searchParams.get("actor"), PLAYER);
  assert.equal(list.authorization, "Bearer service-token");
});

test("lists no groups for someone in none", async () => {
  const { account } = session(PLAYER);
  assert.deepEqual(await groupsOf(HOST, account, groupHost([]).fetch), []);
});

test("refuses an answer of the wrong shape", async () => {
  const { account } = session(PLAYER);
  const host = groupHost([{ did: "not a did", handle: RIDERS.handle }]);
  await assert.rejects(groupsOf(HOST, account, host.fetch), /unexpected/);
});

test("needs someone signed in", async () => {
  const { account } = session(undefined);
  await assert.rejects(groupsOf(HOST, account, groupHost([]).fetch), TypeError);
});
