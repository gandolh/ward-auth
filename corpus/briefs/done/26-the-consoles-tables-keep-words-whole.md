# Brief 26: The console's tables keep words whole on a phone

**Depends on:** none.

**Builder:** Sonnet: two style rules and a look at every console page.

**Before you start:** run `brief-board guide`.

Filed 2026-12-22 by the second, deeper improvements sweep over the estate's repos. The code was read again before
filing. Line numbers are from that day.

## Context

On a phone, the console's tables cut short words into pieces. The Apps list shows "atrium" as "atr / ium", and an
app's page shows "superuser" over five lines.

`look.id` (`ui/src/pages/console/looks.ts:43`) allows a break anywhere in a name or a code, so a table squeezes that
column to three letters. The Apps table already sits in a box that scrolls sideways (`tableScroll`, `:52`) and never
needs to.

One more thing makes a page wider than the screen: the button "Delete <username>" is a single line that can't break
(`btn`, `:136`, used in `AccountDetail.tsx:275`). With 192 characters the page was 1099 px too wide on a phone. By eye
it starts at about 33 characters. Both seen in Chromium at 390x844 on 2026-12-22.

## Decisions

All settled. None is open.

- **Inside a table, a name or a code never breaks in the middle.** The table scrolls sideways in its box. Outside a
  table the break stays, because a long id in a sentence must not widen the page.
- **Every console table sits in the scrolling box.**
- **The delete button says "Delete this account".** The name stands in the page's heading and in the question that
  follows.
- **The question's text may break a long name anywhere.**

## Files you OWN

- `ui/src/pages/console/looks.ts`, the console's pages with a table, `ui/src/pages/console/AccountDetail.tsx`, and
  their tests

## Files you must NOT touch

- `api/`, the sign-in, register and account pages

## What to do

1. List the tables in the console and which of them have the scrolling box.
2. Change the two rules and the button's text.
3. Look at every console page with a username of 192 characters, a session id and an app name with Romanian letters.

## Acceptance

- At 390x844 and 1280x800, in light and dark, no console page is wider than the screen and no app name or role is cut.
- A keyboard can scroll a table that is wider than its box.
- `npm run check` exits 0. Deploy step: `ward`, the owner's.

## Outcome

Done 2026-12-22, in the commit ending in "(brief 26)". Not deployed.

- A name or a code in a table stays on one line, and every console table sits in a box that scrolls sideways and takes
  keyboard focus, the accounts table included. An audit row's detail lines stay whole too.
- The delete button reads "Delete this account". A long username now wraps in the page's heading, the phone's account
  list, the alerts and the confirmation dialog, whose confirming button still names the account.
- Screen-reader labels in a table's last column widened the page; the scrolling box holds them now.
- Looked at in Chromium at 390x844 and 1280x800, light and dark, with a 192-character username, live sessions and a
  Romanian app name: no console page is wider than the screen.


Added 2026-12-22, after a review: a name with hyphens stays on one line in a table too, and the focus ring of the
accounts table is drawn inside its card. Looked at in Chromium at 390x844 and 1280x800, light and dark.
