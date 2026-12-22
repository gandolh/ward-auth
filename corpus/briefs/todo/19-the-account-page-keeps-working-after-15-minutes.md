# Brief 19: The account page keeps working after 15 minutes

**Depends on:** brief 18, whose lock this one uses. Task 82 in vps-deploy changes the same page: build one after the
other.

**Builder:** Sonnet: one retry, two small form fixes and tests.

**Before you start:** run `brief-board guide`.

Filed 2026-12-22 by the second, deeper improvements sweep over the estate's repos. The code was read again before
filing. Line numbers are from that day.

## Context

Ward's account page can be left open and still used. Today, 15 minutes after it was opened, both of its actions answer
"You're signed out", though the person is signed in.

The access cookie lives 15 minutes and the refresh cookie 30 days. The page renews the first one only when it loads
(`ui/src/lib/session.ts:27-55`). After that, "Change password" and "Sign out my other devices" get a 401
`unauthorized`, and `ui/src/pages/Account.tsx:267-270` and `:390-393` read it as signed out. The three typed passwords
are lost. A reload shows the account again. Reproduced in a browser on 2026-12-22.

The person who hits this may be ending a stolen session, and the page tells them the opposite of what is true.

The password form has two smaller faults in the same function:

- Pressing the button with empty fields says "The password wasn't changed. Try again in a moment."
- After a successful change, a second try with a wrong password shows "Password changed" and "That's not your current
  password" together, because `done` is never set back (`:241`, `:261`).

## Decisions

All settled. None is open.

- **One look, one retry.** The three `/account` calls go through a helper in `ui/src/lib/session.ts`. On 401
  `unauthorized` it calls `readSession()` once. That renews the session in brief 18's turn, or finds that another tab
  already did. If the person is signed in, the helper sends the request again. The server answers that 401 before it
  reads the body or counts an attempt (`api/src/features/account/routes.ts:107-108`), so sending it twice is safe.
- **Nothing else calls `refresh()`.** `readSession()` stays its only caller, so the tabs keep taking turns.
- **If `readSession()` says signed out**, the page says so, as today. **If it says unreachable**, the action shows its
  normal "try again" error and the typed text stays.
- **Two calls at once share one renewal.** `readSession()` already does that.
- **Empty fields:** no request. Mark and focus the first empty field, the way the sign-in form does it
  (`ui/src/pages/Login.tsx:80-86`).
- **`done` is set back** when a new try starts.

## Files you OWN

- `ui/src/lib/session.ts` and its test, `ui/src/pages/Account.tsx` and a new test beside it
- `.claude/skills/verify-sessions/`, if its model has to follow

## Files you must NOT touch

- `api/`, `ui/src/console-api.ts`, `shared-library/`

## What to do

1. Write tests for the helper: 401 then renewed, renewed by another tab, renewal refused, renewal without an answer,
   two calls at once.
2. Add the helper and use it for `getAccount`, `changeOwnPassword` and `revokeOtherSessions`.
3. Fix the two form faults, each with a test.
4. Follow the `verify-sessions` skill, because `session.ts` is one of the files its model covers.

## Acceptance

- With only the refresh cookie left, "Change password" changes the password and "Sign out my other devices" says how
  many it ended.
- A wrong current password (401 `invalid_credentials`) is never sent twice.
- Empty fields send no request, and a success and an error never show together.
- `npm run check` exits 0. Deploy step: `ward`, the owner's.
