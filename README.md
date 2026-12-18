# atproto-groups

Closed groups for AT Protocol apps, on [Atmosphere Groups](https://www.atmospheregroups.org/spec/)
(`org.atgrp.*`) and AT Protocol Spaces. Reads a group and its members, and reads and posts to
the group's message board.

Everything is done as the person signed in, so it is the group host that decides what they may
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

`groupsOf` uses `org.atgrp.internal.getActorGroups`, group-host's own method rather than part
of the spec, so it may change with group-host's version.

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
