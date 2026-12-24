---
summary: Dated snapshot (2026-11-13) of Ward, per area — the service (2026-09-04), in production since 2026-10-04, POST /notify (2026-10-07), the OIDC redesign and the old contract's retirement (2026-10-13, deployed), its own host (2026-10-22, live), the docs site on Docusaurus and the console work of 2026-10-23 to 11-04 (not deployed), the local seed's ten apps, the house style and npm run check (2026-11-11, not deployed), the server in the code structure (2026-11-12, not deployed), the redesign The pass and its doors (2026-11-13, not deployed), ward-auth 1.4.0 (2026-12-22) and which version each app vendors; the owner's next steps and known gaps.
updated: 2026-12-23
---

# Status — 2026-11-13

`origin/main` is at `a5520e3`; the commits after it (briefs 01 and 02, built
2026-11-04) are local. Brief numbering restarted at 01 on 2026-11-02
(see [../log.md](../log.md), "Briefs reset"). Four briefs were written on
2026-11-10: the house style and quality harness (03, built 2026-11-11, local
and not deployed), Base UI by the conventions (04, built 2026-11-11, local and
not deployed), the UI to Tailwind (05, built 2026-11-11, local and
not deployed)
and the server in the house code structure (06, built 2026-11-12, local and
not deployed). They follow the owner's estate calls of 2026-11-09
and were revised the same day to the answers of the grilling of 2026-11-10; a
fifth, a redesign with Hallmark on the estate board (07), was added then, approved
on the board and built on 2026-11-13 (local, not deployed). Ideas waiting to be specced are in
[../todos/](../todos/).

## By area

- **The service** (2026-09-02 to 2026-09-04). Fastify + SQLite API, one login
  page, registration with email verification, self-service, and the
  break-glass console ([decisions-implementation.md](decisions-implementation.md),
  [decisions-admin.md](decisions-admin.md)).
- **Production** (since 2026-10-04). `vps-deploy`'s Ward stack deploys it; the
  cutover pruned and recreated every account through each app's own migration.
- **App mail** (2026-10-07). `POST /notify`: an app mails its own users through
  Ward without reading an address ([decisions-app-keys.md](decisions-app-keys.md)).
  imbatranimOS left Ward the same day; its app row is still in the deployed
  database until the owner deletes it.
- **The OIDC redesign** (2026-10-13, deployed). Every app keeps its own accounts
  and login page; "Sign in with Ward" is a code flow with PKCE and
  `private_key_jwt` against Ward's provider; a Ward-originated session is
  checked through `POST /session-status` every 30 seconds. The shared library
  carries both halves; atrium, newspapper, prm, sports-app and satchel moved to
  local accounts; the lockout learned trusted proxies after a shared-bucket
  outage behind containers; just-a-bot's Jukebox signs in to atrium itself
  ([decisions-oidc.md](decisions-oidc.md),
  [decisions-oidc-build.md](decisions-oidc-build.md)).
- **The old contract retired** (2026-10-13, deployed the same day). App keys,
  `POST /introspect`, the `Path=/` cookie (now `Path=/ward-api`, with the old
  copy expired on every response), the `?next=` estate list and the reference
  client are gone ([integrating.md](integrating.md)).
- **Ward's own host** (2026-10-22, live; found 2026-10-24). The UI at the root
  of `ward.<domain>`, the API at `/ward-api`, the issuer
  `https://ward.<domain>/ward-api/oidc`; `/ward/*` redirects
  ([decisions.md](decisions.md)).
- **Docs site** (2026-10-19, not deployed). Docusaurus at `/ward/docs` with the
  same URLs; every wiki page is published. `vps-deploy` flipped the docs stack
  to Docusaurus the same day.
- **The console** (2026-10-23 to 2026-10-27, not deployed). Base UI under
  `Confirm` and the create forms; rename and delete an account, stopping at
  Ward's edge; the console in a lazy chunk, so the sign-in pages no longer
  download Base UI (entry JS 120.07 → 81.45 kB gzip); focus after a confirmed
  write goes to the opener or the heading. On 2026-11-04 the writes with no
  confirmation got the same rule (not deployed): adding or removing a role
  lands on the Access panel's heading, a save on its button or, when the
  button is disabled after the reload, the heading.
- **The local Ward** (`infrastructure/local/`). Its seed lists ten apps since
  2026-11-04: Wicket, ro-housing and Lantern joined the seven. The seed hasn't
  run for the three yet; it needs the owner's credentials (Next, below).
