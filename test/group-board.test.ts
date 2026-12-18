import { test } from "node:test";
import assert from "node:assert/strict";
import {
  BOARD_SCOPE,
  boardOf,
  canPost,
  isMessageText,
} from "../src/group-board.ts";

const GROUP = "did:plc:group";
const COACH = "did:plc:coach";
const PLAYER = "did:plc:player";

const message = (
  repo: string,
  rkey: string,
  text: string,
  createdAt: string,
) => ({
  valid: true,
  repo,
  collection: "no.demokratiloftet.group.message",
  rkey,
  record: { text, createdAt },
});
const policy = (repo: string, role: string) => ({
  valid: true,
  repo,
  collection: "com.atproto.space.policy",
  rkey: "self",
  record: { policy: { grants: [{ role: "member" }, { role, write: true }] } },
});
const read = (records: object[]) =>
  boardOf(GROUP, records as Parameters<typeof boardOf>[1]);

test("lists messages newest first, with their authors", async () => {
  const { messages } = await read([
    message(COACH, "a", "first", "2026-12-01T10:00:00.000Z"),
    // Later than the one below, though its text sorts before it.
    message(COACH, "b", "third", "2026-12-01T12:30:00.000+01:00"),
    message(COACH, "c", "second", "2026-12-01T11:00:00.000Z"),
  ]);
  assert.deepEqual(
    messages.map((m) => m.text),
    ["third", "second", "first"],
  );
  assert.equal(messages[0].author, COACH);
  assert.equal(
    messages[0].uri,
    `at:space/${GROUP}/no.demokratiloftet.group.board/main/${COACH}/no.demokratiloftet.group.message/b`,
  );
  assert.equal(messages[0].important, false);
});

test("only the group says who may post", async () => {
  const { writerRoles } = await read([
    policy(GROUP, "admin"),
    policy(PLAYER, "member"),
  ]);
  assert.deepEqual(writerRoles, ["admin"]);
});

test("ignores records that don't match their lexicon", async () => {
  const { messages } = await read([
    { ...message(COACH, "a", "x", "2026-12-01T10:00:00.000Z"), valid: false },
  ]);
  assert.deepEqual(messages, []);
});

test("a message needs some text, but not too much", () => {
  assert.equal(isMessageText("Trening kl. 18"), true);
  assert.equal(isMessageText("  "), false);
  assert.equal(isMessageText("x".repeat(2001)), false);
  assert.equal(isMessageText(undefined), false);
});

// A PDS drops a scope it can't make out without saying so.
test("asks for access to boards, and nothing else", () => {
  assert.equal(
    BOARD_SCOPE,
    "space:no.demokratiloftet.group.board?authority=*&collection=no.demokratiloftet.group.message&action=read&action=create",
  );
});

test("only someone with a role that may write can post", () => {
  const board = { writerRoles: ["admin", "coach"] };
  assert.equal(canPost({ viewerRoles: ["coach", "member"] }, board), true);
  assert.equal(canPost({ viewerRoles: ["member"] }, board), false);
  assert.equal(canPost({ viewerRoles: [] }, board), false);
  assert.equal(canPost({ viewerRoles: ["admin"] }, { writerRoles: [] }), false);
});
