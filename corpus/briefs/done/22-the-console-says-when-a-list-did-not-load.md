# Brief 22: The console says when a list did not load

**Depends on:** none.

**Builder:** Sonnet: three screens, one rule.

**Before you start:** run `brief-board guide`.

Filed 2026-12-22 by the second, deeper improvements sweep over the estate's repos. The code was read again before
filing. Line numbers are from that day.

## Context

The console tells "empty" apart from "didn't load". In three places it doesn't, and two of them state something false
about who can reach what.

- **An app's page**, `ui/src/pages/console/AppDetail.tsx:42`, passes an empty list while the grants load and when they
  fail. The page then says "Nobody. No account holds a grant in atrium, so nobody can use it", right under "1 grant
  names this app". The question before closing registration counts "The 0 people already holding a grant" (`:372`).
- **An account's page**, `ui/src/pages/console/AccountDetail.tsx:41`, does the same with the app list. The choice
  under Access has no app in it, and no error shows.
- **Opening the console while Ward is down**, `ui/src/pages/console/routes.tsx:38-40`, shows the sign-in form with no
  reason, also to someone whose console session is still open.

All three seen in a browser on 2026-12-22 with a 502 for the one request.

## Decisions

All settled. None is open.

- **"Nobody" shows only for a list that arrived and is empty.** While it loads: "Loading the grants…". After a
  failure: the page's own `Alert`, "The grants did not load", with the message and a "Try again" button that reloads
  that list.
- **The question before closing registration** leaves the number out until the list is there: "Everyone already
  holding a grant here keeps it."
- **The app choice is disabled until the list is there**, with the same kind of alert and button.
- **The console's first check:** a 401 shows the form as today. Anything else shows the form with the notice "Ward
  didn't answer, so this page can't tell whether the console is open. Reload in a moment."

## Files you OWN

- `ui/src/pages/console/AppDetail.tsx`, `ui/src/pages/console/AccountDetail.tsx`, `ui/src/pages/console/routes.tsx`
  and new tests beside them

## Files you must NOT touch

- `ui/src/console-api.ts`, `ui/src/pages/console/ui/`, `api/`

## What to do

1. Write a test per screen with the request loading, failing and answering an empty list.
2. Pass the load result down instead of a list, and render the three cases.

## Acceptance

- With `/console/grants` answering 502, the app's page never says "Nobody" and never says "0 people". "Try again"
  brings the list.
- With `/console/apps` answering 502, the account's page shows the alert next to the choice.
- `npm run check` exits 0. Deploy step: `ward`, the owner's.

## Outcome

Done 2026-12-22, in the commit ending in "(brief 22)". Not deployed.

- The app's page and the account's page take the load result, not a list: loading, "did not load" with "Try again", or
  the list. The close-registration question has no number until the grants are there.
- The console's first check says "Ward didn't answer…" over the form for anything but a 401. `ConsoleLogin` now takes
  the notice's title too, so this one isn't headed "Signed out"; it reads "Console not checked".
- A test file per screen, and a walk of the three with a 502 against a scratch Ward.

