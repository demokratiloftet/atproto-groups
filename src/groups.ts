// Reads an Atmosphere Groups group (org.atgrp) on its group host: its profile
// and its members. Read as the person signed in, so it is the group host that
// decides who sees the group, not just this app.

import { createDidResolver } from "@atproto-labs/did-resolver";
import { Client, XrpcResponseError } from "@atproto/lex-client";
import { l } from "@atproto/lex-schema";
import { SpaceReader, delegationTokenProviderFor } from "@atproto/lex-space";

type Did = `did:${string}:${string}`;

/** Someone signed in: an OAuth session, from whichever client made it. */
export type Account = ConstructorParameters<typeof Client>[0];

/** Where the group lives, and how to reach it. From the operator's config. */
export type GroupConfig = {
  /** The group's handle or DID, e.g. `riders.groups.test`. */
  group?: string;
  /** The PLC directory the group's DID is in. Defaults to plc.directory. */
  plcUrl?: string;
  /** A server that resolves the group's handle: its group host. */
  handleResolver?: string;
  /**
   * In development only: the name that reaches this machine's `localhost`.
   * A local group-host names its own addresses as `localhost`, which, from
   * inside the devcontainer, is the container rather than the Mac. Set it to
   * `host.docker.internal` there.
   */
  loopbackHost?: string;
};

export type GroupMember = {
  did: string;
  /** From the member's DID document, if it names one. */
  handle?: string;
  /** The display names of the member's roles. */
  roles: string[];
  /** Whether the member has confirmed the membership in their own repo. */
  confirmed: boolean;
};

/** The group, as much of it as the person asking may see. */
export type GroupView =
  | { status: "not-member" }
  /** `name` is `undefined` when the group has no profile. */
  | {
      status: "member";
      name?: string;
      members: GroupMember[];
      /** The keys of the roles held by the person asking. */
      viewerRoles: string[];
    };

/** A group's DID, and how to reach what is named by one. */
export type GroupLocation = {
  did: Did;
  didResolver: ReturnType<typeof createDidResolver>;
  fetch: typeof globalThis.fetch;
};

// The records this file reads, from the Atmosphere Groups lexicons. Only these
// are declared, so anything else in a space comes back as invalid.
const about = l.record(
  "literal:self",
  "org.atgrp.about",
  l.object({
    displayName: l.string({ maxGraphemes: 64, maxLength: 640 }),
    description: l.optional(l.string({ maxGraphemes: 2000, maxLength: 20000 })),
  }),
);
const role = l.record(
  "any",
  "org.atgrp.role",
  l.object({
    displayName: l.optional(l.string({ maxGraphemes: 64, maxLength: 640 })),
  }),
);
const membership = l.record(
  "any",
  "org.atgrp.membership",
  l.object({
    roles: l.array(l.string({ format: "record-key" }), { maxLength: 100 }),
    createdAt: l.string({ format: "datetime" }),
  }),
);
const confirmation = l.record(
  "literal:self",
  "org.atgrp.confirmation",
  l.object({ createdAt: l.string({ format: "datetime" }) }),
);
const label = l.record(
  "tid",
  "com.atproto.label.record",
  l.object({
    uri: l.string({ format: "uri" }),
    val: l.string({ maxLength: 128 }),
    cts: l.string({ format: "datetime" }),
    exp: l.optional(l.string({ format: "datetime" })),
  }),
);
const meta = l.space("literal:self", "org.atgrp.meta", [about]);
const members = l.space("literal:self", "org.atgrp.members", [
  role,
  membership,
  confirmation,
  label,
]);

/**
 * Asks to read `records` in a group's `space`. The records are named, because
 * without them a PDS has to look up the space's lexicon, and the whole login
 * fails if it can't.
 */
const readScope = (space: string, records: { $type: string }[]) =>
  `space:${space}?authority=*&skey=self&` +
  records.map((record) => `collection=${record.$type}&`).join("") +
  "action=read";

/** What an app asks of a member's account to read their groups. */
export const GROUP_SCOPE = [
  readScope("org.atgrp.meta", [about]),
  readScope("org.atgrp.members", [role, membership, confirmation, label]),
].join(" ");

/**
 * A `fetch` that sends requests for `localhost` to `loopbackHost` instead.
 * Without `loopbackHost`, it's the ordinary `fetch`.
 */
