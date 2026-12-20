// Which groups someone should be in, by the roles they hold elsewhere: in an
// organisation, say. Where those come from, and whether they hold, is settled
// before they get here.

/** A role someone holds somewhere. */
export type HeldRole = {
  role: string;
  /** What the role is in, e.g. the ID of an organisation. */
  scope?: string;
};

/** Gives whoever holds a role a place in a group. */
export type MembershipRule = {
  /**
   * The role they must hold. Its `scope` must be the same too: a rule without
   * one is only for roles without one, not for that role everywhere.
   */
  holds: HeldRole;
  /** The DID of the group it lets them into. */
  group: string;
  /** The keys of the roles it gives them there. */
  gives: string[];
};

/** A group someone should be in, and the roles they should have there. */
export type DueMembership = { group: string; roles: string[] };

/**
 * The groups that someone who holds the roles in `held` should be in. Rules
 * for the same group add up. Takes every role in `held` as valid: leave out
 * those that have expired or been withdrawn.
 */
export function membershipsFor(
  rules: readonly MembershipRule[],
  held: readonly HeldRole[],
): DueMembership[] {
  const due = new Map<string, Set<string>>();
  for (const { holds, group, gives } of rules) {
    const met = held.some(
      ({ role, scope }) => role === holds.role && scope === holds.scope,
    );
    if (!met) continue;
    const roles = due.get(group) ?? new Set();
    gives.forEach((role) => roles.add(role));
    due.set(group, roles);
  }
  return [...due].map(([group, roles]) => ({ group, roles: [...roles] }));
}
