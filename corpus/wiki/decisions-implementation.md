---
summary: The locked engineering calls made while building — the raw better-sqlite3 driver and why Knex was rejected, static-import migrations, scrypt over argon2id, the loopback bind default, the WAL checkpoint that makes a database backup honest, why the lockout is not keyed on request.ip, integration tests that drive the real service, the house style, formatted and checked by npm run check (2026-11-11), and the folder package that stands in for domutils in the docs build (2026-12-24). Session mechanics settled during the build live in decisions-tokens.md.
updated: 2026-12-24
---

# Decisions — implementation

The calls made *while building*, as distinct from the design calls that preceded
any code. Same bar as [decisions.md](./decisions.md): **hard to reverse**,
**surprising without context**, **a genuine trade-off** with real alternatives
that were rejected.

This page exists because [decisions.md](./decisions.md) is a design record and
was already near the corpus line cap when the first code landed. Foundational
scope stays there; accounts in [decisions-accounts.md](./decisions-accounts.md),
privilege in [decisions-admin.md](./decisions-admin.md).

**The server's code structure (2026-11-12) lives in
[decisions-structure.md](./decisions-structure.md).**

**Session mechanics settled during the build live in
[decisions-tokens.md](./decisions-tokens.md), not here** — the absolute refresh
family lifetime, logout revoking rather than deleting, and the `sid` claim. They
are build-time calls, but a reader asking "how do sessions work" should find all
of it on one page rather than having to know which half was decided when.

## Raw `better-sqlite3`, not Knex
_2026-09-02, the scaffold_ — Ward talks to SQLite through the driver directly.
Queries are written as SQL.

**Rejected: Knex**, which atrium uses and which would have been the estate's
path of least resistance. Atrium's own **D47** records what it cost there: three
correctness properties held only because two statements could not interleave,
and **all three broke** when a query builder made them able to. Ward's hot path
is session lookup under concurrency — every request from every app introspects —
so the property atrium lost is the property Ward most needs. _(2026-10-13:
`/introspect` is retired; the load is now `/session-status`, once per 30 s per
Ward-originated session.)_ `better-sqlite3` is
synchronous, which is not a limitation here but the mechanism: a statement
cannot interleave with another because there is no await point inside it.

The cost accepted: no query builder, so every query is hand-written SQL and
every schema change is a hand-written migration. At this schema's size — five
tables — that is a smaller cost than the class of bug it removes.

## Migrations are a static import list, never a directory scan
_2026-09-02, the scaffold_ — `api/src/db/migrations/index.ts` holds a hand-maintained
array. Adding a migration means importing it and appending to that array.

A directory-scanning migration source reads files off disk at runtime and picks
a loader by extension. That does not survive this build: in development the
migrations are `.ts` executed by `tsx`, in production they are `.js` under
`dist/`, and `tsc` does not copy `.ts` sources into its output — so a scan finds
a **different set of files depending on how the process was started**. Listing
them statically means the compiler resolves them, they land in `dist/` like any
other module, and dev and production run byte-identical migration code.

Array order is run order; new entries go at the end. **Never rename or reorder
an applied entry** — the name is the recorded identity in `ward_migrations`, so
a rename re-runs a migration that has already been applied. This is enforced in
both directions by the runner, not merely documented.

## `node:crypto` scrypt for passwords, not argon2id
_2026-09-02, the scaffold_ — Password hashing uses scrypt from Node's standard
library. No dependency is added for it.

**Rejected: argon2id**, which is the current recommendation and would be the
default answer to "what should hash these passwords". Three things decide it the
other way here. It is a native dependency, and Ward's whole value is being a
small service that six apps can rely on staying up — a native build that fails
on a Node upgrade takes the estate's login with it. Atrium already proves scrypt
works in this estate. And the [full prune](./decisions-accounts.md) means there
are **no existing hashes to migrate**, so nothing but taste constrains the
choice, in either direction.

The honest statement of the trade: argon2id resists GPU attack better, and for a
population of the owner plus a few known people behind a login page on one VPS,
that margin buys less than a zero-dependency standard-library primitive does.
Revisit if Ward ever holds accounts for strangers at volume — the prune means a
rehash-on-next-login migration is always available.

## Ward binds loopback by default
_2026-09-02, the scaffold_ — `HOST` defaults to `127.0.0.1`. Caddy reverse-proxies
to it over loopback on the same box.

**Rejected: `0.0.0.0`**, which is what atrium does. Atrium's "Caddy is the only
way in" assumption therefore rests on the firewall alone — one misconfigured
rule and the API is directly reachable. Binding loopback makes that assumption
true in the kernel rather than in a policy file. Widening it is still one
explicit `HOST=` away for anyone who genuinely needs it.

## The database handle is closed on shutdown, and that is a backup decision
_2026-09-02, the scaffold, found in review_ — shutdown closes the SQLite handle
before exit (since 2026-11-12 in `server.ts`'s `close-with-grace` callback,
after `app.close()`). This looks like ordinary cleanup before `process.exit` and is not.

SQLite in WAL mode runs its checkpoint **on close**. Without that close,
committed data stays in `ward.db-wal` and the `ward.db` file itself can be
empty — measured at 4096 bytes with **zero tables** after a full
boot → serve → SIGTERM cycle, which is every restart and every deploy.

This matters because the operator is told, correctly, that the database "is the
only copy of who anybody is — back it up." A backup that copies `ward.db` alone
would have captured nothing and reported success. **A backup must take all
three files together** — `ward.db`, `ward.db-wal`, `ward.db-shm` — and must not
treat the sidecars as disposable while the process is running.

Recorded as a decision rather than a bug fix because the tempting cleanup —
"`process.exit` closes everything anyway, drop the redundant `close()`" — is
wrong for a reason nothing in the code makes visible.

