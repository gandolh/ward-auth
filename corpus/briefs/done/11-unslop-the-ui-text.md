# Brief 11: Unslop Ward's UI text

**Depends on:** brief 10 (its page `wiki/ai-tells.md` and the todo `todos/unslop-the-ui.md`).

**Builder:** Sonnet. The rows are fixed strings; the one judgement is which owner calls change anything.

**Before you start:** run `brief-board guide` (the repo's `CLAUDE.md` says so).

Promoted 2026-12-11 from `todos/unslop-the-ui.md`, the whole todo.

## Context

Brief 10 listed the Change rows for Ward's UI text: mostly the em dash (pattern 13), a few connector colons
(14), a few passive or abstract phrasings (26, 28, 30) and one name drift (11). It also listed four slips found while
reading, and the API error bodies the library or Ward's pages match on. The look had no Change rows.

Today's source matched every row. The strings live in 13 UI files and 3 server files
(`api/src/features/register/routes.ts`, `api/src/oidc/provider.ts`, `api/src/mail/templates.ts`).

## Decisions

All settled, none open.

- **Owner answer, 2026-12-09:** "Go with recommended for all of them." The controller read that as: take each page's
  recommendation. Owner calls 1 to 9 on the page all recommend keep, leave or change none, so they change nothing:
  curly quotes stay, the console keeps "does not" and the public pages contractions, "turned off", "revoke" and
  "registry" stay, the five reassurance lines stay, and the plain server pages' look is untouched (it is the approved
  look's call).
- **Error bodies change none** (call 8), so the library's matched strings, `shared-library/` and its version stay as
  they are, and no test moves.
- **The four slips, controller's calls:** `Use 1024 characters or fewer.` (a fact fix); the register route's expired
  page says `Sign in. Ward cannot send a new one yet.` instead of promising a new link (the todo's alternative row for
  the same line, because the Verify page already says so); `six apps'` becomes `the app's` (a slug is in one app's
  configuration); the audit filter's placeholder uses `alex`, the sample name the e2e specs use, not a real first
  name. The two dead branches in `Account.tsx` (`CAN_CHANGE_OWN_PASSWORD`, `CAN_REVOKE_OTHER_SESSIONS`) stay: deleting
  them is a code change for a brief of its own, and their dashes go with them.
- **Wording** follows the todo's Proposed column exactly. Where the Proposed column and a neighbouring sentence
  disagree on case or full stop, the sentence reads right on its own.
- No route, cookie, token or error body changes.

## Steps

1. Apply every row of the todo, as one commit.
2. Tests: a test that sees the expired-link page and the verification mail carry the new words, seen failing on
   today's code first.
3. `npx prettier --write` the touched files, then the full `npm run check` once.

## Files you OWN

- The 13 UI files and 3 server files above, `ui/src/console-api.ts`, and the two test files that gain a test
  (`api/src/features/register/routes.test.ts`, `api/src/mail/templates.test.ts`).
- Corpus: this brief, the todo, `wiki/status.md`, `wiki/ai-tells.md` (links), `log.md`, `index.md` if the lint asks.

## Files you must NOT touch

- `shared-library/`, `design/`, `api/src/oidc/denials.ts`, and every error body.

## Acceptance

- [ ] No `—` is left in a string a person reads, except the two dead branches in `Account.tsx`.
- [ ] The new tests pass and failed first on today's code; `npm run check` exit 0; `bash corpus/lint.sh` OK.
- [ ] End move `ready_for_deploy`, owner step `node cli.ts ward all` from the vps-deploy checkout (UI and server).

## Owner steps

- `node cli.ts ward all`, from the vps-deploy checkout.

## Outcome

Built 2026-12-11 on `main` (4e9343f), not pushed; the board column is Ready for deploy (`node cli.ts ward all`).

- **Words.** Every row of the todo applied across 13 UI files and 3 server files, plus the four slips (1024 limit,
  `the app's` configuration, `alex` placeholder, the expired-link page no longer promising a new link). The two dead
  branches in `Account.tsx` keep their dashes; deleting them is a brief of its own.
- **Kept.** Owner calls 1 to 9 took the page's recommendations, so nothing else moved. No error body, `denials.ts` or
  `shared-library/` change; no test matched a changed string.
- **Tests.** Two new tests (the expired-link page, the verification mail's sign-off) failed on the old strings first.
  `npm run check` exit 0.
- **Not shot.** The pass had no look rows, so no screens were captured.
