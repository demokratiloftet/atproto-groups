import { test } from "node:test";
import assert from "node:assert/strict";
import { removeLapsedOf } from "../src/lapsed.ts";
import type { HeldRole, MembershipRule } from "../src/rules.ts";

const GROUP = "did:plc:group";
const ANN = "did:plc:ann";
const BEN = "did:plc:ben";

const reader = { role: "member", scope: "east" };
const editor = { role: "leader", scope: "east" };
const rules: MembershipRule[] = [
  { holds: reader, group: GROUP, gives: ["reader"] },
  { holds: editor, group: GROUP, gives: ["editor"] },
  { holds: reader, group: "did:plc:other", gives: ["guest"] },
];

const member = (did: string, ...roleKeys: string[]) => ({
  did,
  roleKeys: ["member", ...roleKeys],
});

/** Runs the check, with `held` as what people hold. An error is thrown. */
async function check(
  members: ReturnType<typeof member>[],
  held: Record<string, HeldRole[] | Error>,
  remove: (did: string) => Promise<void> = async () => {},
) {
  const asked: string[] = [];
  const result = await removeLapsedOf(
    GROUP,
    members,
    {
      rules,
      marker: "synced",
      heldBy: async (did) => {
        asked.push(did);
        const answer = held[did] ?? [];
        if (answer instanceof Error) throw answer;
        return answer;
      },
    },
    remove,
  );
  return { ...result, asked };
}

test("removes those who no longer hold what let them in", async () => {
  const gone: string[] = [];
  const { removed, skipped } = await check(
    [member(ANN, "reader", "synced"), member(BEN, "reader", "synced")],
    { [ANN]: [reader], [BEN]: [] },
    async (did) => void gone.push(did),
  );
  assert.deepEqual(removed, [BEN]);
  assert.deepEqual(gone, [BEN]);
  assert.deepEqual(skipped, []);
});

test("leaves those let in by hand alone, without looking them up", async () => {
  const { removed, asked } = await check(
    [member(ANN, "reader"), member(BEN, "admin")],
    {},
  );
  assert.deepEqual(removed, []);
  assert.deepEqual(asked, []);
});

test("leaves in those it can't look up, and goes on", async () => {
  const down = new Error("issuer unavailable");
  const { removed, skipped } = await check(
    [member(ANN, "reader", "synced"), member(BEN, "reader", "synced")],
    { [ANN]: down },
  );
  assert.deepEqual(skipped, [{ did: ANN, error: down }]);
  assert.deepEqual(removed, [BEN]);
});

test("goes on when someone can't be removed", async () => {
  const refused = new Error("NotAssignable");
  const { removed, skipped } = await check(
    [member(ANN, "admin", "synced"), member(BEN, "reader", "synced")],
    {},
    async (did) => {
      if (did === ANN) throw refused;
    },
  );
  assert.deepEqual(skipped, [{ did: ANN, error: refused }]);
  assert.deepEqual(removed, [BEN]);
});

test("removes someone with a role they no longer should have", async () => {
  const { removed } = await check([member(ANN, "editor", "synced")], {
    [ANN]: [reader],
  });
  assert.deepEqual(removed, [ANN]);
});

test("a role due but not given yet, or given by hand, is no reason", async () => {
  const { removed } = await check(
    [member(ANN, "reader", "synced"), member(BEN, "reader", "host", "synced")],
    { [ANN]: [reader, editor], [BEN]: [reader] },
  );
  assert.deepEqual(removed, []);
});

test("refuses to run for a group without rules", async () => {
  await assert.rejects(
    removeLapsedOf(
      "did:plc:unknown",
      [member(ANN, "synced")],
      { rules, marker: "synced", heldBy: async () => [] },
      () => assert.fail("removed someone"),
    ),
    /No rules for did:plc:unknown/,
  );
});
