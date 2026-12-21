# Brief 15: ward-auth 1.3.0, one set of sign-in words, the sign-in form and the origin check

**Depends on:** none.

**Builder:** Opus: a library minor that ten apps switch to, with words users read.

**Before you start:** run `brief-board guide`.

## Context

The apps that sign in through this library copy three things around it.

- **The words.** Ten apps have a `messages.ts` that turns the library's error codes into sentences. Two of them
  match with the app's name swapped in. The other eight have drifted apart by accident, from 20 to 134 lines. Since
  1.2.0 a sign-in cancelled at Ward has its own code, `cancelled`, and no app has words for it yet: 20 of the 22
  vendored copies are still at 1.1.0.
- **The sign-in form's logic.** Seven sign-in pages hold the same 20-line submit: the name is trimmed, the first
  empty field is focused and marked, and after a refusal the password is cleared and focused. Three more do less, and
  the owner chose on 2026-12-21 that they move to it too.
- **The origin check.** `sameOrigin` in `src/fastify/http.ts` guards the library's own routes, but it isn't
  exported. Seven servers carry a copy of it to guard their own writes.

The owner decided on 2026-12-21 that every app gets one set of sign-in words with its own name in them, and that a
sign-in cancelled at Ward reads "Sign-in cancelled.". The research behind this brief is my-personal-skills'
`corpus/wiki/shared-libraries-2026-12-21.md`. Each app then switches in a brief of its own.

## Decisions

All settled. None is open.

- **Version 1.3.0, a minor.** Three things are added and nothing that exists changes: no route, cookie, token,
  error body or migration (hard rule 1 holds). `package.json` goes to `1.3.0`, and `CHANGELOG.md` gets the entry and
  the upgrade notes below.
- **The server bundle exports `sameOrigin`** from `src/index.ts`, unchanged: `sameOrigin(request, publicOrigin)`.
  Absent headers pass. `Sec-Fetch-Site` must be exactly `same-origin`, and an unparseable `Origin` (the literal
  `null` included) is a mismatch. Its doc comment gains one paragraph: an app refuses a cross-origin write on its
  own routes with `method is not GET, HEAD or OPTIONS && !sameOrigin(request, publicOrigin)`, and answers with its
  own error body. No hook or plugin ships, because each app's refusal has its own body and words. `crossSite` stays
  internal.
- **The React bundle gains `authMessages(appName: string): AuthMessages`**, in a new `src/react/messages.ts`
  exported from `src/react/index.ts` with its type:

  ```ts
  export interface AuthMessages {
    waitText(seconds: number): string;
    loginMessage(error: AuthError): string;
    wardSignInMessage(error: AuthError): string;
    sessionReasonMessage(reason: string | undefined): string | null;
    accountMessage(error: AuthError): string;
  }
  ```

  The sentences are the table below, with `{App}` replaced by `appName`. They are the set almanac and orangery show
  today, plus the `cancelled` lines. A code a function doesn't list gets that function's default.
- **The React bundle gains `useSignInForm(options): SignInForm`**, in a new `src/react/sign-in-form.ts` exported
  from `src/react/index.ts`. It holds the form's state and its submit and renders nothing:

  ```ts
  export interface SignInFormOptions {
    pending: boolean;
    login?: (username: string, password: string) => Promise<boolean>;
    onSignedIn?: () => void;
  }
  export interface SignInForm {
    username: string;
    password: string;
    setUsername(value: string): void; // also clears missing when it is "username"
    setPassword(value: string): void; // also clears missing when it is "password"
    missing: "username" | "password" | null;
    usernameRef: RefObject<HTMLInputElement | null>;
    passwordRef: RefObject<HTMLInputElement | null>;
    submit(event: FormEvent): void;
  }
  ```

  `submit` calls `event.preventDefault()`, then does nothing while `pending`. It trims the name and sets `missing` to
  the first empty field (`username`, then `password`), focusing it and stopping there. Otherwise it calls
  `login(trimmedName, password)`. On `true` it calls `onSignedIn`. On `false` it clears the password and focuses its
  field. When `login` is absent nothing is sent. The hints shown for `missing` stay in each app's markup.
