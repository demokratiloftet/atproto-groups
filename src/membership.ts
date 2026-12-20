// Asking to join a group, and letting people in and out of it. A person asks
// as themselves. Letting in and out is done as the group, by someone whose role
// in it allows that: the group host checks, not this library.

import { createHash, generateKeyPairSync, randomUUID, sign } from "node:crypto";
import { l } from "@atproto/lex-schema";
import type { Account } from "./groups.ts";
import { accepted, answer, authorize } from "./host-request.ts";

const REQUEST_JOIN = "org.atgrp.requestJoin";
const GET_GROUP_AUTH = "org.atgrp.internal.getGroupAuth";
const MEMBERSHIP = "org.atgrp.membership";
/** The role that every member of a group has. */
const MEMBER_ROLE = "member";

/** `pending` until someone lets them in. */
export type JoinStatus = "pending" | "admitted";

const joinAnswer = l.object({ status: l.enum(["pending", "admitted"]) });
const groupAuth = l.object({ accessJwt: l.string() });

/**
 * Asks for whoever `account` is signed in as to join `group`, a DID. Safe to
 * repeat: someone waiting keeps waiting, and a member stays one.
 */
export async function requestJoin(
  host: string,
  account: Account,
  group: string,
  fetch: typeof globalThis.fetch = globalThis.fetch,
): Promise<JoinStatus> {
  const { status } = await answer(
    await fetch(new URL(`/xrpc/${REQUEST_JOIN}`, host), {
      method: "POST",
      headers: {
        ...(await authorize(host, account, REQUEST_JOIN, fetch)),
        "content-type": "application/json",
      },
      body: JSON.stringify({ group }),
    }),
    joinAnswer,
    "Asking to join",
  );
  return status;
}

/** Writes or deletes a membership as `group`, for `account`. */
async function changeMembership(
  host: string,
  account: Account,
  group: string,
  method: string,
  input: object,
  what: string,
  fetch: typeof globalThis.fetch,
): Promise<void> {
  const space = `at:space/${group}/org.atgrp.members/self`;
  const post = provenPost(host, fetch);
  const { accessJwt } = await answer(
    await post(
      GET_GROUP_AUTH,
      { group, space },
      await authorize(host, account, GET_GROUP_AUTH, fetch),
    ),
    groupAuth,
    "Getting access to the group",
  );
  try {
    const res = await post(
      method,
      { repo: group, space, collection: MEMBERSHIP, ...input },
      { authorization: `DPoP ${accessJwt}` },
      accessJwt,
    );
    await accepted(res, what);
  } finally {
    // Done with. Should this fail, the token still runs out by itself, and is
    // no use without the key, which is only ever held here.
    await fetch(new URL("/oauth/revoke", host), {
      method: "POST",
      body: new URLSearchParams({ token: accessJwt }),
    }).catch(() => undefined);
  }
}

/**
 * Lets `member`, who has asked to join, into `group` with `roles`, as someone
 * whose own role lets them give those. Every member gets the role `member`, so
 * it can be left out.
 */
export const admitMember = (
  host: string,
  account: Account,
  group: string,
  member: string,
  roles: string[],
  fetch: typeof globalThis.fetch = globalThis.fetch,
): Promise<void> =>
  changeMembership(
    host,
    account,
    group,
    "com.atproto.space.createRecord",
    {
      rkey: member,
      record: {
        $type: MEMBERSHIP,
        roles: [...new Set([MEMBER_ROLE, ...roles])],
        createdAt: l.currentDatetimeString(),
      },
    },
    "Letting a member in",
    fetch,
  );

/** Puts `member` out of `group`. They can ask to join again. */
export const removeMember = (
  host: string,
  account: Account,
  group: string,
  member: string,
  fetch: typeof globalThis.fetch = globalThis.fetch,
): Promise<void> =>
  changeMembership(
    host,
    account,
    group,
    "com.atproto.space.deleteRecord",
    { rkey: member },
    "Removing a member",
    fetch,
  );

const base64url = (data: string | Uint8Array) =>
  Buffer.from(data).toString("base64url");

/**
 * POSTs to the group host with DPoP proofs (RFC 9449) from a key made for the
 * occasion. A group's token only works along with the key it was asked for with.
 */
function provenPost(host: string, fetch: typeof globalThis.fetch) {
  const { publicKey, privateKey } = generateKeyPairSync("ec", {
    namedCurve: "P-256",
  });
  const jwk = publicKey.export({ format: "jwk" });
  let nonce: string | undefined;

  function proof(url: URL, token?: string) {
    const body = [
      { typ: "dpop+jwt", alg: "ES256", jwk },
      {
        jti: randomUUID(),
        htm: "POST",
        htu: url.href,
        iat: Math.floor(Date.now() / 1000),
        nonce,
        ath: token && createHash("sha256").update(token).digest("base64url"),
      },
    ]
      .map((part) => base64url(JSON.stringify(part)))
      .join(".");
    const signature = sign("sha256", Buffer.from(body), {
      key: privateKey,
      dsaEncoding: "ieee-p1363",
    });
    return `${body}.${base64url(signature)}`;
  }

  return async (
    method: string,
    input: object,
    headers: Record<string, string>,
    token?: string,
  ): Promise<Response> => {
    const url = new URL(`/xrpc/${method}`, host);
    const send = async () => {
      const res = await fetch(url, {
        method: "POST",
        headers: {
          ...headers,
          "content-type": "application/json",
          dpop: proof(url, token),
        },
        body: JSON.stringify(input),
      });
      nonce = res.headers.get("dpop-nonce") ?? nonce;
      return res;
    };
    const res = await send();
    // The host may want its own nonce in the proof, which it has now given.
    return res.headers.get("www-authenticate")?.includes("use_dpop_nonce")
      ? send()
      : res;
  };
}
