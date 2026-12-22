# Brief 18: The tabs of one browser refresh in turn

**Depends on:** none.

**Builder:** Sonnet: one function, and two tests that are already there.

**Before you start:** run `brief-board guide`.

Filed 2026-12-22 by brief 17, which found both faults with a model of the code
([verify-sessions](../../../.claude/skills/verify-sessions/SKILL.md)). The fix was tried on a copy: both tests turned
green.

## Context

Someone with Ward's account page open in two tabs, back after more than 15 minutes, is told in one of them "You're signed
out. Sessions end after a while, and this one has." The session is fine, and a reload shows the account. Restoring a
browser with both tabs is the usual way to get there.

1. Both tabs ask `GET /session`. The access cookie has run out, so both hear that nobody is signed in.
2. Both send `POST /refresh` with the same token. Ward gives the first a new token and refuses the second. Within ten
   seconds that is a lost race, so the session and the cookies stay (`api/src/auth/refresh.ts`, `raceSuccessor`).
3. The second tab asks `GET /session` once more, ignores the answer and shows "You're signed out"
   (`ui/src/lib/session.ts:40-47`).

With three tabs it can be worse. The third refreshes with the new token before the second tab's request reaches Ward. The
second then shows a token that is two steps old, which Ward can't tell from a copied one, so it ends the session:
signed out in every tab, and in every app. That needs one request to be slower than two others together, so it
is rare.

## Decisions

All settled. None is open.

- **The tabs take turns.** `readSession` runs `read()` inside `navigator.locks.request("ward-session", …)`. The second tab
  then asks `/session` after the first one has its cookies, hears that it is signed in, and never refreshes.
- **Ten seconds is the longest a tab waits for its turn** (`signal: AbortSignal.timeout(10_000)`). After that, or in a
  browser without Web Locks, it reads as today.
- **Not: only believing step 3's answer.** The refusal can arrive before the first tab's cookies, so the tab would still
  say "You're signed out" (`Sessions.looks-again.cfg`).
- **Not: a softer rule in Ward.** The ten seconds and the end of a session after an old token stay.
- **Any other caller of `refresh()` takes the same turn.** Today `readSession` is the only one.

## Files you OWN

- `ui/src/lib/session.ts`
- `ui/src/lib/session.replay.test.ts`: only the two `.fails`
- `.claude/skills/verify-sessions/`

## Files you must NOT touch

- `api/`, `shared-library/`

## What to do

1. Change `readSession`. Both `it.fails` tests turn red: remove `.fails`.
2. Follow "When brief 18 is built" in the skill, then
   `node vendor/house-style/bin/check-models.mjs sync verify-sessions`. It needs Java 11 or later.

## Acceptance

- `ui/src/lib/session.replay.test.ts` passes without `.fails`.
- `check-models.mjs run` gives the recorded result for every config, with every `today` config holding.
- In a browser: two tabs on the account page with only the refresh cookie left, loaded together, both show the account.
- `npm run check` exits 0. Deploy step: `ward deploy`, the owner's.

## Outcome

Done 2026-12-22, in the commit ending in "(brief 18)". Not deployed.

- **`readSession` takes a turn.** `readInTurn` in `ui/src/lib/session.ts` runs `read()` inside the `ward-session` Web
  Lock. Without Web Locks, or after ten seconds of waiting, it reads out of turn. (The wait became five seconds the
  same day: ten was as long as Ward's grace for a replaced token.)
- **The replays** pass without `.fails`, and both failed again with the lock taken out.
- **The model:** the three `today` configs have `OneByOne = TRUE` and hold. `Sessions.looks-again.cfg` keeps
  `OneByOne = FALSE` and still breaks. The skill says what the model leaves out: a ten-second wait that ran out, and a
  browser without Web Locks.
- **In a browser,** against a local Ward with a made-up account: two tabs loaded together with only the refresh cookie
  left both showed the account, with one refresh, three times out of three.
- `docs/user-flows.md` lost the red state from "A tab that comes back after a long time".

Deploy: `node cli.ts ward deploy`, from the vps-deploy checkout.
