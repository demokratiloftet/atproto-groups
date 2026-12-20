// Finding the members of a group who no longer hold the roles that let them in.

import type { GroupMember } from "./groups.ts";
import { type HeldRole, type MembershipRule, membershipsFor } from "./rules.ts";

/** How to tell who should still be in a group. */
export type Entitlement = {
  /** The rules that let people in. */
  rules: readonly MembershipRule[];
  /**
   * The roles that someone, given by DID, holds now. Must throw if that can't
   * be found out: no roles means that they are to be removed.
   */
  heldBy: (did: string) => Promise<readonly HeldRole[]>;
  /**
   * The key of a role that members let in by the rules are given besides their
   * others. Members without it were let in by hand, and are left alone.
   */
  marker: string;
};

/** Someone left in the group, for want of an answer or of permission. */
export type Skipped = { did: string; error: unknown };

/** Who was removed, and who may need to be but couldn't. */
export type RemovedLapsed = { removed: string[]; skipped: Skipped[] };

/**
 * Removes, with `remove`, those of `members` whom the rules no longer give a
 * place in `group`, or no longer give a role that they have from them. One
 * who can't be looked up or removed doesn't keep the others from being.
 */
export async function removeLapsedOf(
  group: string,
  members: readonly Pick<GroupMember, "did" | "roleKeys">[],
  { rules, heldBy, marker }: Entitlement,
  remove: (did: string) => Promise<void>,
): Promise<RemovedLapsed> {
  const here = rules.filter((rule) => rule.group === group);
  // Without rules, everyone would have lapsed: more likely a mistake.
  if (here.length === 0) throw new TypeError(`No rules for ${group}`);
  const given = new Set(here.flatMap((rule) => rule.gives));

  const removed: string[] = [];
  const skipped: Skipped[] = [];
  for (const { did, roleKeys } of members) {
    if (!roleKeys.includes(marker)) continue;
    try {
      const [due] = membershipsFor(here, await heldBy(did));
      // Roles that no rule gives were given by hand, and don't count.
      const entitled =
        due &&
        roleKeys.every((role) => !given.has(role) || due.roles.includes(role));
      if (entitled) continue;
      await remove(did);
      removed.push(did);
    } catch (error) {
      skipped.push({ did, error });
    }
  }
  return { removed, skipped };
}