- **No DOM lib.** `shared-library/tsconfig.json` stays `"lib": ["ES2022"]`: adding `"DOM"` breaks three types in the
  server code that shares the program (tried on a scratch copy on 2026-12-21). The refs are typed
  `RefObject<HTMLInputElement | null>`, React's own declaration, which is the full DOM type in an app. The hook
  reaches `focus()` through a small local helper that casts the ref's value to `{ focus(): void }`, the way
  `client.ts` reaches the browser's globals. That scratch copy passed the typecheck, lint, knip, the tests and the
  build this way.
- **Tests** go beside the code: `src/react/messages.test.ts`, which checks every listed code in each function, the
  app's name in place, the `cancelled` lines, `waitText` at 1, 59, 89, 90 and 600 seconds and the defaults; and
  `src/react/sign-in-form.test.ts` under `// @vitest-environment jsdom`, which drives the hook with `renderHook` and
  `act` from `@testing-library/react`. Both packages are already in the root `node_modules` from `ui/`. The test
  covers an empty name, an empty password, a name of spaces, the refusal, the success with `onSignedIn` and a submit
  while pending. `vitest.config.ts` already includes `shared-library/**/*.test.ts`. `shared-library/package.json`
  lists `@testing-library/react` at `16.3.3` (the pin `ui/` uses) under `devDependencies`, and `npm install` adds
  its one lockfile line: without it knip reports an unlisted dependency and the gate fails.
