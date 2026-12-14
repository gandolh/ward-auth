# Brief 14: Node 26.15.0 and npm 11.21.3, in the image and locally

**Depends on:** Brief 13 (the security updates of 2026-12-12), which brings the `better-sqlite3` that runs on Node 26.

**Builder:** Sonnet: version numbers, and the checks that prove them.

**Before you start:** run `brief-board guide`.

## Context

Ward runs on Node 24, which now gets security fixes only. This moves the image, the local setup and the types to Node 26.15.0, with the npm 11.21.3 that comes with it.

Node 26 has been the version with long-term support since 2026-10-28, and it gets fixes until April 2029. Node 24 gets security fixes only, until April 2028. 26.15.0 is the newest 26, a security release from 2026-12-07. It brings npm 11.21.3, so npm needs no step of its own.

## What changes

| What | Where | Now | To |
|---|---|---|---|
| The repo's Node | `.nvmrc` | 24 | 26.15.0 |
| The image's Node | `infrastructure/Dockerfile` | `node:24.22.1-alpine` | `node:26.15.0-alpine` |
| The image's Node | `infrastructure/local/web.Dockerfile` | `node:24-alpine` | `node:26.15.0-alpine` |
| `engines.node` | `docs/package.json`, `package.json` | `>=22` | `>=26` |
| `engines.npm` | the root `package.json` | not set | `>=11.21.3` |
| `@types/node` | `api/package.json`, `shared-library/package.json` | 24.13.3 | 26.6.12 |

"Now" is what runs on 2026-12-12. Brief 13 moves the image to 24.24.0 first.

## What was tried

On 2026-12-12 a copy of this repo, with the lockfile Brief 13 will leave, ran on Node 26.15.0 in a Debian container. `npm ci`, the typecheck, the build and the typecheck with `@types/node` 26.6.12 passed, and npm left the lockfile as it was.

15 web tests failed, all for one reason. Node 26 has its own `localStorage`, which is `undefined` unless Node is given a file for it, and it hides the one the test environment (happy-dom or jsdom) sets up. The app itself is not affected: browsers have their own. These files failed:

- `ui/src/theme.test.tsx`

`execArgv: ["--no-experimental-webstorage"]` under `test` in the Vitest config that runs these files turns Node's version off. With it, all of them passed. Node 24 accepts the flag too.

`@types/node` 26.6.12 broke one more test, `shared-library/scripts/vendor.test.ts`: the types of `thread-stream` 4.2.0, under Fastify's logger, use a name that version dropped. `thread-stream` 4.2.1 fixes it and is inside the range the lockfile allows. With it, the test passed.

Not tried: the lint, the image, Alpine, and anything that needs a browser.

## Decisions

All settled. None is open.

- **npm 11.21.3, not 12.** It comes with Node 26. npm 12 comes with Node 27; before that, every image and machine would need an extra install step for it.
- **The exact version in `.nvmrc` and the image.** The two say the same number, so a check on the laptop and a run in the image use the same Node.
- **`engines` says `>=26`.** The repo is tested on 26 only, and npm then warns on an older Node.
- **The shared library's output doesn't change.** Its built files work on Node 24 and 26, so no app needs a new vendored copy for this.
- **If something here can't run on 26 and a small change doesn't fix it, stay on 24.24.0.** It has the same security fixes. Undo the version lines, say what failed in the outcome, and write a todo.

## What to do

1. `nvm install 26.15.0`. It installs beside the Node you have and doesn't change the default. Run every command below through `nvm exec 26.15.0`.
2. Set the versions in the table. Then `npm install --ignore-scripts`, and `npm ci`.
3. Add `execArgv: ["--no-experimental-webstorage"]` to the Vitest config that runs the files above.
4. `npm update --ignore-scripts thread-stream`, which takes it to 4.2.1, so that `vendor.test.ts` passes.
5. `git grep -nE "Node(\.js)? ?(>= ?)?2[0-5]|node:2[0-5]|24\.2[24]\.[01]" -- '*.md'`: change the lines that say what the repo needs or runs today (README, docs, wiki), and leave the dated ones.
6. Run `npm run check`, and the docs build in `docs`.
7. Don't build the image: the controller does that after the hand-back.

## Files you OWN

- `.nvmrc`
- The `package.json` files in the table, and their `package-lock.json`
- `infrastructure/Dockerfile`, `infrastructure/local/web.Dockerfile`
- The Vitest config, for `execArgv` only
- The lines in README, `docs/` and `corpus/wiki/` that name the Node version, and `corpus/log.md`

## Files you must NOT touch

- The app's source, except where Node 26 or its types force a change. Name each one in the outcome.
- Every other dependency, the lint rules, the compiler's flags and any `.env`.

## Acceptance

- `nvm exec` with no number, at the root, uses 26.15.0.
- `npm ci` and the checks of the last step exit 0 on it, and the number of tests is the same as before.
- The files listed above pass, with no change to the tests themselves.
- The controller's image build passes, the container answers its health check, and `node --version` in it says v26.15.0.
- `npm ls thread-stream` shows 4.2.1 or later.
- The library's built files are the same as before, byte for byte, or the outcome says what differs.
- The outcome names the owner step: deploy `ward`, once for this and Brief 13 together.
- `bash corpus/lint.sh` is clean.

## Outcome (2026-12-14)

Built in a01b32f. `.nvmrc` is 26.15.0; both Dockerfiles use `node:26.15.0-alpine`; `engines` says node `>=26` (root and docs) and npm `>=11.21.3` (root); `@types/node` is 26.6.12 in `api/` and `shared-library/`; `thread-stream` is 4.2.1. `nvm exec npm --version` at the root runs Node 26.15.0 with npm 11.21.3.

- `npm ci` and `npm run check` exit 0 on Node 26.15.0: 76 test files, 1431 tests, the same count as on Node 24 in Brief 13. Without the flag, the 15 tests of `ui/src/theme.test.tsx` failed over Node's own `localStorage`; `execArgv: ["--no-experimental-webstorage"]` in the root `vitest.config.ts` cured them, with no change to a test.
- The new `@types/node` made lint flag two `as string` casts on `privateKey.export(...)` as unnecessary (the call now returns a string by itself): `api/src/tokens/keygen.ts:18` and `api/src/tokens/tokens.test.ts:277`. Both casts are removed; nothing else in source changed.
- The shared library's built files are the same byte for byte (4 files, built on Node 24 and on 26).
- The docs build exits 0 with no broken link. `npm audit` reports 0. README's line about the Node version changed; no wiki page named one.

**Not run:** the image build, health check and `node --version` in it (the controller's step). **Owner steps:** `node cli.ts ward all` from the vps-deploy checkout, once for Brief 13 and 14 together.
