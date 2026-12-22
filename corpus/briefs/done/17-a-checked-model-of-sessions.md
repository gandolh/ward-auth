# Brief 17: a checked model of sessions, and charts of the main flows

**Depends on:** my-personal-skills task 79 (house-style 1.11.0 and plugin 0.98.0).

**Builder:** Opus: it reads code where the order of steps matters, writes a model of it and judges what a broken rule
costs.

**Before you start:** run `brief-board guide`.

Filed 2026-12-22 by my-personal-skills after reading this repo's code (its wiki page `state-machines-2026-12-22.md`).
Nothing was run here.

## Context

Ward signs people in for every app. A session is a family of refresh tokens: each one is used once and replaced. A
session ends when the person signs out, changes the password or ends their other devices, when an admin ends it or
disables the account, and when a spent token is shown again. A session that outlives its end is access somebody should
no longer have.

The tests run this code in one order. A model runs it in every order: `create-formal-verification-skill` describes the
steps in TLA+, a small language for this, and its checker, TLC, tries each order and prints the shortest path that
breaks a rule. `statechart` draws a user flow as a checked Mermaid chart. Both come with the personal-skills plugin.
The rules for using them are one page, the house-style skill's `references/state-machines.md`. Read it first.

## Decisions

All settled. None is open.

- **This repo is public, so a finding about access is not written in it before its fix ships.** Tell the owner first,
  in the hand-back and nowhere else. The model, the replay and the brief for it are committed together with the fix.
  What holds is committed now. This goes before everything below.
- **One skill per subsystem:** `verify-sessions`, in `.claude/skills/`.
- **"Suspected" means read, not run.** It is a bug once TLC finds the path and a test replays it on the real code. One
  that doesn't happen is written down too, with the reason.
- **A rule that holds is a result.** The model stays, with a second config that breaks the rule, so that a later
  change to the code is checked against it.
- **No product code changes.** Each bug gets its own brief with the path, the harm and a fix the model has already
  passed. Its replay is a test that is expected to fail, so `npm run check` stays green until the fix is in.
- **TLC stays out of `npm run check`,** because it needs Java. `check-models.mjs` goes in: it fails when code changes
  under a model.

## `verify-sessions`: sessions

**What can happen at the same time.** Two tabs that refresh with one token. A sign-in, a refresh, a password change
and an admin's action on one account, all at the same time. The ten seconds in which a spent token is forgiven.

**The rules it must keep**

1. When an account's sessions are ended, by a new password, an admin or a disabled account, none of them is left,
   whatever else was under way.
2. A session has at most one usable refresh token.
3. A spent token shown again after the ten seconds ends its session. Within them, a tab that lost the race stays
   signed in.
4. A sign-out is never undone by a refresh that was under way.
5. An app sees that a session ended within the time the docs promise.

**Read first**

- `api/src/auth/refresh.ts`: `issueRefreshToken`, `rotateRefreshToken`, `completeRotation`, `handleReuse`,
  `raceSuccessor`
- `api/src/db/refresh-tokens.ts`: `claimRefreshToken`, `revokeFamily`, `revokeAllForSubject`
- `api/src/features/auth/routes.ts` and `api/src/features/account/routes.ts`: every route that opens or ends a session
- `api/src/features/admin/accounts.ts` and `sessions.ts`, `api/src/oidc/provider.ts` (sign-out through an app)

**Suspected**

This brief lists none, because the repo is public. The rotation reads well: it is one transaction.

The lockout counter was read too and gets no model. It counts tries that are still running in the same step that lets
one in, so there is only one order.

**Where a replay gets in.** `api/src/auth/refresh.test.ts` and the route tests in `api/src/features/` run on a real
SQLite file. Hold a step by holding the promise it awaits.

## The user flows

`docs/user-flows.md`, one chart for each, 20 arrows or fewer, in the words on the screen. Under each chart: what it
leaves out, and the commit it was read from.