## The lockout is keyed on the forwarded address, never `request.ip`
_2026-09-04, login and refresh_ — `lockoutKeyFor` uses the socket peer when it is not
loopback, and otherwise the **last** `x-forwarded-for` element.

**Rejected: `request.ip`**, the obvious choice, which is wrong here for a
reason specific to this estate: Ward binds loopback and Caddy proxies to it, so
`request.ip` is `127.0.0.1` for **the entire internet**. Keying on it means the
sixth failed login anywhere in the estate locks out everybody — the measure
becomes the outage.

**Rejected: the first `x-forwarded-for` element**, the other obvious choice.
Caddy *appends* the peer it observed, so the last element is the one Caddy
vouches for; a client prepending a spoofed address only adds an element nobody
reads. Taking the first would let anyone choose their own lockout bucket, or
someone else's.

The header is honoured **only when the peer is loopback** — a direct connection
cannot talk its way into a different bucket. Also rejected, upstream of all of
this: keying on **username**, which lets a stranger lock a real person out of
their own account indefinitely.

> **Revised 2026-10-13 — loopback is not the only proxy any more.**
> "Only when the peer is loopback" assumed pm2 on the host. In a container that
> publishes `127.0.0.1:<port>`, host Caddy reaches Ward through Docker's proxy,
> so the peer is a bridge address; locally it is the Caddy container. The
> header was ignored for every request and the whole internet shared one
> bucket, which is the outage this decision exists to prevent. It was live for
> Ward from the container cutover, and shared library 0.2.0 inherited it. The
> header is now honoured when the peer is loopback **or inside a trusted
> range**: `WARD_TRUSTED_PROXIES` for Ward and `AUTH_TRUSTED_PROXIES` (or
> `wardAuth`'s `trustedProxies`) for apps on library 0.3.0. Both are
> comma-separated addresses or CIDR ranges, and unset still means loopback
> only. Still the **last** element, and still no walking leftwards past
> trusted hops, since anything on a trusted bridge could then pick its bucket.
> A malformed entry or a `/0` stops the boot. Production is Docker's default
> `172.16.0.0/12` unless a stack pins its subnet; locally the compose network
> is pinned to `10.87.92.0/24`. An `X-Forwarded-For` from an untrusted peer
> now logs a throttled warning, because this went unnoticed for want of one.

## Integration tests drive the real `buildApp`, not a hand-built instance
_2026-09-04_ — `api/src/integration/` uses the assembled service: real
`buildApp()`, a real on-disk database, a real generated Ed25519 key, over
`app.inject`.

Recorded because the alternative is so tempting and so much cheaper. Every test
before this built its own Fastify instance or opened `:memory:` directly, and
the count — 429 at the time — overstated the confidence: nothing had run a full
sign-in → introspect → revoke cycle through the real thing.

It paid for itself on the first run, finding two behaviours no per-module test
can reach: the **10-second refresh race carve-out swallows a replay that fires
too soon** (a naive login → refresh → replay is treated as two tabs racing, so
nothing is revoked — the unit tests call `rotateRefreshToken` directly in
whatever order they like and never hit it), and **`session.refresh_denied` is
effectively unreachable** for the everyday disabled account, because `/refresh`
peeks `sessionForRefreshToken` — which already excludes a disabled account —
before the rotation that would write the row.

## The house style, formatted and checked
_2026-11-11_ — Ward follows the estate's house style, from the `house-style`
configs copied into `vendor/house-style/` by `npm run house-style:sync`, and
`npm run check` (typecheck, lint, format, conventions, tests) is the gate.

- **Width 120**, with trailing commas, over everything but Markdown, the
  corpus, `docs/` and the vendored copy. Ward was formatted at 100, so the
  one-off reformat touched 138 files; `.git-blame-ignore-revs` skips it.
- **Vendored, not a dependency.** The image has no git, and npm locks a
  `github:` dependency as a git URL, so both `npm ci` stages would need it.
- **`tsconfig.base.json` holds the house flags itself** instead of extending
  the vendored base: the image's deps stage copies only that file.
- **Compiler first, kept.** ESLint adds only what the compiler can't see: six
  typed rules (floating and misused promises, awaits, exhaustive switches,
  dead assertions, type imports), no enum, no `!` outside tests (a guard
  instead), no TODO comment, `console` only before a logger exists or in a
  CLI, `process.env` only in `config.ts`.
- **Proved on emitted code.** Each step compared what it builds: every file
  minified before and after the reformat, and the library's bundles and
  `api/dist` after each fix. A step that changed a bundle's code took a
  library version (0.7.1).

**Rejected:** typescript-eslint's `recommendedTypeChecked` as a whole (it
repeats the compiler and flags the house's own patterns);
`exactOptionalPropertyTypes` for now (24 errors, counted for a later brief);
Markdown under Prettier (the corpus has its own lint).

## `domutils` is a folder of our own over the fixed release
_2026-12-24_ — Docusaurus's packages ask for `domutils` 2.8 and 3.2, which have six advisories, fixed in 4.1.0. The 4
line dropped seven names they use, so a plain override breaks the docs build. `vendor/domutils-compat/` exports all of
4.1.2 and adds the seven; `npm audit` still checks the real package, as `domutils-upstream`. Two steps, npm writing the
lockfile: override `^4.1.2`, `npm install` and `npm update domutils`; then the folder as a dependency, the override
`$domutils` and `npm install` twice. Done in one, the links break and the audit still looks clean: trust `npm ls`.
All three go when `cheerio`, `cheerio-select`, `css-select`, `htmlparser2` and `renderkid` ask for 4.1 themselves.
