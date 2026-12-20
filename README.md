# atproto-groups

Closed groups for AT Protocol apps, on [Atmosphere Groups](https://www.atmospheregroups.org/spec/)
(`org.atgrp.*`) and AT Protocol Spaces. Reads a group and its members, lets people in and out of
it, and reads and posts to the group's message board.

Everything is done as whoever is signed in, so it is the group host that decides what they may
see and do, not just the app. Running the group host, logging in and the UI belong elsewhere.

## Use

The examples use [atproto-identity](https://github.com/demokratiloftet/atproto-identity) for
the session (`account`) and for `publicFetch`, a `fetch` that refuses private addresses.

```ts
import { publicFetch } from "atproto-identity";
import {
  canPost,
  createGroupHost,
  postToBoard,
  readBoard,
} from "atproto-groups";

// The groups the user is in, on one group host. Make the host once, and keep it.
const host = createGroupHost({ url: "https://groups.example" }, publicFetch);
const [group] = await host.groupsOf(account);

// One group: its name, its members and their roles.
const view = await group.read(viewerDid, account);

// Its message board.
const where = await group.locate();
const board = await readBoard(where, account);
if (board && view?.status === "member" && canPost(view, board)) {
  await postToBoard(where, account, { text: "Hello", important: false });
}
```

Which group to show someone who is in several is up to the app. An app for one fixed group can
use `createGroup({ group: "did:plc:…" }, publicFetch)` instead of a group host.

Ask for access when the user logs in, by adding `GROUP_SCOPE` and `BOARD_SCOPE` to the OAuth
scope. `transition:generic` doesn't cover spaces.

### Letting people in and out

Someone joins in two steps: they ask, as themselves, and someone whose role allows it lets them
in. Nobody can be added without having asked.

```ts
await host.requestJoin(account, groupDid); // "pending", or "admitted" if already in or open to all

await host.admitMember(service, groupDid, memberDid, ["player"]);
await host.removeMember(service, groupDid, memberDid);
```

`service` is a session too: an admin's, or that of an account of its own that an app uses to
keep members up to date. Such an account needs a role with no more than this, where `player` is
whichever roles it hands out:

```sh
members='space:org.atgrp.members?skey=self&collection=org.atgrp.membership'
atgrp role set <group> syncer --bot --can-assign member,player \
  --permissions "$members&action=create,$members&action=delete"
```

Leave out `action=update`: with it, the account could give itself the roles it hands out. To
change someone's roles, remove them and let them in again, which takes a new request from them.

### Not in the spec

`groupsOf`, `admitMember` and `removeMember` use `org.atgrp.internal.*`, group-host's own
methods rather than part of the spec, so they may change with group-host's version.

### The board

The board is a space of type `no.demokratiloftet.group.board`. The group makes it, with a
policy saying which roles read and write. The lexicons are in `lexicons/`.

## Develop

```sh
pnpm run setup
pnpm run typecheck
pnpm test
```

To try changes in an app next to this repo, set `"atproto-groups": "link:../atproto-groups"` in
the app's `package.json`, and run `pnpm run dev` here: it rebuilds `dist/` on every change. Pin
the app to a commit before merging it.

## License

Licensed under [MIT](LICENSE).