| Flow | Chart these too |
|---|---|
| Sign in to an app with Ward | A wrong password, too many tries, an account without a grant for that app |
| Sign out my other devices, or change the password | What the other devices show, and when |
| An admin ends a session or disables an account | What the person sees |
| A tab that comes back after a long time | The refresh, the ten seconds, a session that ended |

## Files you OWN

- `.claude/skills/verify-sessions/`
- The replay: `api/src/auth/sessions.replay.test.ts`
- `docs/user-flows.md`, and its row in `docs/README.md`
- `vendor/house-style/` (the sync writes it) and `check:conventions` in `package.json`
- `corpus/`

## Files you must NOT touch

- Product code, and the tests that are there already
- A route, a cookie, a token format or an error body
- `docs/docs/`: the site's own pages. `docs/user-flows.md` stays beside them

## What to do

1. `npm run house-style:sync -- house-style-v1.11.0`, then `npm run check:conventions`. A new finding sits on a line
   with an apostrophe in its text and was always there: fix it in a commit of its own, the one change to product code
   this brief allows. If the tag doesn't exist, stop and tell the owner.
2. Read the files above, then write the skill by `create-formal-verification-skill`. Each step of the model has the
   name of its function. `<Model>.today.cfg` is the code as it is.
3. Write `model.json`: the files the model covers, and for each config `holds` or the rule it breaks. For a rule that
   holds today, add a config that breaks it. `node vendor/house-style/bin/check-models.mjs run` tells whether TLC
   agrees.
4. Replay each path on the real code, in the file named above.
5. For each bug: put the fix in the model, run it again, and file a brief in `corpus/briefs/todo/`.
6. `node vendor/house-style/bin/check-models.mjs sync <skill>`, then add
   `&& node vendor/house-style/bin/check-models.mjs` to the end of `check:conventions`.
7. Draw the flows by the `statechart` skill's `SKILL.md`.
8. In the wiki: a line in `status.md`, and in the page that describes this code what the model says about it.

## Acceptance

- `npm run check` passes.
- `node vendor/house-style/bin/check-models.mjs run` gives the recorded result for every config, and at least one
  config breaks a rule.
- Every rule above has an answer: it holds, or the owner has the path that breaks it.
- With one line changed in a covered file, `check-models.mjs` fails. Undo the line.
- `git diff` shows no change to product code outside step 1.
- Every chart in `docs/user-flows.md` shows on GitHub.

## Owner steps

- Before: merge my-personal-skills' branch, push the tag `house-style-v1.11.0`, update the plugin to 0.98.0.
- Before: Java 11 or later on the machine that builds this (`java -version`). TLC downloads itself.
- After: read what broke, if anything did, and say which fix goes first.

## Outcome

Done 2026-12-22, in the commit ending in "(brief 17)", after "house-style 1.11.0", which brought `check-models.mjs`
and no new finding.

- **`.claude/skills/verify-sessions/`** models the refresh, the sign-out, the console's endings and the tabs of one
  browser: nine configs, half a minute in all. Its `SKILL.md` lists each rule with the harm, what the model found and what
  it covers.
- **Two faults in the account page's refresh**, both ordinary: a tab says "You're signed out" while the session goes on,
  and with three tabs the session can end. [Brief 18](../todo/18-the-tabs-of-one-browser-refresh-in-turn.md) has
  the fix, checked in the model and tried on a copy.
- **The replays:** `api/src/auth/sessions.replay.test.ts` on the assembled service (7 tests), and one file more than the
  brief names, `ui/src/lib/session.replay.test.ts`, because those two faults are in the page (3 tests, 2 expected to
  fail). Each of the seven was seen failing on a copy with its rule broken.
- **`check:conventions` ends with `check-models.mjs`.** With one line changed in `refresh.ts` it failed and named the
  file; the line was put back.
- **`docs/user-flows.md`** has the four charts, each rendered with Mermaid 11.

`npm run check` exits 0: 1502 tests, 10 of them new. No product code changed, and nothing deploys.
