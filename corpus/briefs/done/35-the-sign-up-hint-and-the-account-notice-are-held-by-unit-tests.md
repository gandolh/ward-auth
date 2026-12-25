# Brief 35: The sign-up hint and the account notice are held by unit tests

**Depends on:** none.

**Builder:** Sonnet: two small tests, no code change.

**Before you start:** run `brief-board guide`.

Filed 2026-12-24 from this repo's open todos, which the owner had read and asked to be built: stored data stays as it
is, and nothing a person sees changes without an approved drawing. The code was read again before filing. Line numbers
are from that day.

## Context

Brief 27 gave two places words that are true with and without a mail server: the hint under the email field of the
sign-up form, and the notice on the account page for an address that isn't confirmed. Both were read once in a
browser walk. No unit test holds either, so a later change can take the words, or the condition of the notice, away
without a test failing.

- The hint is `hint="Kept with your account. It isn't how you sign in."` at `ui/src/pages/Register.tsx:261`.
- The notice is at `ui/src/pages/Account.tsx:141-148` and shows when the account has an email address that is not
  verified (`unverified`, line 132).
- `ui/src/pages/Register.test.tsx` and `ui/src/pages/Account.test.tsx` name neither sentence. Read in the code.

## Decisions

All settled. None is open.

- **Tests only.** No sentence and no condition changes.
- **The hint:** it is on the sign-up form, and it is the description of the Email field for a screen reader if the
  field component links the two today. If it doesn't, the test holds the text alone and the hand-back says so.
- **The notice, three cases:** an address that isn't confirmed shows it, letter for letter as brief 27 wrote it. A
  confirmed address shows none. An account with no address shows none.
- **Stored data stays as it is:** test code only.

## Files you OWN

- `ui/src/pages/Register.test.tsx`, `ui/src/pages/Account.test.tsx`

## Files you must NOT touch

- `ui/src/pages/Register.tsx`, `ui/src/pages/Account.tsx`, `ui/src/lib/`, `api/`, `shared-library/`

## What to do

1. The test for the hint, with the page opened as the tests in that file open it.
2. The three cases of the notice, with the account answer the tests in that file already fake.
3. In a scratch edit, change one word of each sentence and turn the notice's condition around. Each edit fails a new
   test. Take the edits out.

## Acceptance

- Each scratch edit of step 3 fails one of the new tests, and the hand-back quotes the failures. None is committed.
- The tests that are in the two files today pass unchanged.
- `git diff --stat` names the two test files alone.
- `npm run check` exits 0.

## Outcome

Done 2026-12-25, in the commit ending in "(brief 35)". Test code only, nothing to deploy.

- The field component links a hint to its input, so the test finds the Email field by its name and its description.
- The notice has its three cases. The faked account answer can now carry an address.
- Six scratch edits, none committed: a changed word in the hint, a changed word in the notice, the hint no longer
  linked to its field, the notice's condition turned around, and each half of that condition taken away. Each failed
  the new test that it should, and the turned condition all three of the notice's.
- `npm run check` exits 0 on the code of briefs 31 to 35 together.