- **README:** the shared-library README's API list gains the three exports with one line each.
- **The libraries repository's copy follows.** It holds Ward's compiled copy in `ward/`, with `ward.md` and a row in
  its README naming the version. Once this repository's check passes, refresh it as `ward.md` says (`npm run vendor
  -w @ward/shared-library -- <the libraries checkout>/ward`), set 1.3.0 in `ward.md` and the README's table, and
  commit that in the libraries repository on its own. The apps may vendor from either place.

### The sentences

`{App}` is the app's name. `UNREACHABLE` is "{App} can't be reached. Check your connection and try again.".
`tooManyTries` is "Too many tries. Wait a few minutes, then try again." without `retryAfterSeconds`, and "Too many
tries. Wait {waitText(retryAfterSeconds)}, then try again." with it.

`waitText(seconds)`: under 90 seconds, `max(1, ceil(seconds))` followed by "second" or "seconds"; from 90 on,
`ceil(seconds / 60)` followed by "minutes".

| Function | Code | Sentence |
|---|---|---|
| `loginMessage` | `invalid_credentials` | Wrong username or password. |
| | `too_many_attempts` | `tooManyTries` |
| | `cross_site` | Open {App} from its own address to sign in. |
| | `network` | `UNREACHABLE` |
| | default | Couldn't sign in. Try again. |
| `wardSignInMessage` | `access_denied` | Ward didn't let you in to {App}. Sign in with your password, or ask the owner to allow {App} for your account in Ward. |
| | `cancelled` | Sign-in cancelled. |
| | `ward_unavailable` | Ward isn't answering. Sign in with your password instead. |
| | `ward_misconfigured` | Sign in with Ward isn't set up right on this server. Sign in with your password. |
| | `invalid_callback` | That Ward sign-in expired. Try again. |
| | `network` | `UNREACHABLE` |
| | default | Couldn't sign in with Ward. Try again, or sign in with your password. |
| `sessionReasonMessage` | `ward_unavailable` | Ward is unreachable right now, so your Ward sign-in has paused. Sign in with your password. |
| | `ward_session_ended` | Your Ward session ended. Sign in again. |
| | `ward_misconfigured` | Sign in with Ward isn't set up right on this server. Sign in with your password. |
| | anything else | `null` |
| `accountMessage` | `invalid_credentials` | That isn't your current password. |
| | `username_taken` | That username is taken, or looks too much like one that is. Pick another. |
| | `invalid_username` | Use 1 to 256 characters for a username. |
| | `invalid_request` | Enter your current password. |
| | `password_too_short` | Use at least 8 characters. |
| | `password_too_long` | That password is too long. Use at most 1,024 characters. |
| | `too_many_attempts` | `tooManyTries` |
| | `already_linked` | A Ward account is already linked. |
| | `ward_account_in_use` | That Ward account is linked to another {App} user. |
| | `ward_account_mismatch` | That was a different Ward account. Use the one you linked. |
| | `access_denied` | Ward didn't let you in to {App}. Allow {App} for your account in Ward, then try again. |
| | `cancelled` | Sign-in cancelled. |
| | `invalid_callback` | That Ward sign-in expired. Try again. |
| | `ward_unavailable` | Ward isn't answering right now. Try again later. |
| | `ward_misconfigured` | Ward isn't set up right on this server. Check the WARD_OIDC settings. |
| | `no_local_password` | Set your {App} password first (Change password), so you can still sign in without Ward. |
| | `not_linked` | No Ward account is linked. |
| | `reauthentication_required` | Confirm it's you with Ward first, then set the password. |
| | `unauthorized` | Your session ended. Sign in again. |
| | `network` | `UNREACHABLE` |
| | default | That didn't work. Try again. |

One sentence differs from almanac's: `no_local_password` says "your {App} password" where almanac says "an Almanac
password", so the article reads right before any name.

### The changelog entry

The entry says what the three exports are, then gives the upgrade notes from 1.2.0 and from 1.1.0:

- Re-vendor both copies (`npm run vendor -- <server folder>/vendor/ward`, then the same for the web folder). No
  migration.
- `messages.ts` becomes `export const { waitText, loginMessage, wardSignInMessage, sessionReasonMessage,
  accountMessage } = authMessages("<App>");`, keeping any app-only words beside it.
- A sign-in page with the shared submit takes its state from `useSignInForm` and keeps its markup.
- A server with its own copy of the origin check imports `sameOrigin` instead.
- From 1.1.0, 1.2.0's notes apply too: `cancelled` now reaches the app, and `authMessages` has words for it.

## Files you OWN

- `shared-library/src/react/messages.ts`, `shared-library/src/react/messages.test.ts`,
  `shared-library/src/react/sign-in-form.ts`, `shared-library/src/react/sign-in-form.test.ts`
- `shared-library/src/react/index.ts`, `shared-library/src/index.ts` (the export lines only),
  `shared-library/src/fastify/http.ts` (the `sameOrigin` doc comment only)
- `shared-library/package.json` (the version and the one devDependency), `package-lock.json` (that line),
  `shared-library/CHANGELOG.md`, `shared-library/README.md`
- In the libraries repository: `ward/` (generated), `ward.md` and the README's Ward row
- `corpus/wiki/` pages that list the library's exports or version, `corpus/log.md`

## Files you must NOT touch

- `api/`, `ui/`, `docs/`, `shared-library/tsconfig.json`, every other file of `shared-library/src/`, the
  migrations, and other repos beyond the libraries repository's Ward copy.
- The apps' vendored copies: each app re-vendors in its own brief.

## Steps

1. Add the two modules and their tests, then the exports.
2. Bump the version and write the changelog entry and the README lines.
3. `npm run check`, then `npm --prefix shared-library run build` and confirm that `dist/ward-auth.d.ts` declares
   `sameOrigin`, and that `dist/ward-auth-react.d.ts` declares `authMessages`, `useSignInForm` and their types.
4. Refresh the libraries repository's `ward/` and commit it there.
5. Close the brief: the log entry, then move it to `done/`.

## Acceptance

- [x] `npm run check` exits 0, the two new test files included.
- [x] The built `ward-auth.d.ts` exports `sameOrigin`. The built `ward-auth-react.d.ts` exports `authMessages`,
      `AuthMessages`, `useSignInForm`, `SignInForm` and `SignInFormOptions`. Neither bundle imports the other or any
      `node:` module from the React side.
- [x] `git diff --stat` shows no change under `api/`, `ui/`, `docs/` or `shared-library/src/store/`.
- [x] `shared-library/package.json` says `1.3.0`, and `CHANGELOG.md`'s top entry is `## 1.3.0` with the upgrade
      notes above.