function loopbackFetch(loopbackHost?: string): typeof globalThis.fetch {
  if (!loopbackHost) return globalThis.fetch;
  return (input, init) => {
    const url = new URL(input instanceof Request ? input.url : input);
    if (url.hostname === "localhost" || url.hostname === "127.0.0.1") {
      url.hostname = loopbackHost;
    }
    return input instanceof Request
      ? globalThis.fetch(new Request(url, input), init)
      : globalThis.fetch(url, init);
  };
}

/** A record in a members space, as a `SpaceReader` gives it. */
type MembersRecord = SpaceReader.AllRecordsItem<typeof members>;

/**
 * Who is in `group`, from the records in its members space, with the names of
 * their roles.
 */
export async function membersOf(
  group: string,
  records: AsyncIterable<MembersRecord> | Iterable<MembersRecord>,
) {
  const roles = new Map<string, string>();
  const memberships = new Map<string, string[]>();
  const confirmed = new Set<string>();
  const takenDown = new Set<string>();
  const now = new Date().toISOString();
  for await (const r of records) {
    if (!r.valid) continue;
    // The one record a member writes: a confirmation, in their own repo.
    if (r.collection === confirmation.$type) confirmed.add(r.repo);
    // Members can write the others to their own repos too. Only the group's
    // own count, or a member could make themselves an admin.
    if (r.repo !== group) continue;
    if (r.collection === role.$type) {
      roles.set(r.rkey, r.record.displayName ?? r.rkey);
    }
    // Keyed by the member's DID.
    if (r.collection === membership.$type) {
      memberships.set(r.rkey, r.record.roles);
    }
    // Labels count until they lapse.
    if (r.collection === label.$type) {
      const { uri, val, exp } = r.record;
      if (val === "!takedown" && (!exp || exp > now)) takenDown.add(uri);
    }
  }
  // A member the group has taken down no longer counts as one.
  return [...memberships]
    .filter(([did]) => !takenDown.has(did))
    .map(([did, held]) => ({
      did,
      roles: held.map((key) => roles.get(key) ?? key),
      roleKeys: held,
      confirmed: confirmed.has(did),
    }));
}

/** A group someone is in, as their group host lists it. */
export type GroupSummary = { did: string; handle: string; name?: string };

const serverDescription = l.object({ did: l.string({ format: "did" }) });
const serviceToken = l.object({ token: l.string() });
const actorGroups = l.object({
  groups: l.array(
    l.object({
      did: l.string({ format: "did" }),
      handle: l.string({ format: "handle" }),
      displayName: l.optional(l.string({ maxGraphemes: 64, maxLength: 640 })),
    }),
  ),
});

const GET_ACTOR_GROUPS = "org.atgrp.internal.getActorGroups";

/** The body of `res`, if it is an answer of the shape `schema` describes. */
async function answer<T>(
  res: Response,
  schema: {
    safeParse(input: unknown): { success: true; value: T } | { success: false };
  },
  what: string,
): Promise<T> {
  if (!res.ok) throw new Error(`${what} failed: ${res.status}`);
  const parsed = schema.safeParse(await res.json());
  if (!parsed.success) throw new Error(`${what} gave an unexpected answer`);
  return parsed.value;
}

/**
 * The groups that the user signed in as `account` is in, on the group host at
 * `host`. Asked with a service token from the user's own PDS, and only ever
 * for the user themself.
 *
 * Uses `org.atgrp.internal.getActorGroups`, which is group-host's own method
 * and not part of the Atmosphere Groups spec, so it may change with
 * group-host's version.
 */
export async function groupsOf(
  host: string,
  account: Account,
  fetch: typeof globalThis.fetch = globalThis.fetch,
): Promise<GroupSummary[]> {
  const agent = new Client(account).agent;
  const actor = agent.did;
  if (!actor) throw new TypeError("The account must be signed in");

  const describe = new URL("/xrpc/com.atproto.server.describeServer", host);
  const { did: hostDid } = await answer(
    await fetch(describe),
    serverDescription,
    "Describing the group host",
  );

  const auth = new URLSearchParams({ aud: hostDid, lxm: GET_ACTOR_GROUPS });
  const { token } = await answer(
    await agent.fetchHandler(
      `/xrpc/com.atproto.server.getServiceAuth?${auth}`,
      {
        method: "GET",
      },
    ),
    serviceToken,
    "Getting a service token",
  );

  const list = new URL(`/xrpc/${GET_ACTOR_GROUPS}`, host);
  list.searchParams.set("actor", actor);
  const { groups } = await answer(
    await fetch(list, { headers: { authorization: `Bearer ${token}` } }),
    actorGroups,
    "Listing groups",
  );
  return groups.map(({ did, handle, displayName }) => ({
    did,
    handle,
    name: displayName,
  }));
}

