# Release plan: 1.0.2 on `latest`, then 1.1.0-beta.0 on `beta`

Written 2026-12-01 after the EZ Web Audio mention was added to both candidates.
Nothing here has been published, tagged, merged or deployed. npm serves 1.0.1.

## Candidates as of this plan

| | 1.0.2 | 1.1.0-beta.0 |
| --- | --- | --- |
| Branch | `pending/v1-audio-controls` | `pending/post-1.0.1-compatibility` |
| Commit | `84c243b` | `5debce8` |
| CI | run 46792554347, 17 of 17 jobs passed | run 46792555347, 20 of 20 jobs passed |
| CI artifact | `ember-audio-package` / `ember-audio-1.0.2.tgz` | `packed-addon` / `candidate.tgz` |
| SHA-256 | `7f4267915414f36a0c2e2e8fef53d482d5ba8e8b511aded69a3b3f0faa233e13` | `aa9e13cd9f2285386c52cced3a1b1331d9b655ee344fa24be06f81af2afb3ca8` |
| Merge shape | fast-forward of `v1` | fast-forward of `master`, contains PR #68's head |

These hashes replace the ones in the 2026-12-01 release review
(`99a949c2…` and `3ee628d4…`), which describe the archives before the README
change. Checked for this plan:

- A local `npm pack --ignore-scripts` of each commit reproduces its CI archive
  byte for byte.
- Each refreshed archive differs from the earlier verified archive in
  `README.md` only.
- 1.0.2 differs from the public 1.0.1 tarball in five files:
  `addon/classes/oscillator.js`, `addon/classes/sound.js`,
  `addon/mixins/connectable.js`, `README.md`, `package.json`. Both have 53 files.
- `npm whoami` returns `sethbrasile`. `npm stage list ember-audio` is empty.

## Decisions to make before starting

1. **README and homepage wording.** The copy review returned advisory rows and
   no hard failures. A README edit changes both tarballs and needs a new CI
   run and new hashes. A homepage-only edit
   (`tests/dummy/app/templates/index.hbs`) changes neither tarball.
2. **The beta's `ember-source` peer range.** 1.0.1 declares no peer
   dependencies. The beta adds `ember-source: ">=2.18.0 <8.0.0"` as an optional
   peer. npm 11 refuses an install when an optional peer is present and outside
   the range (reproduced with a probe package: `ERESOLVE`). That would block
   npm installs on Ember 8 when it ships, on Ember prereleases
   (`7.5.0-beta.1` does not satisfy the range), and on Ember below 2.18, all of
   which install 1.0.1 today. Dropping `peerDependencies` and
   `peerDependenciesMeta` restores parity. `ember-addon.versionCompatibility`
   can stay. This changes `package.json` in the beta tarball, so it needs a new
   CI run and a new hash.
3. **Where the 1.1 line lives.** `master` has branch lock enabled, so PR #68
   and the beta branch cannot merge until it is unlocked. The beta can be
   published and tagged from `5debce8` on the pending branch without touching
   `master`.

## Release A: 1.0.2 to `latest`

Each step that changes something public needs Seth's go-ahead.

1. Open a PR from `pending/v1-audio-controls` into `v1`. In that PR, remove
   the `pending/v1-audio-controls` push trigger from `.github/workflows/ci.yml`
   (the pack job and the `CONSUMER_TARBALL` wiring stay). Wait for CI. Merge.
2. Wait for the post-merge run on `v1`. Download its `ember-audio-package`
   artifact and confirm the SHA-256. With no README change it is `7f426791…`;
   the workflow edit is not in the tarball.
3. Stage that exact file:
   `npm stage publish ./ember-audio-1.0.2.tgz --tag latest --registry=https://registry.npmjs.org`
4. Download the staged archive (`npm stage download <stage-id>`) and compare
   its hash with step 2.
5. Seth approves with 2FA: `npm stage approve <stage-id>`
6. Verify: `npm view ember-audio dist-tags` shows `latest: 1.0.2`. Download the
   public tarball and compare the hash again.
7. Tag `v1.0.2` at the merged `v1` commit and publish a GitHub Release marked
   Latest. Notes come from the README section "Upgrading from 1.0.1 to 1.0.2":
   negative pan now moves sound left, an oscillator created with `gain: 0`
   starts muted, filter resonance (`q`) works at startup and through `update`.
8. Deploy the docs site from the `v1` line (next section).

## Docs site deploy (from the `v1` line only)

The live site at `sethbrasile.github.io/ember-audio` was last deployed on
2019-02-19. The `v1` line has the working deploy script. Verified for this
plan on Node 8.17.0 with the frozen lockfile, from the `84c243b` tree:

- `ember ember-cli-yuidoc` writes the API docs to `tests/dummy/public/docs`
  (gitignored). It downloads `http://builds.emberjs.com/release/ember-docs.json`,
  which returned 200. Without network access it writes only `data.json` and no
  pages, which is why the earlier sandboxed preview had no API docs.
- `ember build --environment production` then includes `docs/index.html`.
  The EZ Web Audio mention is in the homepage bundle and in the API docs index,
  which renders the README.

Steps, in a clean clone or worktree of `v1` at the `v1.0.2` tag, on Node 8:

1. `yarn install --frozen-lockfile` (the verified preview used the same lockfile with `--offline --ignore-scripts`)
2. `node_modules/.bin/ember ember-cli-yuidoc`
3. `yarn deploy`. This builds for production, runs `ember github-pages:commit`
   (it checks out `gh-pages`, copies `dist/` over it and commits) and pushes
   `gh-pages`. The checkout is why this needs its own clean clone.
4. Load the live homepage and `/ember-audio/docs/index.html` and confirm both.

Do not deploy the docs site from the beta line. `ember-cli-yuidoc` is not
installed there (only its theme is), so its production build has no `docs/`
folder and the "API Docs" link returns 404. The same is true of `master`
today. Restoring API docs on that line is separate work.

## Release B: 1.1.0-beta.0 to `beta`

Start after 1.0.2 is public, so `latest` already carries the audio-control
fixes that the beta also contains.

1. Apply decision 2 if accepted, push, wait for CI and record the new hash.
2. Download the `packed-addon` artifact from the final run and confirm its
   SHA-256 (`aa9e13cd…` if nothing changed).
3. Stage with the tag stated explicitly:
   `npm stage publish ./candidate.tgz --tag beta --registry=https://registry.npmjs.org`
   Check `npm stage view <stage-id>` shows tag `beta` before approval, so
   `latest` cannot move to the beta.
4. Compare the staged archive's hash with step 2. Seth approves with 2FA.
5. Verify: `latest` is still `1.0.2`, `beta` is `1.1.0-beta.0`, and the public
   tarball matches. A fresh `npm install ember-audio` must resolve 1.0.2.
6. Tag `v1.1.0-beta.0` at the published commit. Publish a GitHub Release
   flagged as a pre-release and not as Latest. Notes come from the README
   section "Playback and loading changes since 1.0.1".
7. PR #68: the beta branch contains its head, so merging the beta branch into
   `master` (after unlocking) closes it. Until then leave #68 open and say in
   a comment that the beta branch supersedes it.

## Still unverified

Apple Safari, iOS and physical speaker output. The audio tests render in
software on Chrome, Firefox and Linux WebKitGTK.
