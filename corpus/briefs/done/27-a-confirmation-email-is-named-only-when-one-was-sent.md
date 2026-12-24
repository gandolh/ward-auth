# Brief 27: A confirmation email is named only when one was sent, and ș ț ă come in Ward's own font

**Depends on:** none.

**Builder:** Sonnet: one returned value, four sentences, one font rule.

**Before you start:** run `brief-board guide`.

Filed 2026-12-23 from two questions the owner answered. The code was read again before filing. Line numbers are from
that day.

## Context

**The email.** Ward runs with `WARD_MAIL_TRANSPORT=file` where there is no mail server: the message becomes a file in
`WARD_MAIL_FILE_DIR` (`writeToOutbox`, `api/src/mail/transport.ts:43`). `deliverVerification` answers `true` for that
too (`api/src/features/register/routes.ts:286`), so `POST /register` says `verificationSent: true` and the page tells the
person "We've sent a confirmation link to …" (`ui/src/pages/Register.tsx:114-118`). Nothing will arrive. Two more places
speak of the link as if everybody got one: the hint under the email field (`Register.tsx:261`) and the notice on the
account page (`ui/src/pages/Account.tsx:144-145`).

**The letters.** The page loads one file of Albert Sans, the `latin` one (`ui/src/styles/index.css:7-16`). It has no ș,
ț or ă, so a Romanian name shows those letters in another font, in the middle of a word. The package that is already
installed has the missing part: `albert-sans-latin-ext-wght-normal.woff2`, 23,372 bytes.

The owner's answers, 2026-12-23: stop promising a confirmation email while no mail server is set, yes; a second font
file, only for ș ț ă, yes.

## Decisions

All settled. None is open.

- **`verificationSent` is `true` only when the mail went to a mail server** (`result.kind === "smtp"`). The field, its
  type and the status codes stay, so no caller breaks. Ward's own sign-up page is the only reader of the field in the
  estate.
- **The sentence for `false` stays as it is** (`Register.tsx:121-122`). It is true with no mail server and with one that
  failed, so the page needs no third state and Ward no new field.
- **Everything else in `file` mode stays:** the file is written, the log line too, and a written file is no
  `user.verification_mail_failed` in the audit log. Local work reads the link out of that file.
- **The hint and the notice get words that are true in both modes**, because neither page knows the mode, and a new
  public field only for that is not worth it.
- **The second font file is the `latin-ext` one of the same package**, with the `unicode-range` that the package's own
  `index.css` gives it. A browser downloads it only when a page shows such a letter, so the sign-in page stays as light
  as it is. No preload, no italic, and Fragment Mono stays as it is: it carries ids and timestamps.

## The words, letter for letter

- The hint under the email field: `Kept with your account. It isn't how you sign in.`
- The account page's notice: `Your email address isn't confirmed. Nothing is blocked by that. Confirming an address
  doesn't unlock anything in Ward. If you got a confirmation link, it works for 24 hours, and Ward can't send a new one.`

## Files you OWN

- `api/src/features/register/routes.ts` and `routes.test.ts` beside it, and a new `mail-sent.test.ts` there
- `ui/src/pages/Register.tsx`, `ui/src/pages/Register.test.tsx`, and in `ui/src/pages/Account.tsx` only the notice at
  lines 144-145
- `ui/src/styles/index.css`, a new `ui/e2e/fonts.spec.ts`, `docs/design.md` (Type), `docs/docs/configuration.mdx` (Mail)

## Files you must NOT touch

- `api/src/mail/`, `api/src/config.ts`, `api/src/features/notify/`, `ui/src/pages/Verify.tsx`, the sign-out in
  `Account.tsx` (brief 28)

## What to do

1. Tests first. `routes.test.ts:173` runs in `file` mode and expects `true`: it becomes `false`, and the message is
   still in the outbox. `mail-sent.test.ts` replaces `sendMail` with `vi.mock` so that it answers
   `{ kind: "smtp", messageId: "m" }`, and expects `true`. `mail-failure.test.ts` stays as it is.
2. In `deliverVerification`, return whether the mail left through a mail server.
3. Change the two texts. In `Register.test.tsx`, add a sign-up answered with `verificationSent: false`: the page says
   "didn't go out" and doesn't say "We've sent".
4. Add the second `@font-face` right after the first, same family, weight range and `font-display`, and copy its
   `unicode-range` from `node_modules/@fontsource-variable/albert-sans/index.css`.
5. `fonts.spec.ts`: on `/login`, no request for a `latin-ext` file. After `Ștefan` is typed into Username, exactly one,
   answered with 200.
6. In `docs/design.md`, say that there are two files and when the second is loaded. In `configuration.mdx`, under Mail,
   say that in `file` mode a sign-up answers `verificationSent: false`.

## Acceptance

- `mail-failure.test.ts` passes unchanged.
- A local Ward in `file` mode, in a real browser: sign up at an app that is open for sign-up. The page says that the
  email didn't go out, and the message is in `WARD_MAIL_FILE_DIR`. Its link still confirms the address.
- A screenshot of `/login` with `Ștefan Țăranu` typed into Username, before and after: every letter is drawn in Albert
  Sans after. The browser's network list has the second font file there, and not on an empty `/login`.
- `npm run e2e -w @ward/ui` and `npm run check` exit 0.
- Deploy step, the owner's: `ward server`, then `ward deploy`. Either order works, because the old page can read the new
  answer and the new page the old one.

## Outcome

Done 2026-12-24, in the commit ending in "(brief 27)". Not deployed: `ward server`, then `ward deploy`, in either order.

- With `WARD_MAIL_TRANSPORT=file`, `POST /register` answers `verificationSent: false`, and the page says that the
  confirmation email didn't go out. The message is still written to `WARD_MAIL_FILE_DIR`, and its link still confirms the
  address. The answer is `true` only when a mail server took the mail.
- The hint under the email field and the notice on the account page are true with and without a mail server.
- ș, ț and ă are drawn in Albert Sans. Of the 13 characters of "Ștefan Țăranu", three came from the system's font before
  and none after. The second file (23 KB) is asked for once such a letter is on the page, and not on an empty `/login`.
