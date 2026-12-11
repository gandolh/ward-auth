---
title: Unslop Ward's UI text and look
created: 2026-12-01
status: promoted
---

Promoted 2026-12-11 to [brief 11](../briefs/todo/11-unslop-the-ui-text.md); the owner calls took the page's recommendations
(change none of the error bodies). The findings and the reasons are in [the wiki page](../wiki/ai-tells.md). This todo waits for the owner's go on it
and on its owner calls. No brief is filed yet. Quoted strings keep the source's own characters, `&rsquo;` entities
included. The dashes are plain Changes because the approved design's controller ruling 1 (2026-11-13, "end the sentence
where the dash is") already set the fix for the three dashes it drew; these are the same tell in text the board never
drew. The words that other apps or the tests read are in the last section, which the owner decides together.

## The words


### Account page (`Account.tsx`)

| File and line | Today | Proposed | Pattern |
|---|---|---|---|
| `ui/src/pages/Account.tsx:152` | `Nothing is blocked by that — confirming an address doesn't unlock` | `Nothing is blocked by that. Confirming an address doesn't unlock` | 13 |
| `ui/src/pages/Account.tsx:153` | `anything in Ward — but the confirmation link only lasts 24 hours and Ward can't send a new one.` | `anything in Ward. The confirmation link only lasts 24 hours and Ward can't send a new one.` | 13 |
| `ui/src/pages/Account.tsx:297` | `Password changed. This browser is still signed in — Ward gave it a fresh session just now.` | `Password changed. This browser is still signed in. Ward gave it a fresh session just now.` | 13 |
| `ui/src/pages/Account.tsx:303` | `This is a separate limit from signing in — it doesn't affect` | `This is a separate limit from signing in. It doesn't affect` | 13 |

### Register page (`Register.tsx`)

| File and line | Today | Proposed | Pattern |
|---|---|---|---|
| `ui/src/pages/Register.tsx:84` | `Signing up happens at an app, not at Ward — an account carries that app's starting role and nothing else.` | `Signing up happens at an app, not at Ward. An account carries that app's starting role and nothing else.` | 13 |
| `ui/src/pages/Register.tsx:121` | `Nothing is blocked by that — sign in and` | `Nothing is blocked by that. Sign in and` | 13 |
| `ui/src/pages/Register.tsx:140` | `Ask them for one —` | `Ask them for one.` | 13 |
| `ui/src/pages/Register.tsx:141` | `and if you already have an account, it works everywhere.` | `If you already have an account, it works everywhere.` | 13 (the same sentence, continued) |

### Verify page (`Verify.tsx`)

| File and line | Today | Proposed | Pattern |
|---|---|---|---|
| `ui/src/pages/Verify.tsx:45` | `Nothing else to do here — sign in and carry on.` | `Nothing else to do here. Sign in and carry on.` | 13 |
| `ui/src/pages/Verify.tsx:59` | `Your account still works exactly as before — confirming an address doesn't unlock anything, so nothing is waiting on it.` | `Your account still works exactly as before. Confirming an address doesn't unlock anything, so nothing is waiting on it.` | 13 |
| `ui/src/pages/Verify.tsx:86` | `Otherwise check it was copied in full — they're long.` | `Otherwise check it was copied in full. They're long.` | 13 |

### Server-rendered pages and the mail

