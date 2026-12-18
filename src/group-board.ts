// A group's message board: a space in an Atmosphere Groups group, where the
// roles its policy names post to the members, each in their own repo. Read and
// written as the person signed in, so it is the group host that decides what
// they may do, not just this app. The lexicons are in
// lexicons/.

import { Client, XrpcResponseError } from "@atproto/lex-client";
import { l } from "@atproto/lex-schema";
import {
  SpaceClient,
  SpaceReader,
  delegationTokenProviderFor,
} from "@atproto/lex-space";
import type { Account, GroupLocation } from "./groups.ts";

export type BoardMessage = {
  uri: string;
  /** The DID of who wrote it. */
  author: string;
  text: string;
  important: boolean;
  createdAt: string;
};

export type Board = {
  /** Newest first. */
  messages: BoardMessage[];
  /** The keys of the roles that may post. */
  writerRoles: string[];
};

const message = l.record(
  "tid",
  "no.demokratiloftet.group.message",
  l.object({
    text: l.string({ minLength: 1, maxLength: 20000, maxGraphemes: 2000 }),
    important: l.optional(l.boolean()),
    createdAt: l.string({ format: "datetime" }),
  }),
);
// The copy of the space's policy that the group host publishes in it: an
// `org.atgrp.policy`, of which only this much matters here.
const policy = l.record(
  "literal:self",
  "com.atproto.space.policy",
  l.object({
    policy: l.object({
      grants: l.array(
        l.object({
          role: l.string(),
          write: l.optional(l.boolean()),
        }),
      ),
    }),
  }),
);
/** The board's space type. */
export const BOARD_TYPE = "no.demokratiloftet.group.board";
const board = l.space("any", BOARD_TYPE, [message, policy]);
/** The key of a group's one board. */
export const BOARD_KEY = "main";

/** What an app asks of a member's account to use the boards of their groups. */
export const BOARD_SCOPE = `space:${BOARD_TYPE}?authority=*&collection=${message.$type}&action=read&action=create`;

type BoardRecord = SpaceReader.AllRecordsItem<typeof board>;

/** The board of `group`, from the records in its space. */
export async function boardOf(
  group: string,
  records: AsyncIterable<BoardRecord> | Iterable<BoardRecord>,
): Promise<Board> {
  const messages: BoardMessage[] = [];
  let writerRoles: string[] = [];
  for await (const r of records) {
    if (!r.valid) continue;
    // Only the group says who may post.
    if (r.collection === policy.$type && r.repo === group) {
      writerRoles = r.record.policy.grants
        .filter((grant) => grant.write)
        .map((grant) => grant.role);
    }
    if (r.collection === message.$type) {
      messages.push({
        uri: `at:space/${group}/${BOARD_TYPE}/${BOARD_KEY}/${r.repo}/${r.collection}/${r.rkey}`,
        author: r.repo,
        text: r.record.text,
        important: r.record.important ?? false,
        createdAt: r.record.createdAt,
      });
    }
  }
  messages.sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
  return { messages, writerRoles };
}

/**
 * The board as `account` may read it. `undefined` when the group has none, or
 * has one it doesn't let them read: the host answers the same to both.
 */
export async function readBoard(
  { did, didResolver, fetch }: GroupLocation,
  account: Account,
): Promise<Board | undefined> {
  const reader = SpaceReader.openSpace(
    board,
    { authority: did, skey: BOARD_KEY },
    {
      delegationTokenProvider: delegationTokenProviderFor(
        new Client(account).agent,
      ),
      didResolver,
      fetch,
    },
  );
  try {
    return await boardOf(did, reader.allRecords());
  } catch (e) {
    if (e instanceof XrpcResponseError && e.error === "SpaceNotFound") {
      return undefined;
    }
    throw e;
  }
}

/**
 * Whether the person who read `group` may post to its `board`: whether a role
 * they hold is one that may.
 */
export const canPost = (
  { viewerRoles }: { viewerRoles: string[] },
  { writerRoles }: Pick<Board, "writerRoles">,
): boolean => viewerRoles.some((role) => writerRoles.includes(role));

/**
 * Posts as `account`, in their own repo. Check `canPost` first: their PDS
 * keeps a message by anyone, but the group host shows nobody one by someone
 * who may not post.
 */
export async function postToBoard(
  { did, didResolver, fetch }: GroupLocation,
  account: Account,
  { text, important }: { text: string; important: boolean },
): Promise<void> {
  const space = SpaceClient.openSpace(
    board,
    { authority: did, skey: BOARD_KEY },
    { agent: new Client(account).agent, didResolver, fetch },
  );
  await space.create(
    message.$build({ text, important, createdAt: l.currentDatetimeString() }),
  );
}

/** Whether `text` is one a message can hold. */
export const isMessageText = (text: unknown): text is string =>
  typeof text === "string" &&
  text.trim() !== "" &&
  message.safeParse({
    $type: message.$type,
    text,
    createdAt: l.currentDatetimeString(),
  }).success;
