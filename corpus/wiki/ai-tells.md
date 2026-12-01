---
summary: What an unslop pass would change in Ward's UI text and look, researched 2026-12-01 (brief 10, nothing changed). The words are plain but carry one tell in bulk, the em dash (62 Change rows, 8 Owner calls, 14 Keep); no AI vocabulary, no exclamation mark, no emoji. The look is clean (detector 0 hits on 58 files, with and without config; 13 judged findings, 12 Keep, 1 Owner, 0 Change). Ward's API error bodies and the library's matched strings are never plain Changes and wait for the owner together. The Change rows wait in the todo for the owner's go.
updated: 2026-12-01
---

# AI tells in Ward's text and look

Research for [brief 10](../briefs/done/10-find-the-ai-tells-in-the-ui-text.md). Nothing outside `corpus/` changed. The Change
rows are in [the todo](../todos/unslop-the-ui.md), which waits for the owner's go. Quoted strings are copied from the
source as of 2026-12-01, so they keep its `&rsquo;` entities and its few curly apostrophes.

## Summary

| Part | Measure | Count |
|---|---|---|
| Words | UI strings read (AST pass over `ui/src`; each string literal, template literal, ternary branch and JSX text run once; class names, codes and paths left out) | about 540 in `ui/src`, about 35 in the server's pages and mail |
| Words | Files read | 41 source files in `ui/src` plus `ui/index.html`; 4 server files (`api/src/oidc/interaction.ts`, `api/src/oidc/provider.ts`, `api/src/features/register/routes.ts`, `api/src/mail/templates.ts`) plus `api/src/lib/page-shell.ts`; the library's message sites by grep |
| Words | Findings | 84: 62 Change rows, 8 Owner, 14 Keep |
| Words | Change by pattern (a row can carry two) | 13 (dashes): 52. 14 (colon as connector): 5. 30 (adverbs): 3. 26 (metaphor noun): 2. 11 (synonyms): 2. 28 (dense sentence): 1. 29 (passive): 1 |
| Look | Files given to the detector (all of kinds it scans) | 58: 24 `.tsx`, 30 `.ts`, 3 `.css`, 1 `.html` (11 are tests) |
| Look | Detector hits, by rule | 0 (none in any rule), with config and with `--no-config` |
| Look | Judged findings | 13: 0 Change, 12 Keep, 1 Owner |

Ward has little slop. The sign-in and account pages are short, name the cause and give a next step, and most of their
sentences are on the approved board word for word. One tell runs through everything else: 49 lines of `ui/src` hold an
em dash (47 live, 2 in dead branches), mostly in the console's long explanations and in public pages the board never
drew. The three dashes the board did draw were removed in 2026-11-13, by its controller's ruling 1. The look was
reviewed on the board and the code follows it.

## What was searched

- **Words.** `ui/src/`, `ui/index.html`, the server-rendered pages and the verification and app mail
  (files above), and the library's `shared-library/src/` by grep. Not searched: tests, comments, the corpus, seed data,
  `docs/`, log lines and startup errors (`api/src/config.ts:97` and the like). `shared-library/src/` renders no screen
  text: its messages are exceptions and logs for developers, and its React layer exposes codes while "the app writes the
  message". It matters here only for the strings an app matches (owner call 8). Ward has no web manifest and no meta
  description (`ui/index.html` is `noindex` with the title `Ward`).
- **Greps.** `—`, `–`, `…`, `“ ” ‘ ’`, the entities `&rsquo; &ldquo; &mdash; &hellip;`, `!` inside strings, emoji ranges,
  the AI vocabulary (the skill's lists plus additionally, crucial, delve, enhance, seamless, robust, leverage, utilize,
  empower, elevate, unlock, journey, vibrant, effortless, powerful) and the UI phrases (`Oops`, `Whoops`, `Uh oh`,
  `Successfully`, `Something went wrong`, `Please `, `Welcome to`, `Get started`, `Let's`, `Click here`). Exclamation
  marks, emoji, title case (apart from the proper name `Public Resource Map`), and every UI phrase matched nothing. The
  vocabulary matched only `unlock`, used literally (`Account.tsx:152`, `Verify.tsx:59`). Then every file was read, and
  each thing the interface names was listed with its names.
