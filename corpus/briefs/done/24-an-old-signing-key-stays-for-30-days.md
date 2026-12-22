# Brief 24: An old signing key stays for 30 days

**Depends on:** none.

**Builder:** Sonnet: two texts, one constant and a page of docs.

**Before you start:** run `brief-board guide`.

Filed 2026-12-22 by the second, deeper improvements sweep over the estate's repos. The code was read again before
filing. Line numbers are from that day.

## Context

Ward tells the owner how long to keep the old signing key after a new one takes over. It says 15 minutes. It should
say 30 days.

15 minutes is right for Ward's own cookies. But each app keeps the ID token of the sign-in for as long as its session
lives, up to 30 days, and shows it to Ward for "Sign out of Ward too". Once the old key is gone, Ward answers that
with a 400 and an error page, and the person stays signed in to Ward. Reproduced on 2026-12-22 with two made-up keys.
With the old key kept, the same sign-out works.

The wrong advice is in `api/src/tokens/keygen.ts:28-31` and in the warning in `api/src/tokens/keys.ts:188-196`. No key
has been rotated yet. `corpus/wiki/open-questions.md` lists the runbook as missing.

## Decisions

All settled. None is open.

- **30 days for a planned rotation**, taken from `REFRESH_TOKEN_TTL_SECONDS`, which bounds every app session that came
  from Ward.
- **A leaked key is another case:** remove it at once. Nobody is signed out of an app. "Sign out of Ward too" fails
  until that person's next sign-in, and that is accepted.
- **The runbook goes into `docs/docs/configuration.mdx`** under "The signing key": both cases, step by step, with how
  to check that the new key is the one in use.
- **No code decides by date.** The warning at each start stays the reminder.

## Files you OWN

- `api/src/tokens/keygen.ts`, `api/src/tokens/keys.ts`, `api/src/tokens/tokens.test.ts`, `api/src/oidc/oidc.test.ts`,
  `docs/docs/configuration.mdx`, `corpus/wiki/open-questions.md`

## Files you must NOT touch

- `api/src/tokens/service.ts`, `api/src/oidc/provider.ts`, `shared-library/`

## What to do

1. Write the test: an ID token signed by the old key ends the Ward session while that key is in its slot.
2. Correct the two texts, write the runbook, and take the item off the open list.
3. Add one more test: signing out with an ID token whose session belongs to another person ends nothing. The check is
   at `api/src/oidc/provider.ts:191`, and no test notices when it is removed.

## Acceptance

- Neither text says 15 minutes, and the warning's number comes from the constant.
- The runbook's commands name files that `keygen` and `keys.ts` really use.
- `npm run check` exits 0. Deploy step: `ward` with its next change, the owner's.

## Outcome

Done 2026-12-22, in the commit ending in "(brief 24)". Not deployed.

- The keygen refusal and the start-up warning say 30 days, taken from `REFRESH_TOKEN_TTL_SECONDS`, and that a leaked
  key is removed at once.
- The runbook for both cases is in the docs site's configuration page, under "The signing key". The item is off the
  deferred list.
- Two new tests, each seen to fail: the old key offered to the provider ends the session, and the owner check on an ID
  token. Two existing assertions of the warning's and the refusal's text now expect 30 days.
