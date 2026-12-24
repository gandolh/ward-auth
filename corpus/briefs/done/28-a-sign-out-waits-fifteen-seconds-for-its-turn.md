# Brief 28: A sign-in, a sign-out and a password change wait fifteen seconds for their turn, and a page says only what it knows

**Depends on:** brief 27 (both change `ui/src/pages/Account.tsx`).

**Builder:** Opus: the order in which the tabs of one browser write the session cookie.

**Before you start:** run `brief-board guide`, then read `.claude/skills/verify-sessions/SKILL.md`.

Filed 2026-12-23 from a review of the turns that Ward's tabs take. The code was read again before filing. Line numbers
are from that day.

## Context

**The wait.** The tabs of one browser take turns with every request that writes the refresh cookie (`inTurn`,
`ui/src/lib/session.ts:81`). Three buttons wait there: "Sign in" (`signIn`, `:119`), "Sign out" (`signOut`, `:123`) and
"Change password" (`changePassword`, `:128`). The wait has no limit of its own. The longest turn is a page that reads its
session while Ward hardly answers: 10 seconds for `/session`, 60 for the refresh (`REFRESH_TIMEOUT_MS`,
`ui/src/lib/api.ts`), 10 for `/session` again. With 10 more for its own request, a button can stay on "Signing out…" for
90 seconds and then say that Ward didn't answer.

The page's own read of the session already has such a limit: five seconds (`readInTurn`, `:94`).

**The words.** After a sign-out with no answer, the account page says "You're still signed in here."
(`ui/src/pages/Account.tsx:493`) and the console "The console is still open." (`ui/src/pages/console/routes.tsx:143-144`).
A page that got no answer can't know that: the sign-out may have arrived.

## Decisions

All settled. None is open.

- **Wait less, and say nothing new.** A turn is that long only when Ward itself hardly answers, so the button's own
  request would most likely fail as well. The buttons already say "Signing in…", "Signing out…" and "Changing…" while
  they wait. A line about another tab would explain something the person can't act on.
- **The limit is 15 seconds.** It has to be longer than `ANSWER_TIMEOUT_MS`, 10 seconds, so that a button behind one
  request with no answer still gets its turn. The test at `session.test.ts` "keeps the next request waiting only until a
  request that gets no answer runs into its limit" fails with a limit of 10. The longest wait goes from 90 seconds to 25.
- **When the turn doesn't come, nothing is sent.** Never send out of turn: the `SecondSignIn` model shows what that
  breaks.
- **No new message.** `inTurn` throws the wait's own error, which no page takes for a `WardApiError`. The sentences that
  the pages have for that are true when nothing was sent: "Sign-in didn't work. Try again in a moment." and "The password
  wasn't changed. Try again in a moment."
- **The console's sign-out takes no turn** and has its own cookie. Only its words change.

## The words, letter for letter

- The account page: `You may still be signed in here. Ward didn't answer. Try again in a moment.`
- The console, title: `Sign-out not confirmed`. Text: `The console may still be open. Ward didn’t answer. Try again in a
  moment.`

## Files you OWN

- `ui/src/lib/session.ts`, `ui/src/lib/session.test.ts`
- `ui/src/pages/Account.tsx` (the sign-out), `ui/src/pages/Account.test.tsx`
- `ui/src/pages/console/routes.tsx` (the alert), `ui/src/pages/console/routes.test.tsx`
- `.claude/skills/verify-sessions/SKILL.md` ("What it covers") and `model.json` (written by `sync` only)
- `docs/docs/sessions.mdx` ("One browser, one session")

## Files you must NOT touch

- `api/`, `shared-library/`, the `.tla` and `.cfg` files, `ui/src/lib/session.replay.test.ts`, `ui/src/lib/api.ts`,
  `readInTurn` and its five seconds

## What to do

1. Tests first, with `holdTheTurn` and the shortened `AbortSignal.timeout` that `session.test.ts` already uses. When the
   turn doesn't come: `signIn`, `signOut` and `changePassword` each reject, and send nothing. On the account page, "Sign
   out" says the new sentence, the button works again, and the next press signs out.
2. In `session.ts`, one constant for the limit, and pass `AbortSignal.timeout` with it to the three calls of `inTurn`.
   For `changePassword`, make the signal inside the function given to `withSession`, because that one can run twice.
   Correct the comment above `inTurn` (`:76-80`), which says that the wait has no limit.
3. Change the words, and the tests that hold them (`Account.test.tsx:130`, `routes.test.tsx:53`). `routes.test.tsx:112`
   looks for `/still open/`, which the new words no longer contain: make it `/may still be open/`, or it proves nothing.
4. The model has no step for a request that is never sent, and needs none: such a request writes no cookie. Say so in one
   line under "What it covers", run the model, then `sync` it. `check-models` already reports `session.ts` as changed
   before you start. That is one comment, changed on 2026-12-23, and your `sync` covers it.
5. In `sessions.mdx`, add one sentence: a request that waited 15 seconds for its turn is not sent, and the page says so.

## Acceptance

- The existing tests of `session.test.ts` and all of `session.replay.test.ts` pass unchanged.
- `node vendor/house-style/bin/check-models.mjs run verify-sessions` gives every recorded result.
- In a real browser with two tabs of a local Ward: hold the turn from the first tab's console with
  `navigator.locks.request("ward-session", () => new Promise(() => {}))`, then press "Sign out" on `/account` in the
  second. After 15 seconds the page has the new sentence and the network list has no `/refresh/logout`. Close the first
  tab and press again: the sign-in page opens.
- A screenshot of both alerts at 390x844, account page and console.
- `npm run check` exits 0. Deploy step, the owner's: `ward deploy`.

## Outcome

Done 2026-12-24, in the commit ending in "(brief 28)". Not deployed: `ward deploy`.

- "Sign in", "Sign out" and "Change password" wait 15 seconds at most for their turn (`TURN_TIMEOUT_MS`,
  `ui/src/lib/session.ts`). When the turn doesn't come, nothing is sent, also not later when the other tab lets go, and
  the page says that it didn't work. The next press goes through once the turn is free.
- The longest wait of a sign-in and a sign-out goes from 90 seconds to 25. A password change can go twice, with a renewal
  of the session in between, and each time has its own 15 seconds, so it can take longer when Ward hardly answers.
- After a sign-out with no answer the account page says "You may still be signed in here." and the console "The console
  may still be open.", under the title "Sign-out not confirmed".
- `verify-sessions`: every run gave its recorded result. No model changed.
- `ui/src/pages/console/AccountDetail.test.tsx` held the console's old title too, and holds the new one.
