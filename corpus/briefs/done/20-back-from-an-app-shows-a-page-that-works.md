# Brief 20: Back from an app shows a page that works

**Depends on:** none.

**Builder:** Sonnet: one page and one hook.

**Before you start:** run `brief-board guide`.

Filed 2026-12-22 by the second, deeper improvements sweep over the estate's repos. The code was read again before
filing. Line numbers are from that day.

## Context

Someone who presses Back after signing in to an app with Ward gets a page that says what to do. Today they get a dead
one.

- **The page is frozen.** Browsers restore the previous page as it was left. `ui/src/pages/Login.tsx` never sets
  `submitting` (`:88-102`) or `continuing` (`:143-146`) back after a success, so the only thing on the page is a
  disabled "Signing in…" or "Continuing…". Seen in Chromium at phone size on 2026-12-22, for the password form and for
  "Continue as".
- **A reload doesn't help either.** The sign-in it belongs to is over: used, or older than 10 minutes.
  `useInteractionClient` (`ui/src/lib/oidc.ts:29-50`) turns that 400 into `null`, the same as no answer. The page then
  asks for a password and promises "You'll go straight back to the app". The password is accepted, and only then comes
  "This sign-in has expired".

## Decisions

All settled. None is open.

- **A page restored by the Back button loads again.** On `pageshow` with `event.persisted` the sign-in page calls
  `window.location.reload()`. It also clears the password from the field.
- **A sign-in that is over says so before asking for a password.** When `/client` answers 400, the page shows the
  heading "This sign-in is over" and "Go back to the app and choose "Sign in with Ward" again.", with the link to the
  account page. No form.
- **No answer or a 5xx keeps the form**, as today.
- **The server doesn't change.**

## Files you OWN

- `ui/src/pages/Login.tsx`, `ui/src/lib/oidc.ts`, `ui/src/lib/oidc.test.ts` and a new test beside the page

## Files you must NOT touch

- `api/`, `ui/src/pages/console/`

## What to do

1. Make the hook tell three cases apart: found, over, no answer. Test each.
2. Add the `pageshow` listener and the new state of the page. Test both.

## Acceptance

- In Chromium at 390x844: sign in to an app, press Back, and the page shows "This sign-in is over". The same after
  "Continue as".
- A new sign-in started from the app works right after.
- With `/client` answering 502 the form still shows.
- `npm run check` exits 0. Deploy step: `ward`, the owner's.

## Outcome

Done 2026-12-22, in the commit ending in "(brief 20)". Not deployed.

- `useInteractionClient` (`ui/src/lib/oidc.ts`) tells found, `"over"` (400) and `null` (no answer, 5xx, a body it can't
  read) apart.
- `Login` reloads on a `pageshow` with `persisted`, after emptying the password, and shows "This sign-in is over" with
  no form.
- The page now waits for `/client` before it shows the form for an app's sign-in (it did only for the account chooser
  before), so a sign-in that is over asks for no password.
- Walked in Chromium at 390x844 with its back/forward cache on, against a scratch Ward and a stand-in app: both Backs
  show the new page, the next sign-in works, and a 502 from `/client` keeps the form.

