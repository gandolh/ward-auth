# Brief 23: The audit log names every event

**Depends on:** none.

**Builder:** Sonnet: a table of words and one test.

**Before you start:** run `brief-board guide`.

Filed 2026-12-22 by the second, deeper improvements sweep over the estate's repos. The code was read again before
filing. Line numbers are from that day.

## Context

The console's audit page shows a name and a weight for each event. Nine events that Ward writes have neither, and one
of them is a change of an app's sign-in settings.

`presentAuditAction` (`ui/src/pages/console/audit-actions.ts:145-151`) shows an unknown event as its raw code in the
quietest colour, with no explanation. The Event filter (`:153-184`) doesn't offer it. So `app.oidc_client`, which says
that the addresses an app's sign-ins go to or its key were changed, looks less important than a new grant, and nobody
can filter for it. Compared with every event name in `api/src` on 2026-12-22 and seen in a browser.

## Decisions

All settled. None is open.

The nine, with their weight, name and explanation:

- `app.oidc_client`: authority, "App sign-in settings changed". "The addresses this app's sign-ins may return to, or
  its public key, were changed from the console. If you didn't do it, check them."
- `user.register`: authority, "Account registered". "Someone made their own account through an app open to
  registration, and got that app's baseline role."
- `user.email_verified`: benign, "Email confirmed". No explanation.
- `user.verification_mail_failed`: notice, "Confirmation mail failed". "The account exists and works. Its address is
  not confirmed."
- `oidc.authorize`: benign, "Signed in to an app". No explanation.
- `oidc.denied`: notice, "App sign-in refused". "The account is disabled, has no grant for the app, or the person
  cancelled. The detail says which."
- `notify.sent`: benign, "Mail sent for an app". No explanation.
- `notify.refused`: benign, "Mail for an app refused". "The app asked Ward to write to someone it may not write to, or
  asked too often. The detail says why."
- `notify.failed`: notice, "Mail for an app failed". "The mail server didn't take it."

Also:

- **The filter** gets `app.oidc_client` under Apps, the `user.` ones under Accounts, and two new groups: "App
  sign-ins" and "Mail".
- **An unknown event gets the weight `notice`**, so the next forgotten one stands out.
- **A test keeps the two sides together:** it reads the event names from the source files in `api/src` (`action: "…"`
  and `audit("…"`) and fails for one without a name or a place in the filter.

## Files you OWN

- `ui/src/pages/console/audit-actions.ts`, `ui/src/pages/console/console-logic.test.ts`

## Files you must NOT touch

- `api/`, `ui/src/pages/console/Audit.tsx`

## What to do

1. Write the test. It should name exactly these nine.
2. Add the words and the filter entries.

## Acceptance

- The test passes, and fails when an entry is removed.
- The audit page shows no raw code as a name.
- `npm run check` exits 0. Deploy step: `ward`, the owner's.

## Outcome

Done 2026-12-22, in the commit ending in "(brief 23)". Not deployed.

- The nine events have a name, a weight, an explanation where the brief gives one, and a place in the filter, with two
  new groups, "App sign-ins" and "Mail".
- An unknown event reads as a notice. The test that expected the quietest weight for one now expects that.
- A test reads the event names from `api/src` and fails for one without a name or a filter place. It found exactly the
  nine.
