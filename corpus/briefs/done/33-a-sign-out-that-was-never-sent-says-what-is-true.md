# Brief 33: A sign-out that was never sent says what is true

**Drawing:** design/33-a-sign-out-that-was-never-sent-says-what-is-true/, approved 2026-12-25. Where a number here and
the drawing differ, the drawing wins.

**Depends on:** none.

**Builder:** Sonnet: one condition on the account page and the tests that hold its two sentences.

**Before you start:** run `brief-board guide`.

Filed 2026-12-24 from this repo's open todos, which the owner had read and asked to be built: stored data stays as it
is, and nothing a person sees changes without an approved drawing. The code was read again before filing. Line numbers
are from that day.

## Context

When another tab of the same browser holds the turn for 15 seconds, "Sign out" on the account page sends nothing and
shows "You may still be signed in here. Ward didn't answer. Try again in a moment." Ward was never asked, and the
person is certainly still signed in. The page can tell the two cases apart and should say the true one. A sentence of
Ward's own page changes, so this waits for its drawing.

`SignOut` in `ui/src/pages/Account.tsx:470-493` sets `failed` for every error that is not a 401 and shows one
sentence (line 493). `signOut` (`ui/src/lib/session.ts:128-130`) waits `TURN_TIMEOUT_MS` for its turn, and `inTurn`
(lines 86-95) then throws the wait's own error with nothing sent. Every failure of a request that did leave is a
`WardApiError` (`ui/src/lib/api.ts:83-103`), so the wait's error is the only one that is not. The test "whose turn
doesn't come sends nothing and says so" (`ui/src/pages/Account.test.tsx:178`) holds today's sentence for this case.
Read in the code; the words are brief 28's.

## To draw first

The account page at 390x844, light and dark, with the error notice above "Sign out" in the case that nothing was
sent. Proposed words, letter for letter:

`You're still signed in here. Try again in a moment.`

Beside it, unchanged, the notice for a sign-out that was sent and got no answer: "You may still be signed in here.
Ward didn't answer. Try again in a moment." The drawing shows both, so the owner sees the pair.

## Decisions

All settled. None is open.

- **Two sentences, by what the page knows.** An error that is no `WardApiError` means nothing was sent: the new
  sentence. Every other failure keeps today's sentence.
- **No word about another tab.** Brief 28 decided that: it explains something the person can't act on.
- **The words are the drawing's.** If the approved drawing has other words, those are built.
- **Only the account page.** The console's sign-out takes no turn (`ui/src/pages/console/routes.tsx:142-146`), so
  "Ward didn't answer" is true there. The words that apps share live in `shared-library/` and don't change: no
  version, no changelog entry.
- **Nobody is signed out or kept out by this.** The request, the turn and its 15 seconds stay as they are.
- **Stored data stays as it is:** no request changes, so nothing is written differently.

## Files you OWN

- `ui/src/pages/Account.tsx` (the notice in `SignOut`), `ui/src/pages/Account.test.tsx`
- `docs/docs/sessions.mdx` only if the approved words make its sentence "and the page says so" untrue

## Files you must NOT touch

- `ui/src/lib/session.ts`, `ui/src/lib/api.ts`, `ui/src/pages/console/`, `shared-library/`, `api/`,
  `.claude/skills/verify-sessions/`

## What to do

1. Search all of `ui/src` and `ui/e2e` for both sentences and for "Sign-out not confirmed": a test elsewhere can hold
   them.
2. Tests first. The test at line 178 expects the new sentence and that the old one is not on the page. The two cases
   "that fails (silent)" and "that fails (502)" keep the old sentence, unchanged.
3. The condition in `SignOut`.

## Acceptance

- The built page or window is captured beside the pictures in
  `design/33-a-sign-out-that-was-never-sent-says-what-is-true/`, and the outcome names every difference.
- The tests "that fails" and "that Ward answers with" in `ui/src/pages/Account.test.tsx` pass unchanged.
- In a real browser with two tabs of a local Ward: hold the turn from the first tab's console, press "Sign out" in the
  second. After 15 seconds the page shows the new sentence and the network list has no sign-out request. A picture at
  390x844 in light and dark matches the drawing.
- The e2e suite of the ui workspace passes. It was not run after brief 28.
- `npm run check` exits 0.

## Outcome

Done 2026-12-25, in the commit ending in "(brief 33)". Not deployed: `ward deploy`, the pages alone.

- `SignOut` keeps which of two failures it met. An error that is no `WardApiError` is the wait for the turn: "You're
  still signed in here. Try again in a moment." Every other failure keeps its sentence. No other file of the UI held
  either sentence. "Sign-out not confirmed" is the console's title and didn't change.
- The test for a turn that doesn't come expects the new sentence and not the old one, and failed before the change. With
  the new sentence for every failure, both "that fails" cases fail; with the old one for every failure, this test does.
- In Chromium, two tabs of a local Ward, the first holding the turn: at 14.999 seconds the button still says "Signing
  out…", at 15 the new sentence is there, and no request left the page. The walk moved the page's clock; nobody waited
  the real 15 seconds. With the first tab closed, a request that was cut off gave the old sentence, and the next press
  signed out.
- Captured at 390x844 in light and dark beside the drawing: the same words, line breaks and places. The only pixels
  that differ are at the edges of the notice's letters, 12 to 29 in a picture, from the drawing's compression.
- The browser suite passes, 66 cases. Its 38 picture cases are skipped unless a folder for them is named.
- `docs/docs/sessions.mdx` says that the page says so when nothing was sent. That is still true, so it didn't change.
