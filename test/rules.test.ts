import { test } from "node:test";
import assert from "node:assert/strict";
import { type MembershipRule, membershipsFor } from "../src/rules.ts";

const EAST = "did:plc:east";
const WEST = "did:plc:west";

const rules: MembershipRule[] = [
  { holds: { role: "member", scope: "east" }, group: EAST, gives: ["reader"] },
  { holds: { role: "leader", scope: "east" }, group: EAST, gives: ["editor"] },
  { holds: { role: "member", scope: "west" }, group: WEST, gives: ["reader"] },
];

test("gives a place in the group a role is for, and no other", () => {
  assert.deepEqual(membershipsFor(rules, [{ role: "member", scope: "east" }]), [
    { group: EAST, roles: ["reader"] },
  ]);
});

test("several roles add up, within a group and across them", () => {
  const held = [
    { role: "member", scope: "west" },
    { role: "leader", scope: "east" },
    { role: "member", scope: "east" },
  ];
  assert.deepEqual(membershipsFor(rules, held), [
    { group: EAST, roles: ["reader", "editor"] },
    { group: WEST, roles: ["reader"] },
  ]);
});

test("gives nothing without the role, or with it somewhere else", () => {
  assert.deepEqual(membershipsFor(rules, []), []);
  assert.deepEqual(
    membershipsFor(rules, [
      { role: "member", scope: "north" },
      { role: "member" },
      { role: "Member", scope: "east" },
    ]),
    [],
  );
});

test("a rule that names no scope doesn't let in everyone with the role", () => {
  const open = [{ holds: { role: "leader" }, group: EAST, gives: ["editor"] }];
  assert.deepEqual(
    membershipsFor(open, [{ role: "leader", scope: "west" }]),
    [],
  );
  assert.equal(membershipsFor(open, [{ role: "leader" }]).length, 1);
});

test("a role given twice is listed once", () => {
  const twice = [...rules, ...rules];
  assert.deepEqual(membershipsFor(twice, [{ role: "member", scope: "west" }]), [
    { group: WEST, roles: ["reader"] },
  ]);
});