/**
 * One group, for reading as its members.
 *
 * `publicFetch` must refuse private addresses, as the one in atproto-identity
 * does: members' DID documents can name any server. It isn't used on a test
 * network, where the PLC directory is on http.
 */
export function createGroup(
  config: GroupConfig,
  publicFetch: typeof globalThis.fetch,
) {
  const plcDirectoryUrl = config.plcUrl ?? "https://plc.directory";
  // A PLC directory on http is a test network's, whose hosts are on http too.
  const allowHttp = plcDirectoryUrl.startsWith("http:");
  // Members' DID documents name the servers to read from, and can name any
  // server: outside a test network, only public addresses are asked.
  const fetch = allowHttp ? loopbackFetch(config.loopbackHost) : publicFetch;
  const didResolver = createDidResolver({ plcDirectoryUrl, allowHttp, fetch });

  let groupDid: Did | undefined;

  async function resolveGroup(): Promise<Did> {
    if (groupDid) return groupDid;
    const group = config.group!;
    if (group.startsWith("did:")) return (groupDid = group as Did);
    if (!config.handleResolver) {
      throw new Error("A handle resolver is needed to resolve a handle");
    }
    const url = new URL(
      "/xrpc/com.atproto.identity.resolveHandle",
      config.handleResolver,
    );
    url.searchParams.set("handle", group);
    const res = await fetch(url);
    if (!res.ok) throw new Error(`Could not resolve ${group}: ${res.status}`);
    const { did } = (await res.json()) as { did?: unknown };
    if (typeof did !== "string" || !did.startsWith("did:")) {
      throw new Error(`Could not resolve ${group}`);
    }
    return (groupDid = did as Did);
  }

  /** What `account` may read in the spaces of a group with this DID. */
  const readingAs = (did: Did, account: Account) =>
    [
      { authority: did },
      {
        delegationTokenProvider: delegationTokenProviderFor(
          new Client(account).agent,
        ),
        didResolver,
        fetch,
      },
    ] as const;

  async function readName(did: Did, account: Account) {
    const reader = SpaceReader.openSpace(meta, ...readingAs(did, account));
    for await (const r of reader.allRecords()) {
      if (r.valid && r.repo === did && r.collection === about.$type) {
        return r.record.displayName;
      }
    }
    return undefined;
  }

  /** The group's members, or `undefined` if `account` isn't one of them. */
  async function readMembers(did: Did, account: Account) {
    const reader = SpaceReader.openSpace(members, ...readingAs(did, account));
    try {
      return await membersOf(did, reader.allRecords());
    } catch (e) {
      // The host answers the same to anyone but members as for a space that
      // isn't there.
      if (e instanceof XrpcResponseError && e.error === "SpaceNotFound") {
        return undefined;
      }
      throw e;
    }
  }

  /** The handle a DID document names, if any. */
  async function handleOf(did: string): Promise<string | undefined> {
    try {
      const doc = await didResolver.resolve(did as Did);
      return doc.alsoKnownAs
        ?.find((aka: string) => aka.startsWith("at://"))
        ?.slice("at://".length);
    } catch {
      return undefined;
    }
  }

  return {
    /** Whether the app has a group to read. */
    configured: Boolean(config.group),

    /**
     * The group, as `account` may see it: only members get its members.
     * `viewer` is the DID the account is signed in as. `undefined` when no
     * group is configured.
     */
    async read(
      viewer: string,
      account: Account,
    ): Promise<GroupView | undefined> {
      if (!config.group) return undefined;
      const did = await resolveGroup();
      const found = await readMembers(did, account);
      const self = found?.find((member) => member.did === viewer);
      if (!found || !self) return { status: "not-member" };
      return {
        status: "member",
        name: await readName(did, account),
        viewerRoles: self.roleKeys,
        members: await Promise.all(
          found.map(async ({ did, roles, confirmed }) => ({
            did,
            handle: await handleOf(did),
            roles,
            confirmed,
          })),
        ),
      };
    },

    /** For reading the group's other spaces, as someone signed in. */
    async locate(): Promise<GroupLocation> {
      return { did: await resolveGroup(), didResolver, fetch };
    },
  };
}

export type Group = ReturnType<typeof createGroup>;