- [x] `authMessages("Almanac")` returns, for every code in the table, the sentence in the table with the name in
      place (the test shows it).
- [x] The libraries repository's `ward.md` and README name 1.3.0, and its `npm run versions -- ward` still lists
      every app's copy.
- [x] `bash corpus/lint.sh` passes.

## Owner steps

- None for Ward itself: the library ships inside each app, so nothing deploys from this repo. The apps' switch briefs
  carry their deploys.

## Owner decisions

- 2026-12-21, owner: "One shared set". Every app shows the same sign-in words with its own name in them, and a
  sign-in cancelled at Ward reads "Sign-in cancelled.". Eight apps' wording changes slightly.
- 2026-12-21, owner: satchel, atrium and newspapper move to the shared sign-in form as well; each app's own brief
  says which of the three exports it takes; the two Romanian apps (Gazette, Mercatus) keep their own words and show a
  quiet line for `cancelled`.
- The controller's calls: Gazette's and Mercatus' words stay Romanian (a language is not drift);
  `no_local_password` says "your {App} password".

## Outcome (2026-12-21)

Built in 7584797 (the two modules, their tests, the exports) and 1769f4f (the version, the changelog, the README).
The libraries repository's copy is its commit adf575c.

- The React bundle exports `authMessages(appName): AuthMessages` and
  `useSignInForm(options: SignInFormOptions): SignInForm`, with the types as decided; the server bundle exports
  `sameOrigin(request, publicOrigin)`, unchanged but for one paragraph of its doc comment. The sentences are the
  table's. The hook reaches `focus()` through a structural cast, and `shared-library/tsconfig.json` is unchanged.
- `npm run check` exits 0: 78 test files and 1492 tests, against 76 and 1431 after Brief 14; the 61 new tests are
  in the two new files. `messages.test.ts` checks every code in the table with "Almanac", the defaults, the waits
  (0, 1, 1.2, 59, 89, 90 and 600 seconds) and a second name; `sign-in-form.test.ts` drives the hook with
  `renderHook` under jsdom and reads the focus from the document. Each of four breaks (no pending guard, no trim,
  the password kept or not focused after a refusal) failed a test when tried by hand.
- `npm --prefix shared-library run build` exits 0. `ward-auth.d.ts` exports `sameOrigin`; `ward-auth-react.d.ts`
  exports `authMessages`, `AuthMessages`, `useSignInForm`, `SignInForm` and `SignInFormOptions`. The React bundle
  imports only `react`, and neither bundle imports the other. A scratch page typed with the DOM library and
  `skipLibCheck` off compiled against the built files (the hook on a form, `sameOrigin` in a guard).
- No change under `api/`, `ui/`, `docs/` or `shared-library/src/store/`. `package-lock.json` changed in two lines:
  the new devDependency and the workspace's version.
- The libraries repository: `ward/` is 1.3.0, written by the vendor script; `ward.md` and the README's table say
  1.3.0; `npm run versions -- ward` lists all 22 app copies; its `npm run check` exits 0.

**Deviation:** the README has no list headed "API"; the three lines went into "What an app gets", the list of what
the library gives an app.

**Not run:** nothing skipped. **Owner steps:** none here; each app's switch brief carries its deploy.
