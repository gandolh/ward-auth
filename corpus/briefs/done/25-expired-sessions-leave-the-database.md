# Brief 25: Expired sessions leave the database

**Depends on:** none.

**Builder:** Sonnet: one timer moved, two calls added.

**Before you start:** run `brief-board guide`.

Filed 2026-12-22 by the second, deeper improvements sweep over the estate's repos. The code was read again before
filing. Line numbers are from that day.

## Context

Ward deletes sessions and confirmation links once they have expired. The docs say so today, but nothing does it.

`deleteExpiredRefreshTokens` (`api/src/db/refresh-tokens.ts:158`) and `deleteExpiredVerificationTokens`
(`api/src/db/verification-tokens.ts:101`) are called only from tests. `docs/docs/data.mdx:91` and the comment in the
first migration say that expired rows are swept on a schedule. Only the sign-in provider's own rows are
(`api/src/oidc/routes.ts:44-46`), and only after the first app sign-in since the start.

Checked on 2026-12-22: 5000 expired sessions and 500 expired confirmation rows were all still there after a restart
and a sweep. The rows grow slowly, one per renewal, so nothing is slow yet. The confirmation rows hold email addresses
of people who may never have confirmed them.

## Decisions

All settled. None is open.

- **One plugin, `api/src/plugins/expiry-sweep.ts`**, sweeps all three kinds when the server is ready and every 10
  minutes after. The timer in `api/src/oidc/routes.ts` goes.
- **A failing sweep is logged as a warning** and tried again at the next turn, as today.
- **One log line per sweep that deleted something**, with the three counts.
- **The audit log is not touched.**

## Files you OWN

- `api/src/plugins/expiry-sweep.ts` and its test, `api/src/app.ts`, `api/src/oidc/routes.ts`

## Files you must NOT touch

- `api/src/db/`, `api/src/auth/refresh.ts`, the migrations

## What to do

1. Write the test: expired and live rows of each kind, and a fake clock.
2. Add the plugin, register it, and take the old timer out. Clear the new one when the server closes.

## Acceptance

- After a start, the expired rows are gone and the live ones are there, with `WARD_OIDC_ISSUER` set and unset.
- Removing one of the three calls makes a test fail. Today removing the only sweep call breaks none.
- `npm run check` exits 0. Deploy step: `ward`, the owner's.

## Outcome

Done 2026-12-22, in the commit ending in "(brief 25)". Not deployed.

- `api/src/plugins/expiry-sweep.ts` sweeps expired session tokens, confirmation rows and the sign-in provider's rows
  when the server is ready and every 10 minutes after, with or without `WARD_OIDC_ISSUER`. The provider's own timer is
  gone.
- A session's tokens all carry the expiry of its sign-in, so they are deleted together, once the session is over.
- 5000 expired sessions and 5000 expired confirmation rows were deleted in 217 ms, before the server listens.
- A confirmation link opened after its row is gone answers "Link not valid" (`invalid_token`), no longer "Link
  expired" (`expired_token`).


Added 2026-12-22, after a review: the "Link not valid" page says that the link may have expired or been used already,
and that the account still works. The JSON answers are unchanged.