- **Look.** On 2026-12-01, from the repo root:
  `node <run folder>/impeccable/scripts/detect.mjs --json ui/src ui/index.html api/src/lib/page-shell.ts
  api/src/oidc/interaction.ts`. Stderr was empty, so it did not run degraded. Result `[]`. Again with `--no-config
  --no-design-system --no-inline-ignores`: `[]`. The repo has no impeccable config and no `DESIGN.md`, so both runs
  loaded the same rules. The detector reads `.tsx`, `.ts`, `.css` and `.html`, so all 58 files were in scope. Ward has no
  PHP or other template. It reads Tailwind class strings less well than plain CSS (the board's own review caught the
  hazard band in the twins' CSS but this run does not catch it in `ui/src/pages/console/looks.ts:20`), so the class
  strings in both `looks.ts` files and `page-shell.ts` were read by hand. The JSON stayed in the session scratchpad.
  `design/estate-redesign/` (README, board notes, controller rulings, critique, direction twin and the seven twins) was
  read for rulings.
- **Left out.** Rendered checks (contrast at real sizes, overflow, motion) need a running app.

## The words, before and after

Change rows below show each pattern once. The todo holds all 62. The em dash is the tell in 52 of them, and where the
board's controller ruled on it the fix is "end the sentence where the dash is", which is what these rows do.

| File and line | Today | Proposed | Pattern |
|---|---|---|---|
| `ui/src/pages/Account.tsx:152` | `Nothing is blocked by that — confirming an address doesn't unlock` | `Nothing is blocked by that. Confirming an address doesn't unlock` | 13 |
| `ui/src/pages/Account.tsx:297` | `Password changed. This browser is still signed in — Ward gave it a fresh session just now.` | `Password changed. This browser is still signed in. Ward gave it a fresh session just now.` | 13 |
| `ui/src/pages/Verify.tsx:59` | `Your account still works exactly as before — confirming an address doesn't unlock anything, so nothing is waiting on it.` | `Your account still works exactly as before. Confirming an address doesn't unlock anything, so nothing is waiting on it.` | 13 |
| `api/src/features/register/routes.ts:346` | `Sign in and ask for a new one — your account` | `Sign in and ask for a new one. Your account` | 13 (and see Found while reading) |
| `api/src/oidc/provider.ts:164` | `— ${escapeHtml(out.error_description)}` | `: ${escapeHtml(out.error_description)}` | 13 (the OIDC error page then reads `invalid_request: <description>`) |
| `api/src/mail/templates.ts:40` | `— sent by Ward, the sign-in service for` | `Sent by Ward, the sign-in service for` | 13 (the mail signature, then the estate's domain, unchanged) |
| `ui/src/pages/console/Audit.tsx:321` | `—` (a blank target cell) | `none` | 13 |
| `ui/src/pages/console/AccountDetail.tsx:424` | `because a rotation that leaves a thirty-day refresh token alive has not achieved the thing it was` (then `performed for.`) | `because a rotation that leaves a thirty-day refresh token alive would not do its job.` | 28 |
| `ui/src/pages/console/Apps.tsx:283` | `This is the only setting in Ward that exposes an anonymous write surface.` | `This is the only Ward setting that lets strangers create accounts.` | 26 |
| `ui/src/pages/console/AccountDetail.tsx:226` | `so the sessions genuinely end rather than only future sign-ins being blocked.` | `so the sessions end now, and future sign-ins are blocked too.` | 30 |
| `ui/src/pages/console/AppDetail.tsx:294` | `Deleting an app removes every grant for it — and every service key — in the same write.` | `Removing an app removes every grant for it and every service key in the same write.` | 13, 11 |
| `ui/src/pages/console/AppDetail.tsx:122` | `The slug is permanent: it is what grants, access tokens and every audit row for this app are keyed on.` | `The slug is permanent. Grants, access tokens and every audit row for this app are keyed on it.` | 14, 29 |
| `ui/src/pages/console/AccountDetail.tsx:362` | `Tell them: Ward has no way to.` | `Tell them. Ward cannot.` | 14 |

Why each one:

- **Dashes.** Skill pattern 13 bans the em dash outright. The board's controller ruling 1 (2026-11-13) removed the
  three in the copy it drew and set the fix. The same dashes remain in Register, Verify, the account page's notices,
  the whole console and two server pages, which the board never drew. Rows 4 to 6 are not UI pages a browser reaches
  in the usual flow: `routes.ts:346` shows only if someone opens the API route in a browser, `provider.ts:164` is the OIDC
  error page and `templates.ts:40` is the confirmation mail's signature.
- **A bare dash as a blank.** `Audit.tsx:321` is the target cell of an event with no target. A lone dash gives a
  screen reader nothing, so the proposal is longer than today's one character on purpose.
- **A dense sentence.** The rotate-password confirmation says a rotation "has not achieved the thing it was performed
  for". The proposal keeps the thirty-day token (`REFRESH_TOKEN_TTL_SECONDS` in `api/src/auth/cookie.ts:13`) and the point.
- **A metaphor noun and an adverb.** "Write surface" is pattern 26. "Genuinely" props up a verb that needs no help.
- **One action, two verbs.** The app page says "Remove this app" and "Removed ...", then "Deleting an app" and
  "will be deleted along with the app" (`AppDetail.tsx:396`). Accounts are deleted and apps are removed everywhere else,
  including the audit labels (`App removed`, `Account deleted`), so the two stray lines follow the rest.
- **Colons as connectors.** Five rows turn a colon between two clauses into two sentences. Colons before a list or an
  example stay (`OidcClient.tsx:116`, `Accounts.tsx:60`).

Keep rows (each with its reason):

| File and line | Text | Reason |
|---|---|---|
| `ui/src/pages/Login.tsx:23,25,27,113,123,168` | The three sign-in errors, `Ward keeps the estate’s accounts. Sign in to see yours.`, `One sign-in for every app here.`, the lockout notice | Word for word in the signin and direction twins |
| `ui/src/pages/Account.tsx:58,65,81,146,147,178,195,200,225,354,366,416,423,470` | The account page's lede, footer, email line, reach, theme, password, devices and sign-out captions, and its loading, unreachable and signed-out states | Word for word in the account twins and the direction sheet (the dashes were fixed in the build) |
| `ui/src/pages/console/Accounts.tsx:30,47,54,56,60` and `routes.tsx:155` | The accounts lede, `The account list did not load`, `No accounts yet` and its body, `Break-glass credential. Every route here changes authority` | Drawn in the console twin and the direction sheet. The colon in line 30 introduces an explanation |
| `ui/src/pages/Register.tsx:20-30,101-102,116-117,203-204,243,261,278` | Signup errors, the created, ready and lede texts, the field hints | Plain, each names a cause or a next step; not drawn, no tell |
| `ui/src/pages/Verify.tsx:38,67,78,93` | `Checking your link`, `Ward can't send a replacement link yet...`, `The link is probably fine...` | Plain; they say what happened |
| `ui/src/console-api.ts:195-240` | The console's error texts | Each names the cause and what to do (the two with a dash or a colon are Change rows) |
| `ui/src/pages/console/audit-actions.ts` | The other 30 audit labels and explanations | Concrete: they say what the row records and when to worry |
| `ui/src/pages/Account.tsx:289,408` | `You can't change your own password here yet — ...`, `Signing out your other devices isn't possible yet — ...` | Dead branches: both flags in `ui/src/lib/self-service.ts` are `true`, so they never render |
| `ui/src/pages/console/*.tsx` (22 lines) | `Loading the account list…`, `Reading the log…`, `Open registration…`, `Choose an app…` | The board draws `Loading the account list…`; the rest share the form and name a real wait. `Open registration…` opens a confirm dialog |
| `ui/src/pages/console/Apps.tsx:215` | `Public Resource Map` | A proper name, a placeholder |
| `ui/src/pages/console/Audit.tsx:110`, `Login.tsx:55` | `This console (superuser)`, `Break-glass access to the estate&rsquo;s identity service.` | Glossary terms (Superuser, break-glass credential) |
| `api/src/mail/templates.ts:25-38,67-70` | The verification mail and the app notice | Plain; each says why the person gets it. `-- ` on line 67 is the mail signature delimiter |
| `api/src/oidc/provider.ts:137-161`, `interaction.ts:187` | The logout, signed-out, error and expired pages | Short and concrete; the curly quotes on `interaction.ts:187` are owner call 1 |
| `shared-library/src/` | Exception and log messages | Not UI text (developers read them); the strings an app matches are owner call 8 |

## The look, before and after

The detector had nothing to rule on, so these are the hand-read findings (the board's critique ruled the detector's
earlier hits on the twins: `cramped-padding` and `repeating-stripes-gradient` dismissed).

| File and line | What is there | Verdict | Rule or test point |
|---|---|---|---|
| `ui/src/pages/console/looks.ts:28` | The current rail item has a 3 px accent inset on its left | Keep: drawn in the console twin (`aria-current` rail link) | Side stripe |
| `ui/src/pages/console/looks.ts:20` | The 6 px diagonal hazard band under the top bar | Keep: ruled by the controller, the board's own `repeating-stripes-gradient` hit dismissed, and drawn | Repeating stripes |
| `ui/src/components/looks.ts:10,12` | Cards with a 1 px border and `shadow-ward` (soft in light, none in dark) | Keep: the board's one elevation, approved with the board's ask 2 | Thin border, wide soft shadow |
| `ui/src/components/Threshold.tsx:4,7,12` | The jamb: a 1 px rule with a 3 px accent cap | Keep: drawn, and "the jamb stays Ward's" | Side stripe |
| `ui/src/pages/Account.tsx:161` | The sticky pass card | Keep: drawn | Cards in cards (none: it sits on the ground) |
| `ui/src/components/ThemeSwitch.tsx:10` | The segmented Light, Dark, System row | Keep: drawn | Invented affordance |
| `ui/src/pages/console/looks.ts:99,102` | A rounded pill per role with a drop button inside | Keep: a removable tag in an editor; the board's no-pill ruling is for the read-only roles on the public page | Pill chips |
| `ui/src/pages/console/looks.ts:110` | A dashed card for empty states | Keep: the direction sheet draws one dashed border | Invented affordance |
| `ui/src/pages/Account.tsx:287,406` | Two dashed boxes | Keep: dead branches, never rendered | Invented affordance |
| `ui/src/pages/console/looks.ts:177` | The dialog's 28 px shadow | Keep: the sheet keeps the heavy shadow for the console dialog only | Border and shadow |
| `ui/src/styles/index.css:131` | `#181a1c` typed into the body rule | Keep: the console token's own value (line 95); the body sits outside the wrapper that holds the token | Hard-coded colour |
| `ui/src/styles/index.css:7-12` | A self-hosted Albert Sans subset | Keep: the owner approved the board's ask 1 | Display font in labels |
| `api/src/lib/page-shell.ts:28` | The plain pages use `system-ui` at 1.4 rem, no band, no jamb, no card | Owner (call 9) | Invented affordance (none), drift from the board |

Searched and not found: gradient text, glows or halos, a purple-to-blue palette (the accent is green on the public
pages, brass in the console), eyebrow chips, numbered section labels, icon tiles over headings (Ward has no icons),
bounce or pulse (the only motion is a 120 ms colour transition, cut under reduced motion), all-caps body text and emoji
used as icons.

## Owner calls

1. **Curly apostrophes and quotes.** Curly apostrophe: 3 lines in 3 files (`Account.tsx:147`, `Login.tsx:113`,
   `OidcClient.tsx:116`). The entity `&rsquo;`: 14 lines in 6 console files. Curly double quotes: 3 lines
   (`OidcClient.tsx:82,136`, `api/src/oidc/interaction.ts:187`). Straight: 46 lines in 10 files. Estate-wide call.
   Pattern 19 says straight. Recommendation: keep. The board set `estate’s` curly by its controller's ruling 2 and left
   its other apostrophes straight, so the mix is the board's own.
2. **Contractions.** The public pages say "isn't", "can't" and "don't" (drawn that way). The console says "does not" and
   "will not", and "registration" where the public pages say "signups". Choices: leave the voices split by audience, or
   give the console contractions too. Recommendation: leave. A console reader is the operator, and both voices are
   consistent inside themselves.
3. **"Turned off" or "disabled".** The sign-in page says `This account is turned off.` (`Login.tsx:25`, drawn). The
   console, the audit log and the OIDC description say disabled. Choices: leave, or say "disabled" to the person.
   Recommendation: leave. "Turned off" is the drawn plain words for the person, "disabled" is the console's term.
4. **"End" or "revoke" a session.** Buttons say `End this session` and `End all sessions`; the text around them says
   "revoked" (`AccountDetail.tsx:301,331`). Choices: say "end" throughout, or keep "revoke" as the technical word.
   Recommendation: keep. The glossary uses revoke for the refresh row, and the audit log shows both.
5. **Who does it.** The console calls its reader "the operator" (4 lines), the audit text "the account holder" (3), the
   public pages "whoever runs the estate" (8, drawn). Choices: one term, or leave by audience. Recommendation: leave.
6. **"The registry" for the apps list.** The nav and heading say Apps, four strings say registry
   (`Apps.tsx:53,56`, `AppDetail.tsx:90,379`). Choices: say "app list", as the accounts page does, or keep. Recommendation:
   keep. "Register an app" and "No apps registered" already speak registry.
7. **The email-confirmation reassurance is said five times** (`Account.tsx:152`, `Register.tsx:121`, `Verify.tsx:59,86,93`:
   nothing is blocked, confirming unlocks nothing). Choices: say it once per page, or trim the repeats. Recommendation:
   keep. Each page is a landing place, and the line differs by what the reader just did.
8. **API error bodies and the library's matched strings, decided together.** The todo's last table lists each body,
   the apps that read it and where. In short: `invalid_client` and `mail_unavailable` are read by the library on every
   app that signs in with Ward; the three `error_description` strings in `api/src/oidc/denials.ts:4-6` are compared by
   the library (`shared-library/src/ward/client.ts:466`, which already shipped in 1.2.0, so Gatehouse holds it and the
   others still run 1.1.0); Ward's other codes (`api/src/features/auth/routes.ts:112` and the rest) are read by Ward's
   own pages only; the console's codes by its console only; and three console-login bodies are prose
   (`api/src/features/console/routes.ts:111,124,137`) that the console ignores because they hold a space. Choices:
   change none, or snake_case the three prose bodies (moves two console tests and one route test). A change to the
   denial strings needs a library version, a `CHANGELOG.md` entry and a re-vendor in each app. Recommendation: change
   none. They are not shown to a person, and renaming them buys nothing.
9. **The plain server pages' look** (look). `api/src/lib/page-shell.ts` follows the theme since brief 09 but not the
   board's band, jamb or Albert Sans. They show only for an expired sign-in, an OIDC error, the logout and the
   confirmation link opened in a browser. Choices: leave, or dress them like the sign-in page. Recommendation: leave,
   since a visual change to approved work is the owner's call and these pages are rarely seen.

## What the pass would do

- **Files.** UI: `ui/src/pages/Account.tsx`, `Register.tsx`, `Verify.tsx`, `ui/src/console-api.ts` and, in
  `ui/src/pages/console/`, `routes.tsx`, `Login.tsx`, `Accounts.tsx`, `AccountDetail.tsx`, `Apps.tsx`, `AppDetail.tsx`,
  `OidcClient.tsx`, `Audit.tsx`, `audit-actions.ts` (13 files). Server: `api/src/features/register/routes.ts`,
  `api/src/oidc/provider.ts`, `api/src/mail/templates.ts` (3 files). The owner calls, if taken, add files.
- **Tests and selectors.** None moves. A grep of every Change row's today text over `ui/src`, `ui/e2e`, `api/src` and
  `shared-library/src` tests found no match. The e2e specs assert only the names `New account`, `Delete alex` and the
  theme radios. The porting of owner call 8 would move `api/src/oidc/oidc.test.ts:714`, the console tests at
  `ui/src/console-api.test.ts:301,313,321` and `api/src/features/console/routes.test.ts:142`.
- **Deploy.** The UI strings ship with `node cli.ts ward deploy` and the three server files with `node cli.ts ward
  server`, both from the vps-deploy checkout; `node cli.ts ward all` does both. The status page records the console and
  server work as not deployed, so the owner may want the pass to ride that deploy.
- **Size.** Sonnet, two commits (the UI, then the server files), `npm run check` once at the end. The todo's four
  other rows (Found while reading) are separate: one is a code deletion.
