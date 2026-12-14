# Brief 13: Routine dependency updates, December 2026

**Depends on:** Step 1 waits for my-personal-skills 70 (house-style 1.9.0); the other steps don't.

**Builder:** Sonnet: pinned versions and the checks that prove them.

**Before you start:** run `brief-board guide`.

## Context

The image's Node, the SQLite binding, React Router and the docs site's build tools move to their current versions, so `npm audit` lists nothing. Every repo in the estate gets the same round this month.

## What changes

The set below was resolved on a copy of the lockfile, and `npm audit` lists nothing there. On 2026-12-12 that lockfile also went through an install, the typecheck, the tests and a build in a container on Node 26.15.0; Brief 14 has the result. No lint, no image build and no run on Node 24 yet; that is this brief's job.

| Package | Now | To | Where | Why |
|---|---|---|---|---|
| `better-sqlite3` | 13.0.3 | 13.2.0 | `api/package.json`, `shared-library/package.json` | SQLite 3.54.1, prebuilt bindings (no install script needed), a fix for a start that can hang on a DNS lookup |
| `react-router-dom` | 7.18.3 | 7.18.7 | `ui/package.json` | the current 7.18 release |

Add to `overrides` in the root `package.json`, keeping the entries already there:

```json
{
  "sockjs": {
    "uuid": "11.1.1",
    "websocket-driver": "0.8.3"
  },
  "css-what": "8.1.0",
  "react-router-config": {
    "react-router": "5.3.4"
  }
}
```

- `sockjs` and `css-what`: the docs site's build tools
- `react-router-config`: keeps Docusaurus's helper on its own `react-router` 5, so the root copy stays at 7.18.7

These follow inside the ranges the lockfile already allows: `body-parser` 1.20.9, `cross-spawn` 7.1.2, `follow-redirects` 1.16.3, `http-proxy-middleware` 2.0.12, `image-size` 2.3.0, `joi` 17.13.9, `minimatch` 11.0.12, `terser` 5.51.4, `websocket-driver` 0.8.3, `ws` 7.5.15 and 8.23.2.

| Image | Now | To | Why |
|---|---|---|---|
| Node, in `infrastructure/Dockerfile` | 24.22.1 | 24.24.0 | the current release of the line |

## Decisions

All settled. None is open.

- **The library keeps its version, 1.2.0.** Only its development packages change, so no app has to vendor it again.
- **Overrides stay exact**, as this repo writes them.
- **Node 26 comes next, in Brief 14.** 24.24.0 is the safe stop on the way, and the fallback. Built in one run, the two need one image build, after Brief 14.
- **If one new version breaks something a small change can't fix, leave that one at its old version**, finish the rest, and say so in the outcome and in a todo. Nothing here is worth a rewrite.
- **Never `npm audit fix --force`.** What it offers here are downgrades.

## What to do

1. House-style first, as its own commit: `npm run house-style:sync -- house-style-v1.9.0`, then `eslint` 10.17.0 and `typescript-eslint` 8.75.0 in the `package.json` beside it. Fix what the newer lint finds without lowering a rule.
2. Set the versions and the overrides above. Then `npm install --ignore-scripts`, and `npm update --ignore-scripts websocket-driver minimatch image-size uuid css-what react-router`, because a plain install keeps the old copies the lockfile already holds. Then `npm audit fix --ignore-scripts`.
3. Install scripts: `npm install-scripts ls`, then `npm install-scripts deny better-sqlite3`. Version 13 ships its binding, so it needs no approval; delete an old `better-sqlite3@...: true` line from `allowScripts`. Then `npm ci`, which has to pass with `strict-allow-scripts=true`.
4. The image, as its own commit: the new Node in the files named above. Then `grep -rn '24\.22\.1\|bookworm' --include='*.md' docs corpus/wiki README.md`: change the lines that say what runs today, and leave the dated ones.
5. Run `npm run check` at the root, and the docs build in `docs`.
6. Don't build the image: the controller does that after the hand-back.

## Files you OWN

- Every `package.json` named above, and `package-lock.json`
- `vendor/house-style/`, through the sync only
- `infrastructure/Dockerfile`
- `corpus/wiki/status.md`, the pages that name a version, `corpus/log.md`

## Files you must NOT touch

- The app's source, except where a new version's types or lint force a change. Name each one in the outcome.
- The lint rules and the compiler's flags, and any `.env`

## Acceptance

- `npm audit` reports 0, and `npm ci` passes with install scripts still blocked.
- The checks of the last step all exit 0, and the docs build reports no broken link.
- Against the local container: sign in with a password and through an app that uses Ward, sign out everywhere, and reset a password.
- `npm pack` of the library lists the same files as before.
- The controller's image build passes, its container answers its health check, and `node --version` in it says v24.24.0.
- The outcome names the owner step: deploy `ward` and its docs.
- `bash corpus/lint.sh` is clean.

## Outcome (2026-12-14)

Built in three commits: house-style 1.9.0 with `eslint` 10.17.0 and `typescript-eslint` 8.75.0 (no new lint error; the 401 warnings were already there), the dependency set, and the image on Node 24.24.0.

- `better-sqlite3` 13.2.0 in `api/` and `shared-library/`; `react-router-dom` 7.18.7; the four overrides added. The library stays at 1.2.0; only its `better-sqlite3` line changed in `shared-library/package.json`, so its packed files are the same.
- `react-router-config` kept resolving to the root `react-router` 7.18.7 (`npm ls` reported it invalid) until its lockfile entry was dropped and the install re-run; it now sits on Docusaurus's own 5.3.4.
- `allowScripts` already denied `better-sqlite3`, so `npm install-scripts deny` had nothing to do. `npm ci` passes with `strict-allow-scripts=true`.
- `npm audit`: 0 in the one lockfile (the root).
- `npm run check` exit 0: 76 test files, 1431 tests. The docs build (`npm run docs -w @ward/docs-site`) exit 0 with no broken link.
- No app source changed. No doc line named 24.22.1 or bookworm, so no wiki line changed.

**Not run:** the sign-in walk against the local container (it would need a rebuilt image), and the image build, health check and `node --version` (the controller's step). **Owner steps:** `node cli.ts ward all` from the vps-deploy checkout, once for Brief 13 and 14 together.