- **The house style** (2026-11-11, not deployed). Prettier at 120, the house
  tsconfig flags and ESLint config from `vendor/house-style/` (1.1.0), and
  `npm run check` as the gate, with `check:fast` for the Stop hook
  ([decisions-implementation.md](decisions-implementation.md)). `check-base-ui` has run strict since the UI moved to
  Tailwind (2026-11-11), `check-structure` since the server moved (2026-11-12).
- **The server in the code structure** (2026-11-12, not deployed). `server.ts`
  and `app.ts`, `features/<name>/` beside the domain modules, one error
  plugin, zod response schemas on every JSON route and request schemas on the
  console's 24 plain routes; every reply byte-identical before and after
  ([decisions-structure.md](decisions-structure.md)). The image starts
  `api/dist/server.js`.
- **The redesign** (2026-11-13, not deployed). "The pass and its doors": the
  account page as a pass beside a column of cards, sign-in on one card hung off
  the jamb, the console's accounts a table from 1000 px; self-hosted Albert Sans
  (since 2026-12-24 a second file for ș, ț and ă, not deployed) and Fragment Mono; Playwright specs on a stubbed Ward (`npm run e2e -w
  @ward/ui`). No route, cookie or token changed ([../../docs/design.md](../../docs/design.md)).
- **The API's own pages** (2026-11-19, not deployed). The OIDC error, signed-out and
  expired pages and the email confirmation page share one shell that reads the
  saved Light / Dark / System choice before the first paint.
- **A checked model of the refresh tokens** (2026-12-22). [verify-sessions](../../.claude/skills/verify-sessions/SKILL.md)
  tries every order of a refresh, a sign-out, a sign-in, a password change and the console's endings;
  `check:conventions` fails when that code changes under it (house-style 1.11.0). It found two faults
  in the account page, fixed the same day (not deployed): the tabs of one browser take turns when they refresh, and since 2026-12-23
  also when they sign in, sign out or change the password, which wait 15 seconds at most since 2026-12-24 (not deployed). A sign-in takes the place of the session the browser had. The page's
  two buttons also keep working after 15 minutes: a refused call renews the session and goes again. Back from an app now lands on "This sign-in is over" instead of a
  dead button (not deployed). A failed sign-in with Ward now says why in Ward's log (not deployed). The console says when a list did not load instead of showing it as empty (not
  deployed). The main flows are drawn
  in [docs/user-flows.md](../../docs/user-flows.md).
- **ward-auth** (`shared-library/`, 1.4.0 on 2026-12-22). 0.4.0 renames a user,
  0.5.0 shapes a new Ward user's name, 0.6.0 disables a local user, 0.6.1
  exports the new names, 0.7.0 keeps a refused sign-in's return path, 0.7.1
  is the house style and 0.7.2 a type moved to its own module, neither a
  change for apps. 1.0.0 asks for the password to link or unlink Ward, 1.1.0
  takes a name that reads like another user's as taken, 1.2.0 tells a cancel
  at Ward from a refusal, 1.3.0 adds the shared sign-in words
  (`authMessages`), the sign-in form's hook (`useSignInForm`) and the exported
  origin check (`sameOrigin`), and 1.4.0 gives `isPublic` the matched route and signs in with one call (`signIn`). The
  libraries repository's `ward/` holds the latest build, refreshed with each version. Vendored (read 2026-12-22): 1.3.0
  in 21 copies, 1.2.0 in gatehouse's server.

## Next (owner)

- **Unslop pass** (brief 11, built 2026-12-11, not deployed): the UI text and server pages lost their em dashes and
  loose phrasing ([ai-tells.md](ai-tells.md)); it ships with the deploy below. The error bodies are unchanged.
- **Deploy Ward**, in `vps-deploy`, the server before the page: since 2026-12-23 the page signs in at an address an older
  server doesn't have. `node cli.ts ward server` ships the server's new structure: check that the container turns healthy
  and that `docker stop` ends at once. `node cli.ts ward deploy` ships the console work, the house-style commits and the
  redesign: look at the sign-in and account pages on a phone, and sign in through Ward from another app. Then
  `node cli.ts ward-docs deploy` for the docs site.
- **Have git blame skip the reformat:**
  `git config blame.ignoreRevsFile .git-blame-ignore-revs`.
- **Re-vendor ward-auth** in the apps that want 0.4.0 to 0.7.0; the comment-only
  source changes of 2026-11-02 reach them with the next vendor run.