| File and line | Today | Proposed | Pattern |
|---|---|---|---|
| `api/src/features/register/routes.ts:346` | `Sign in and ask for a new one — your account` | `Sign in and ask for a new one. Your account` | 13 (see Found while reading 2: the promise is false) |
| `api/src/oidc/provider.ts:164` | `— ${escapeHtml(out.error_description)}` | `: ${escapeHtml(out.error_description)}` | 13 (drop the space before the dash too, so the page reads `invalid_request: <description>`) |
| `api/src/mail/templates.ts:40` | `— sent by Ward, the sign-in service for` | `Sent by Ward, the sign-in service for` | 13 (the line goes on to name the estate's domain, unchanged) |

### Console shell and sign-in

| File and line | Today | Proposed | Pattern |
|---|---|---|---|
| `ui/src/pages/console/routes.tsx:21` | `The console session ended — it idled out, hit its four-hour ceiling, or Ward was restarted.` | `The console session ended. It idled out, hit its four-hour ceiling, or Ward was restarted.` | 13 |
| `ui/src/pages/console/Login.tsx:128` | `only observability it has — which is why this console renders it.` | `only observability it has, which is why this console renders it.` | 13 |

### Console accounts

| File and line | Today | Proposed | Pattern |
|---|---|---|---|
| `ui/src/pages/console/Accounts.tsx:207` | `<strong>No email address</strong> — Ward collects one only on public` | `<strong>No email address.</strong> Ward collects one only on public` | 13 |
| `ui/src/pages/console/Accounts.tsx:249` | `At least 8 characters. It is never shown again — pass it on before you leave this page.` | `At least 8 characters. It is never shown again. Pass it on before you leave this page.` | 13 |
| `ui/src/pages/console/AccountDetail.tsx:121` | `</span> — the value that appears in this account&rsquo;s` | `</span>, the value that appears in this account&rsquo;s` | 13 |
| `ui/src/pages/console/AccountDetail.tsx:225` | `Re-enabling restores the grants exactly as they are above — they were never touched.` | `Re-enabling restores the grants exactly as they are above. They were never touched.` | 13 |
| `ui/src/pages/console/AccountDetail.tsx:226` | `so the sessions genuinely end rather than only future sign-ins being blocked.` | `so the sessions end now, and future sign-ins are blocked too.` | 30 |
| `ui/src/pages/console/AccountDetail.tsx:362` | `Tell them: Ward has no way to.` | `Tell them. Ward cannot.` | 14 |
| `ui/src/pages/console/AccountDetail.tsx:424` | `because a rotation that leaves a thirty-day refresh token alive has not achieved the thing it was` | `because a rotation that leaves a thirty-day refresh token alive would not do its job.` | 28 (the next line, `performed for.`, goes) |
| `ui/src/pages/console/AccountDetail.tsx:428` | `Pass it on before you leave this page — there is no reset link for` | `Pass it on before you leave this page. There is no reset link for` | 13 |
| `ui/src/pages/console/AccountDetail.tsx:515` | `Ward keeps no device name and no address for a live session — refresh_tokens has no such column — so a family id below is the only handle it has.` | `Ward keeps no device name or address for a live session, because refresh_tokens has no such column. A family id below is the only handle.` | 13 |
| `ui/src/pages/console/AccountDetail.tsx:610` | `signed out the next time it tries to refresh its access token — within about` | `signed out the next time it tries to refresh its access token, within about` | 13 |
| `ui/src/pages/console/AccountDetail.tsx:629` | `sign in again immediately — this is the whole difference from disabling it.` | `sign in again immediately. That is the difference from disabling it.` | 13, 30 |
| `ui/src/pages/console/AccountDetail.tsx:695` | `There is no wildcard — even the owner account holds one explicit row per app.` | `There is no wildcard. Even the owner account holds one explicit row per app.` | 13 |
| `ui/src/pages/console/AccountDetail.tsx:707` | `<em>This is the default for every new account</em> — it is not a page that failed to` | `<em>This is the default for every new account.</em> It is not a page that failed to` | 13 |
| `ui/src/pages/console/AccountDetail.tsx:781` | `{app.slug} — {app.name}` | `{app.slug}, {app.name}` | 13 (an option label, reads `satchel, Satchel`) |
| `ui/src/pages/console/AccountDetail.tsx:817` | `interprets a role, so there is no list of known ones to choose from — a picker here would quietly become a` | `interprets a role, so there is no list of known ones to choose from. A picker here would become a` | 13, 30 |

### Console apps

| File and line | Today | Proposed | Pattern |
|---|---|---|---|
| `ui/src/pages/console/Apps.tsx:38` | `reachable by nobody — including the owner account — until grants are issued` | `reachable by nobody, including the owner account, until grants are issued` | 13 |
| `ui/src/pages/console/Apps.tsx:68` | `Register the estate&rsquo;s apps here — one row each, slug and name.` | `Register the estate&rsquo;s apps here, one row each, slug and name.` | 13 |
| `ui/src/pages/console/Apps.tsx:183` | `and it is permanent — renaming later changes` | `and it is permanent. Renaming later changes` | 13 |
| `ui/src/pages/console/Apps.tsx:231` | `Open this app to public registration — anyone on the internet may create an account for it without an` | `Open this app to public registration. Anyone on the internet may create an account for it without an` | 13 |
| `ui/src/pages/console/Apps.tsx:248` | `Free text — Ward never interprets a role.` | `Free text. Ward never interprets a role.` | 13 |
| `ui/src/pages/console/Apps.tsx:283` | `This is the only setting in Ward that exposes an anonymous write surface.` | `This is the only Ward setting that lets strangers create accounts.` | 26 |
| `ui/src/pages/console/Apps.tsx:284` | `app&rsquo;s page, which also clears the baseline role — closing it stops new strangers arriving and does not` | `app&rsquo;s page, which also clears the baseline role. Closing it stops new strangers arriving and does not` | 13 |
| `ui/src/pages/console/AppDetail.tsx:122` | `The slug is permanent: it is what grants, access tokens and every audit row for this app are keyed on.` | `The slug is permanent. Grants, access tokens and every audit row for this app are keyed on it.` | 14, 29 |
| `ui/src/pages/console/AppDetail.tsx:221` | `Free text — Ward never interprets a role.` | `Free text. Ward never interprets a role.` | 13 |
| `ui/src/pages/console/AppDetail.tsx:245` | `so nobody can use it — not even` | `so nobody can use it, not even` | 13 |
| `ui/src/pages/console/AppDetail.tsx:294` | `Deleting an app removes every grant for it — and every service key — in the same write.` | `Removing an app removes every grant for it and every service key in the same write.` | 13, 11 (the button and the title say Remove) |
| `ui/src/pages/console/AppDetail.tsx:294` | `that silently removes rows you did not name — the audit row records how many went, and that count is the only trace they existed.` | `that silently removes rows you did not name. The audit row records how many went, and that count is the only trace they existed.` | 13 |
| `ui/src/pages/console/AppDetail.tsx:396` | `will be deleted along with the app, and everyone holding one loses` | `will be removed along with the app, and everyone holding one loses` | 11 |
| `ui/src/pages/console/AppDetail.tsx:337` | `exposes an anonymous write surface on the public internet.` | `lets anyone on the internet create accounts.` | 26 |
| `ui/src/pages/console/AppDetail.tsx:369` | `again — a reopen must not inherit an answer nobody re-checked.` | `again. A reopen must not inherit an answer nobody re-checked.` | 13 |
| `ui/src/pages/console/AppDetail.tsx:400` | `creates an app that nobody can reach: the grants do not come back.` | `creates an app that nobody can reach. The grants do not come back.` | 14 |
| `ui/src/pages/console/OidcClient.tsx:156` | `To rotate, paste a set —` | `To rotate, paste a set` | 13 |
| `ui/src/pages/console/OidcClient.tsx:157` | `</Id> — deploy the new key, then remove the old one.` | `</Id>, deploy the new key, then remove the old one.` | 13 |

### Console audit log

| File and line | Today | Proposed | Pattern |
|---|---|---|---|
| `ui/src/pages/console/Audit.tsx:86` | `writes no row here — a duplicate grant, a second disable, a form resubmitted unchanged — deliberately, so that` | `writes no row here: a duplicate grant, a second disable or a form resubmitted unchanged. On purpose, so` | 13 |
| `ui/src/pages/console/Audit.tsx:200` | `for anything done from this console — which is also why the actor` | `for anything done from this console. That is also why the actor` | 13 |
| `ui/src/pages/console/Audit.tsx:201` | `filter offers a kind: a console mutation carries no subject to match on.` | `filter offers a kind. A console mutation carries no subject to match on.` | 14 |
| `ui/src/pages/console/Audit.tsx:216` | `An empty result is a real answer here — a no-op writes no row,` | `An empty result is a real answer here. A no-op writes no row,` | 13 |
| `ui/src/pages/console/Audit.tsx:321` | `—` | `none` | 13 (a bare dash as a blank cell; longer, because a lone dash tells a screen reader nothing) |
| `ui/src/pages/console/audit-actions.ts:21` | `nothing was revoked — this is not a theft signal.` | `nothing was revoked. This is not a theft signal.` | 13 |
| `ui/src/pages/console/audit-actions.ts:35` | `A refresh token was rejected — expired, revoked, or never issued.` | `A refresh token was rejected: expired, revoked, or never issued.` | 13 |
| `ui/src/pages/console/audit-actions.ts:46` | `The account itself — its grants, password and email — was untouched.` | `The account, its grants, password and email were untouched.` | 13 |
| `ui/src/pages/console/audit-actions.ts:52` | `but the one they used to do it — the self-service response to a suspected stolen session.` | `but the one they used to do it, as a self-service response to a suspected stolen session.` | 13 |
| `ui/src/pages/console/audit-actions.ts:65` | `is deliberately not recorded — there is only one, and a username field is where a mistyped password lands.` | `is deliberately not recorded. There is only one, and a username field is where a mistyped password lands.` | 13 |
| `ui/src/pages/console/audit-actions.ts:124` | `is not a theft signal by itself — a run of them against one account is worth a second look.` | `is not a theft signal by itself. A run of them against one account is worth a second look.` | 13 |

### Console error texts (`console-api.ts`)

| File and line | Today | Proposed | Pattern |
|---|---|---|---|
| `ui/src/console-api.ts:199` | `Slugs are permanent — pick another.` | `Slugs are permanent. Pick another.` | 13 |
| `ui/src/console-api.ts:214` | `Ward must never hold it: treat the key as leaked,` | `Ward must never hold it. Treat the key as leaked,` | 14 |

## The look

No Change findings. The detector found nothing, and every hand-read finding is either drawn on the approved board or
an Owner call. See the look table on the wiki page.

## Decide together: Ward's API error bodies and the library's matched strings

None of these is a Change. Rewording or renaming any of them is a contract change, so the repo's hard rule applies
("No change to a route, a cookie, a token format or an error body without saying so first"). The page's owner call 8
says who reads each and recommends changing none. A change in `shared-library/` also needs a version and a
`CHANGELOG.md` entry, and reaches an app only when it vendors the library again. The reader column is the apps that
sign in with Ward: atrium, newspapper, prm, sports-app, satchel, shelfmark, almanac, wicket, ro-housing, lantern and
gatehouse (the local seed's list, 2026-12-01). Which version each vendors is not in this repo except that the
2026-11-24 todo says Gatehouse vendors 1.2.0 and the others 1.1.0.

| File and line | Body | Read by | Verdict |
|---|---|---|---|
| `api/src/features/session/status.ts:86` | `{ error: "invalid_client" }` | The library's client on every app above (`shared-library/src/ward/client.ts:312`, `:473`). Same body at `api/src/features/notify/routes.ts:152` and `:164`. | Owner, together. Keep. |
| `api/src/features/notify/routes.ts:225` | `{ error: "mail_unavailable" }` | The library's `sendNotification` (`shared-library/src/ward/client.ts:158`); only apps that mail through Ward. | Owner, together. Keep. |
| `api/src/oidc/denials.ts:6` | `the person cancelled the sign-in` | The library compares it at `shared-library/src/ward/client.ts:466` to map a cancel to `cancelled`, and bundles its own copy. The two sibling strings are `the account is disabled` (line 4) and `the account holds no grant for this app` (line 5). Test: `api/src/oidc/oidc.test.ts:714`. | Owner, together. Keep. |
| `api/src/features/auth/routes.ts:112` | `{ error: "invalid_credentials" }` | Ward's own login, register, verify and account pages only (`ui/src/lib/api.ts:36`). No app calls these routes. The same set is sent from `api/src/features/auth/routes.ts:117`, `:172`, `:270`, `:275`, `:282`, `api/src/features/account/routes.ts:123`, `:138`, `:148`, `:265`, `:269`, `:274`, `api/src/features/register/routes.ts:95`, `:124`, `:305`, `:309`, `:314`, `api/src/plugins/errors.ts:9`, `:17`, `:32` and `api/src/auth/console-guard.ts:20`, `:27`. | Owner, together. Keep. |
| `api/src/features/admin/apps.ts:107` | `{ error: "baseline_role_required" }` | Ward's console only (`ui/src/console-api.ts` `describeConsoleError`). The other console codes: `account_not_found`, `app_not_found`, `grant_target_missing`, `session_not_found`, `app_exists`, `baseline_role_requires_open` and the registration and client-key codes from `api/src/features/admin/apps.ts:240`. | Owner, together. Keep. |
| `api/src/features/console/routes.ts:111` | `{ error: "too many attempts" }` | Ward's console login only. `errorCode()` in `ui/src/console-api.ts` drops any body with a space, so the console shows text chosen by HTTP status. Tests: `ui/src/console-api.test.ts:301`, `:313`. | Owner, together. Keep. |
| `api/src/features/console/routes.ts:124` | `{ error: "username and password are required" }` | Same as line 111. | Owner, together. Keep. |
| `api/src/features/console/routes.ts:137` | `{ error: "invalid credentials" }` | Same as line 111. Tests: `api/src/features/console/routes.test.ts:142`, `ui/src/console-api.test.ts:321`. | Owner, together. Keep. |

## Found while reading

These have no unslop pattern number, so they sit outside the counts. Each is a fact or privacy slip in the text.

| File and line | Today | Proposed | Why |
|---|---|---|---|
| `ui/src/pages/Register.tsx:24` | `Use fewer than 1024 characters.` | `Use 1024 characters or fewer.` | `api/src/auth/password.ts:38` refuses only a password longer than 1024, so 1024 is allowed. |
| `ui/src/pages/console/Apps.tsx:205` | `It appears in six apps' configuration` | `It appears in the app's configuration` | A slug is in one app's configuration and its client id. The local seed registers eleven apps, so "six" is stale. Owner to confirm what it meant. |
| `ui/src/pages/console/Audit.tsx:124` | `, or superuser` | `alex, or superuser` | The placeholder's first word is a real first name, in a public repo. Replace it with the sample username the design uses. |
| `api/src/features/register/routes.ts:346` | `Sign in and ask for a new one` | `Sign in. Ward cannot send a new one yet.` | If the owner wants the promise fixed too, use this in place of the Change row for the same line. The Verify page says `Ward can't send a replacement link yet` (`ui/src/pages/Verify.tsx:67`) and `CAN_RESEND_VERIFICATION` is `false` (`ui/src/lib/self-service.ts:5`). The server's HTML page promises what Ward does not do. It shows only when someone opens the API route in a browser. |
| `ui/src/pages/Account.tsx:289` | `You can't change your own password here yet` | delete the branch | `CAN_CHANGE_OWN_PASSWORD` is `true` (`ui/src/lib/self-service.ts:1`), so this text never renders. Line 408 (`Signing out your other devices isn't possible yet`) is the same, behind `CAN_REVOKE_OTHER_SESSIONS` (`:3`). Both also hold an em dash. A code change, so a brief of its own. |
