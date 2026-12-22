# Brief 21: A failed sign-in with Ward is in the log

**Depends on:** none.

**Builder:** Sonnet: one listener and its tests.

**Before you start:** run `brief-board guide`.

Filed 2026-12-22 by the second, deeper improvements sweep over the estate's repos. The code was read again before
filing. Line numbers are from that day.

## Context

When an app's "Sign in with Ward" fails, Ward's log says why. Today it holds only "request completed" with a status.

The sign-in runs inside the `oidc-provider` package. It reports its failures as events, and nothing in
`api/src/oidc/provider.ts:170-182` listens. Checked on 2026-12-22 with made-up data:

- an app with the wrong client key: 401, and no line that says so
- an address missing from the app's list: 400, and no line that says so
- a database error: the page says "oops! something went wrong", status 500, and the log has no error line at all. The
  same database error in Ward's own `/login` is logged with its message.

So the one failure that stops people in about 12 apps at once leaves no trace in Ward, and the app is told only
`server_error`.

## Decisions

All settled. None is open.

- **Listen to `server_error`, `authorization.error`, `grant.error`, `end_session.error` and
  `end_session_confirm.error`** on the provider. All five are in the installed 9.12.2.
- **`server_error` is logged at `error` with the error object. The others at `warn`**, with the event's name, the
  client id, `error`, `error_description` and `error_detail`. `access_denied` and `login_required` are normal answers
  and go at `info`.
- **Never the request's parameters, body, headers or address.** They hold codes, assertions and tokens. The client id
  is taken from `ctx.oidc.client`, or from the parameter cut to 64 characters.
- **`createWardProvider` gets the log as an argument** from `api/src/oidc/routes.ts:41`.
- **No audit rows.** Anyone can send a bad request, and the audit log is never emptied.

## Files you OWN

- `api/src/oidc/provider.ts`, `api/src/oidc/routes.ts`, `api/src/oidc/oidc.test.ts`

## Files you must NOT touch

- `api/src/oidc/interaction.ts`, `api/src/db/`, `ui/`, `shared-library/`

## What to do

1. Write tests that read the log for the three cases above and for a sign-in the person cancels.
2. Add the listener in one small function.

## Acceptance

- Each of the three cases writes exactly one line that names the app and the reason. The database error's line is at
  level `error` and holds its message.
- A test sends a made-up code, verifier and assertion, and finds none of them in the log.
- `npm run check` exits 0. Deploy step: `ward`, the owner's.

## Outcome

Done 2026-12-22, in the commit ending in "(brief 21)". Not deployed.

- `logProviderErrors` in `api/src/oidc/provider.ts` listens to the five events; each log line has an `event`, a `client`
  and, except for `server_error`, `error`, `error_description` and `error_detail`.
- The tests read the lines pino wrote, for a wrong client key, an unlisted return address, a database error, a cancel,
  a long unknown client id, and made-up codes, verifiers and assertions, none of which appear.
- `error_description` is the provider's own text. One of them, `origin … not allowed for client`, quotes the `Origin`
  header of a cross-origin token request, which no estate app sends.
- Docs: "When a sign-in fails" on the OIDC page.

