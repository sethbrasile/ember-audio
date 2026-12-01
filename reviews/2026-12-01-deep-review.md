---
status: final
mode: pre-delivery
scope: ember-audio 1.0.1 and the parallel master fix for issue 64
reviewed: 97693860926eab9815d76848413d05db4be354b2
first_repair: 28803a4fe421d2c6e1da61ef67cb4012021a8198
release_candidate: bd5d6d645615ef0e2d14f07c23496625109fc1a7
master_candidate: d1cbb12
---

# Ember Audio 1.0.1 release review

## Final release decision

Ready for maintainer approval. The corrected release tree on v1 is 15afe72. Its 16 post-merge CI jobs passed. The replacement stage contains 53 files. The archive downloaded from npm matched the verified local tarball byte for byte, with SHA-256 ad8e983f7f8cd02bfd22c3c2621289c258a750085250ceff278d02f7a5bb9131. The first stage was rejected. The public latest tag remained 1.0.0. The separate master repair at d1cbb12 passed all 12 CI jobs and remains on its PR branch. [Final release CI](https://github.com/sethbrasile/ember-audio/actions/runs/46757447175) · [Final master CI](https://github.com/sethbrasile/ember-audio/actions/runs/46757251102)

## Initial review

The November 24 candidate passed its compatibility matrix and still had three audible routing regressions. Seth approved repairing the release branch and the separate master PR. Further comparison on the master PR identified a fourth regression affecting custom routing arrays. The follow-up records below track both release candidates.

## Findings and repairs

| Finding | Evidence before repair | Acceptance test |
| --- | --- | --- |
| High. Editing a playing oscillator replaced its source. An immediate stop threw and the tone continued. | On Ember 4.10 with async observers, 1.0.0 rendered silence. The candidate threw InvalidStateError and rendered a peak near 1.0. Linux WebKit also reproduced the failure. The original sync mode already had this behavior. Both PRs are affected. | A routing edit retains the started node and its automation. Stop works even when the application replaces that connection. A scheduled buffer can be rerouted, overlap another play and stop at the requested sample. |
| High. Removing one sound’s destination silenced another sound using the same output bus. | The sounding voice had a peak of 1.0 on 1.0.0 and 0.0 on the candidate. Chrome and Linux WebKit reproduced this. | Keep the common link until its last sound releases it. Exercise both the second voice and release of the final link. |
| High. Editing the default route disconnected a separately wired splitter output from a merger. | The app’s right channel fell from about 0.7071 to silence. 1.0.0 preserved the right channel but leaked audio into the left path. | Mute the default left channel and retain 0.7071 on the app-managed right channel. Match the exact output and input ports when disconnecting. |
| Medium. Upgrade guidance for request mocks and asynchronous loads was missing from the package. | Real Chrome requests in Ember 4.10 bypassed Pretender 2.0.0. Versions 2.1.0, 2.1.2 and 3.4.7 intercepted the request. With a delayed WAV, Ember’s settled() returned before the load completed. Awaiting asSound() yielded 4,800 decoded frames. | The shipped README names the tested mock versions and shows users how to await the terminal load method. |

The routing failures were found using real offline audio buffers. Chrome ran comparative source probes against both revisions. The WebKit control restored the v1 oscillator and routing code in the same test app. It confirmed the older left-channel leak while isolating the new right-channel regression. These are independent physical effects, so checking only for nonzero total output would miss them.

## Custom routing arrays

High. The first 1.0.1 archive threw on a documented Ember MutableArray implementation. Assigning an ArrayProxy worked on the published 1.0.0. Numeric indexing in the new routing logic treated the next node as undefined. Iterating consecutive elements fixed setup, but a separate WebKit check showed that on Ember 3.16 a synchronous observer could still see the proxy’s old cached elements during insertion. The newly inserted effect was unusable even after Ember settled.

PR 70 reads the proxy’s public arranged order and its objectAtContent projection during graph edits. The regression test supplies an ArrayProxy, inserts an effect and uses its node immediately, starts playback, removes the panner and checks that both channels reach the expected level. Only addon/mixins/connectable.js differs in the replacement tarball. The 53 files in the 32,562-byte archive match commit bd5d6d6. SHA-256 is ad8e983f7f8cd02bfd22c3c2621289c258a750085250ceff278d02f7a5bb9131. [PR 70](https://github.com/sethbrasile/ember-audio/pull/70)

The replacement merged into v1 as 15afe72 after all 16 PR jobs passed. The merged tree matches bd5d6d6. The replacement passed all 272 tests and 480 assertions in each observer mode on Linux WebKitGTK 2.52.6 and Ember 3.16.10. On the master line a live panner removal had also left two physical routes to the output. At gain 0.5 the previous implementation produced approximately 0.854 per channel. The repair produced 0.5 after removal, then silence on stop. The master PR now shares the link reconciliation and ArrayProxy fixes, including a test that edits the proxy during playback. All 112 local Chrome tests passed in each observer mode. [Master PR](https://github.com/sethbrasile/ember-audio/pull/68)

## First release candidate

The review initially cleared 28803a4 for staging. The ArrayProxy finding superseded that verdict before public release. All three original release blockers have regression coverage and passed on the repaired candidate. GitHub completed all 16 jobs on the v1 PR and all 12 jobs on the master PR. The v1 matrix spans Ember 2.18 through 7.4, with the five modern configurations installing the packed addon into newly generated apps. The consumer jobs include Chrome, Firefox and Vite. Master’s branch lock is independent of the v1 release. [Release CI](https://github.com/sethbrasile/ember-audio/actions/runs/46753545593) · [Master CI](https://github.com/sethbrasile/ember-audio/actions/runs/46753540764)

## Release evidence

- PR 69 includes six new real-audio cases. In WebKitGTK 2.52.6 on Linux, Ember 3.16.10 passed 271 tests and 477 assertions in each observer mode on the repaired source. The local run used the classic test app. Apple Safari on macOS and iOS, historical prefixed Web Audio and physical speaker output were outside the run.
- PR 68 passed 107 tests on Chrome with Ember 4.10 in each observer mode. A separate renderer reproduced the previous stuck oscillator and measured zero after the repair.
- The first npm 1.0.1 archive contains 53 files and is 32,360 bytes. Every file byte-matched release commit 28803a4. SHA-256 is 1a1796c1c86c30792500f5c272e3f4bf2d948a6943a3b378c3e920aa911b9874. The npm publish dry run accepted this archive. The published 1.0.0 archive contains 136 files, including 82 coverage files removed in 1.0.1.
- A clean npm consumer dependency resolution with install scripts disabled reported 13 affected packages for 1.0.1 (six low, six moderate, one high, zero critical), down from 63 for 1.0.0 (20 high, 25 critical). The remaining high advisory applies to tmp through ember-cli-babel’s build dependencies. Browser playback does not invoke tmp. No dependency overrides were introduced. These counts are advisory data for the resolved trees as of December 1, 2026. [tmp advisory](https://github.com/advisories/GHSA-ph9p-34f9-6g65)
- Seth authorized merging and staging on December 1. PR 69 merged as dda8b58, with a Git tree identical to 28803a4. The maintainer account staged the verified tarball. npm reported the version as staged, and the archive downloaded from the registry was byte-identical to the tested archive. The public latest tag still pointed to 1.0.0. Maintainer approval publishes 1.0.1. All 16 checks on the merged tree passed. One Ember 3.20 job needed a retry after Chrome timed out before the test runner connected. The master branch remains locked separately. [Post-merge CI](https://github.com/sethbrasile/ember-audio/actions/runs/46754481092)

## Scope and decisions

The published v1 API, native fetch migration, supported Ember versions and both observer modes remain the release targets. The review preserved the existing failed-load behavior and independent overlapping plays. Earlier left-pan clamping and the prefixed Safari fallback remain outside the release delta. The request mock experiment used real Pretender in an Ember runtime. Full Mirage integration was outside its scope.

The runtime review read addon/mixins/connectable.js, addon/mixins/playable.js, addon/classes/connection.js, addon/classes/oscillator.js, addon/classes/sound.js, addon/classes/sampler.js, addon/services/audio.js, addon/utils/stereo-panner-node.js, addon/index.js, addon/classes/index.js, addon/mixins/index.js and addon/utils/index.js. Test and release review read tests/unit/real-audio-test.js, tests/unit/mixins/connectable-test.js, tests/helpers/context-mock.js, tests/unit/observer-mode-test.js, package.json, README.md, index.js, .github/workflows/ci.yml, scripts/test-consumer.sh, the master issue-64 plan, both PRs and issue 64. The artifact comparison checked every file in both npm archives.

The review used three independent reviewers and a lead verifier. Token usage was unavailable. The three initial routing findings and the subsequent ArrayProxy issue were independently reproduced. No previous review index existed in this checkout. Seth confirmed the cross-branch repair scope on December 1.
