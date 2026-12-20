// The groups that someone is in on one group host, ready to read.

import { Client } from "@atproto/lex-client";
import {
  type Account,
  type Group,
  type GroupConfig,
  type GroupSummary,
  createGroup,
  groupsOf,
} from "./groups.ts";
import {
  type Entitlement,
  type RemovedLapsed,
  removeLapsedOf,
} from "./lapsed.ts";
import {
  type JoinStatus,
  admitMember,
  removeMember,
  requestJoin,
} from "./membership.ts";

/** Where the group host is, and how to reach it. From the operator's config. */
export type GroupHostConfig = {
  /** The group host's address, e.g. `https://groups.example`. */
  url: string;
} & Pick<GroupConfig, "plcUrl" | "loopbackHost">;

/** A group someone is in, and the means to read it as them. */
export type HostedGroup = GroupSummary & Pick<Group, "read" | "locate">;

/** A group host, for apps whose users are in different groups, or several. */
export function createGroupHost(
  { url, ...config }: GroupHostConfig,
  /** Must refuse private addresses: see `createGroup`. */
  publicFetch: typeof globalThis.fetch,
) {
  // Kept, because each remembers the DID documents it has looked up.
  const groups = new Map<string, Group>();
  function groupAt(did: string): Group {
    let group = groups.get(did);
    if (!group) {
      group = createGroup({ ...config, group: did }, publicFetch);
      groups.set(did, group);
    }
    return group;
  }

  return {
    /**
     * The groups that the user signed in as `account` is in, in no particular
     * order. Being listed gives no access: the group host still decides what
     * they may read of each.
     */
    async groupsOf(account: Account): Promise<HostedGroup[]> {
      return (await groupsOf(url, account)).map((summary) => {
        const { read, locate } = groupAt(summary.did);
        return { ...summary, read, locate };
      });
    },

    /**
     * Asks for whoever `account` is signed in as to join `group`, a DID. Safe
     * to repeat: someone waiting keeps waiting, and a member stays one.
     */
    requestJoin: (account: Account, group: string): Promise<JoinStatus> =>
      requestJoin(url, account, group),

    /**
     * Lets `member`, who has asked to join, into `group` with `roles`, besides
     * the role `member` that everyone has. `account` is whoever lets them in,
     * and needs a role in the group that may.
     */
    admitMember: (
      account: Account,
      group: string,
      member: string,
      roles: string[] = [],
    ): Promise<void> => admitMember(url, account, group, member, roles),

    /**
     * Puts `member` out of `group`, as `account`, who needs a role in it that
     * may. They can ask to join again.
     */
    removeMember: (
      account: Account,
      group: string,
      member: string,
    ): Promise<void> => removeMember(url, account, group, member),

    /**
     * Removes the members of `group` who no longer hold what let them in, as
     * `account`, who must be a member with a role that may. Leaves in those
     * it can't look up or remove, and says who they are.
     */
    async removeLapsed(
      account: Account,
      group: string,
      entitlement: Entitlement,
    ): Promise<RemovedLapsed> {
      const viewer = new Client(account).agent.did;
      if (!viewer) throw new TypeError("The account must be signed in");
      const view = await groupAt(group).read(viewer, account);
      if (view?.status !== "member") {
        throw new Error(`The account can't see who is in ${group}`);
      }
      return removeLapsedOf(group, view.members, entitlement, (member) =>
        removeMember(url, account, group, member),
      );
    },
  };
}

export type GroupHost = ReturnType<typeof createGroupHost>;