- **Delete imbatranimOS's app row** in the deployed database.
- **Run the local seed** for Wicket, ro-housing and Lantern, in a terminal,
  since it asks for the owner account: `node seed.mjs` in
  `infrastructure/local/`. In ro-housing and Lantern, copy `.env.example` to
  `.env` first, or the seed creates a `.env` holding only the Ward lines.

## Known issues

- **Two tests time out on a busy machine**: `api/src/config.proxies.test.ts`
  and `config.oidc.test.ts` boot a child process each and can pass 5 s when
  the load average is near 10. Alone they pass, and they did the same before
  2026-11-11. The vendored README test, failing since 2026-11-01, passes
  again (1236 of 1236).
- No error boundary for a failed console chunk load; only a full page load of
  `/console` fetches it, with a fresh `index.html`.

## What is actually known

- The estate is **one origin**, sub-paths only (Ward and three other apps on
  hosts of their own since 2026-10-22). This
  constrains every candidate design and is the single most load-bearing fact.
- **Six apps** have or will have identity: atrium and newspapper (the two named
  in the request), plus public-resource-map, imbatranimOS, sports-app and
  eventually trips. Designing for two under-counts.
- Atrium and newspapper **disagreed on every row** of the auth model. Settled by
  the cutover: Ward's shape won each one, and each app's revision notes record
  what it gave up.
- Newspapper's **loopback premise is retired**. Its `/uploads/*` exposure was
  closed by intercepting the request rather than authorising it — see that
  repo's `decisions-security.md`.
- prm's public signup **collided with the no-public-signup decision** (Q8). That
  is what moved the estate's boundary from registration to authorization, and
  prm remains the only app with the flag on.

## The shape

**Until 2026-10-13**: apps redirected to one central
`/ward/login`, verified a 15-minute EdDSA access token in a `Path=/` cookie,
and asked `/introspect` with their app key whether the session was live,
caching the answer 30 seconds.

**Now:** Ward is a Fastify + SQLite container at `/ward-api` with a Vite +
React UI at the root of its own host (at `/ward` until 2026-10-22). It owns Ward accounts and **grants**; its own cookies are
scoped to `/ward-api`. Each app owns its accounts and sessions, and local
sign-in never calls Ward. "Sign in with Ward" is a code flow with PKCE and `private_key_jwt`
against Ward's provider at `/ward-api/oidc`. A Ward-originated session is
checked through `POST /session-status` every 30 seconds and fails closed. A
grant still decides who may use the button; the app owns the role. The shared
code is a built, unminified library each app copies into `vendor/ward/`.

## What changed most

Q12 moved the estate's security boundary from **registration** to
**authorization**. Anyone may hold a Ward account; a grant is what lets them
reach anything. That revised two Round 1 decisions and pulled public signup —
with its abuse and recovery costs — into scope. It is the right shape, and it is
also the single largest source of remaining work.

## Known gaps in this corpus

- ~~No `architecture.md`, `api.md` or `data.md`.~~ **Closed 2026-09-06** — not in
  the corpus but in `docs/`, a docs site at `/ward/docs` (Docusaurus since
  2026-10-19). Architecture, the HTTP surface, the data model, configuration
  and app keys are authored there against the code; this corpus is *rendered*
  into the same site rather than duplicated, and `.env.example` stays the
  canonical variable list.
- The research in [landscape.md](./landscape.md) is a survey of published
  comparisons, not hands-on evaluation. Nothing has been installed or measured.
  It documents a road not taken and should not be re-opened casually.
- **The integration gap is closed but narrow.** Nine tests drive the real
  `buildApp()` against a real database and a real key — happy paths and
  revocation, not the mail flow, not a browser, nothing concurrent beyond the
  one refresh race.
- **Two behaviours only the integration suite could see**, both recorded in
  code where they surfaced: the 10-second refresh race carve-out swallows a
  replay that fires too soon, and `session.refresh_denied` is effectively
  unreachable for the everyday disabled account because `/refresh` peeks the
  token's session before the rotation that would write the row.
- **Two review passes per wave have each found bugs the gates could not.** Every
  wave so far shipped at least one Critical or Important defect that typecheck,
  lint and a green suite all missed — the signing key being committable, the WAL
  checkpoint, the verify options bag, the multi-tab refresh. Budget for review as
  part of the work, not as a formality after it.
- The 2026-09-06 integrations changed **other repos'** locked decisions and owed
  revision notes there: atrium's D30 and D35, and newspapper's three security
  calls.
