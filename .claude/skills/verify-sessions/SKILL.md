---
name: verify-sessions
description: Model-checks a Ward session's refresh tokens, so that a session that ended stays ended and a tab that is still signed in says so. Use before and after a change to rotateRefreshToken, endSession, the revoke functions, POST /refresh, the console's disable, or the account page's readSession, and when check-models.mjs says verify-sessions failed.
---

# Verify the refresh tokens of a session

A small TLA+ model of the code, checked by TLC in every order the steps can happen, and a replay of its paths on the
real code. A session is a row of refresh tokens, each used once and replaced by the next.

| Rule in `Sessions.tla` | The harm when it breaks |
|---|---|
| `AnEndedSessionStaysEnded`: a refresh that is under way brings no ended session back | Somebody keeps access that was taken away |
| `ASignOutIsNotUndone`: the same, after a sign-out | You sign out, and the browser is still signed in |
| `OneUsableToken`: a session has at most one usable token | A copied token works beside yours, and nothing notices |
| `ALateSpentTokenEndsItsSession`: a spent token that is shown after the ten seconds ends its session | A copied token raises no alarm |
| `ATabThatLostStaysSignedIn`: a tab says "You're signed out" only when the session is over | You type your password for nothing |
| `NoTabEndsTheSessionInTheTenSeconds`: a tab's own refresh never ends a session whose newest token is that young | You are signed out in every tab and every app |

## What it found

The first four rules hold in the code of 2026-12-22. `rotateRefreshToken` and `endSession` are one transaction each, and
every ending revokes the whole session. Four configs break one of these rules each, so they show what the code must keep:

- `Sessions.waits-in-the-middle.cfg`: an `await` between spending a token and storing the next one.
- `Sessions.reads-then-spends.cfg`: a `SELECT` that looks whether the token is unspent, before the `UPDATE`.
- `Sessions.ends-one-token.cfg`: a sign-out that revokes the token it was shown and not the session.
- `Sessions.forgives-always.cfg`: a lost race that is forgiven however old the next token is.

The last two broke in the account page until 2026-12-22, when its tabs began to take turns in `readSession`
(`readInTurn`, with a Web Lock). The `today` configs hold with `OneByOne = TRUE` and `WaitsTooLong = "only asks"`: a tab
that waited more than five seconds for its turn asks `/session` and spends no token.
`Sessions.waits-and-refreshes.cfg` shows why: a tab that reads out of turn and refreshes breaks
`ATabThatLostStaysSignedIn`.

- **`ATabThatLostStaysSignedIn`.** Two tabs came back after more than 15 minutes and refreshed with one token. Ward
  refuses the second one and leaves the session alone, but `readSession` ignores what `/session` answers after a refused
  refresh. Believing that answer is not enough (`Sessions.looks-again.cfg`, without the turns): the refusal can arrive
  before the first tab's cookies.
- **`NoTabEndsTheSessionInTheTenSeconds`.** With a third tab, the second tab's request could arrive when the new token
  had been spent too. Ward then ends the session, as it should: it can't tell this from a copied token.

`Sessions.one-by-one.cfg` holds for all six with three tabs of one browser.

## Run it

```sh
node vendor/house-style/bin/check-models.mjs run verify-sessions
npx vitest run replay
```

The first needs Java 11 or later and takes about half a minute. The second runs `api/src/auth/sessions.replay.test.ts` on
the real routes and `ui/src/lib/session.replay.test.ts` on the page's code. A test that is expected to fail (`it.fails`)
names the rule its bug breaks. It turns red once the bug is gone.

## When you change the code

1. Change the model in the same way. The comment over each action names its function. One action is one transaction, one
   answer that arrives, or the code between two `await`s.
2. Run both commands. Read a broken rule's path with `/statechart`, then find each of its steps in the code. If a step
   can't happen there, the model is wrong. If every step can, it is a bug, and a replay shows it.
3. `node vendor/house-style/bin/check-models.mjs sync verify-sessions` records the files' contents once every run gives
   its recorded result. Run it only after steps 1 and 2.

## What it covers

- Two open sessions of one account: a browser with two tabs and a second device with one, three tokens for each session.
  The three-tab configs have one browser with three tabs.
- The endings are the functions of `api/src/db/refresh-tokens.ts` that revoke, each in one transaction. "Sign out my
  other devices" is `RevokeFamily` for the other device's session.
- Time is two events: ten seconds pass, fifteen minutes pass. The second one never happens in the middle of a request.
- Left out: an answer that gets lost, a tab closed during its refresh, two refresh cookies in one request, the 30-day
  limit, and two refreshes in the same millisecond.
- Also left out: a password change, which moves the browser to a new session.
- Also left out: a browser without Web Locks, or one that refuses the lock. Its tabs read out of turn, so both broken rules can happen to them.
