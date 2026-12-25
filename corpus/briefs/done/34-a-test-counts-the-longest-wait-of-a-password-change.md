# Brief 34: A test counts the longest wait of a password change

**Depends on:** none.

**Builder:** Sonnet: one test in a file that has the helpers for it.

**Before you start:** run `brief-board guide`.

Filed 2026-12-24 from this repo's open todos, which the owner had read and asked to be built: stored data stays as it
is, and nothing a person sees changes without an approved drawing. The code was read again before filing. Line numbers
are from that day.

## Context

"Change password" can stay on "Changing…" for about 135 seconds when the page's session has run out and Ward hardly
answers. Brief 28 brought a sign-in and a sign-out down to 25 seconds and did not count this path. Nobody has seen it:
the number is added up from the limits. This brief shows it with a test that counts those limits and changes nothing
else.

`changePassword` (`ui/src/lib/session.ts:134-136`) is `withSession` around a turn of `TURN_TIMEOUT_MS`, 15 seconds
(line 78). The first try: 15 for the turn and 10 for the answer (`ANSWER_TIMEOUT_MS`, `ui/src/lib/api.ts:78`). When
Ward answers `unauthorized`, `withSession` (lines 112-121) reads the session: 5 for that turn (`readInTurn`, lines
99-101), then in `read` (lines 37-65) 10 for the session, 60 for the refresh (`REFRESH_TIMEOUT_MS`,
`ui/src/lib/api.ts:81`) and 10 for the session again. Then the second try, 15 and 10. That is 135 seconds. Read in
the code, not run.

Whether a password change should give up sooner is the owner's question, and no part of this brief.

## Decisions

All settled. None is open.

- **Show it by counting, not by waiting.** The helper `ownClock` in `ui/src/lib/session.test.ts:187-199` already
  replaces `AbortSignal.timeout` and keeps every limit that was asked for. The test reads that list on the path
  "refused once, renewed, sent again" and expects eight limits that add up to 135,000 ms.
- **The test stays.** A later change that adds a wait to this path, or lengthens one, then fails it and has to say
  so.
- **No limit changes.** Each one has its reason in the code: the refresh waits 60 seconds because cutting it off can
  end the session.
- **A builder who can't get the path to ask for these limits stops** and hands back the list the test did record.
  Nothing is repaired on a guess.
- **Stored data stays as it is:** test code only.

## Files you OWN

- `ui/src/lib/session.test.ts`

## Files you must NOT touch

- `ui/src/lib/session.ts`, `ui/src/lib/api.ts`, `ui/src/lib/session.replay.test.ts`, `ui/src/pages/`

## What to do

1. In the group "a request whose turn doesn't come", let `ownClock` hand out its list. One new test beside "gives a
   password change that goes twice 15 seconds each time".
2. Run it. The list is 15, 10, 5, 10, 60, 10, 15, 10 seconds, in the order the page asks.

## Acceptance

- The new test passes and the hand-back quotes the list it recorded.
- With `TURN_TIMEOUT_MS` set to 16 seconds in a scratch edit the new test fails. The edit is not committed.
- The tests that are in `ui/src/lib/session.test.ts` today, and all of `ui/src/lib/session.replay.test.ts`, pass
  unchanged.
- `npm run check` exits 0.

## Outcome

Done 2026-12-25, in the commit ending in "(brief 34)". Test code only, nothing to deploy.

- The new test in `ui/src/lib/session.test.ts` recorded the list that was expected, on the calls `/account/password`,
  `/session`, `/refresh`, `/session`, `/account/password`: 15, 10, 5, 10, 60, 10, 15 and 10 seconds, 135 in all.
- `ownClock` fills a list that a test may hand it. The tests that were there didn't change and pass.
- With `TURN_TIMEOUT_MS` at 16 seconds the new test fails, and so do the three tests that wait 15 seconds for a turn.
  With one more reading of the session on the path the new test alone fails.
- Whether a password change should give up sooner is still the owner's question.
