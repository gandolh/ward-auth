---
name: verify-sessions
description: Model-checks a Ward session's refresh tokens and the sign-ins and password changes that open one, so that a session that ended stays ended, a new password stays the password, and a tab that is still signed in says so. Use before and after a change to rotateRefreshToken, endSession, the revoke functions, POST /refresh, POST /login, POST /account/password, the console's disable or password change, the library's checkSession, or the account page's readSession, and when check-models.mjs says verify-sessions failed.
---

# Verify the refresh tokens of a session

Three small TLA+ models of the code, checked by TLC in every order the steps can happen, and a replay of their paths on
the real code. A session is a row of refresh tokens, each used once and replaced by the next. `Sessions.tla` follows
the tokens of open sessions. `SignIns.tla` follows a sign-in and a password change, which wait for the password check
while something else happens to the account. `AppCheck.tla` follows an app that asks Ward about a session and keeps the
answer.

| Rule in `Sessions.tla` | The harm when it breaks |
|---|---|
| `AnEndedSessionStaysEnded`: a refresh that is under way brings no ended session back | Somebody keeps access that was taken away |
| `ASignOutIsNotUndone`: the same, after a sign-out | You sign out, and the browser is still signed in |
| `OneUsableToken`: a session has at most one usable token | A copied token works beside yours, and nothing notices |
| `ALateSpentTokenEndsItsSession`: a spent token that is shown after the ten seconds ends its session | A copied token raises no alarm |
| `ATabThatLostStaysSignedIn`: a tab says "You're signed out" only when the session is over | You type your password for nothing |
| `NoTabEndsTheSessionInTheTenSeconds`: a tab's own refresh never ends a session whose newest token is that young | You are signed out in every tab and every app |

| Rule in `SignIns.tla` | The harm when it breaks |
|---|---|
| `NoSessionFromAnOldPassword`: every live session was opened with the password of now | You change a password because somebody knows it, and they stay signed in |
| `NoSessionFromBeforeADisable`: a sign-in begun before a disable opens no session | You enable an account again, and an old sign-in is in it |
| `ANewPasswordIsNotUndone`: a change that proved an older password replaces no newer one | Somebody who knows the old password takes the account back |
| `AnEndedSessionOpensNoOther`: a password change from a session that ended changes nothing | A device you signed out gets a new session and signs you out |

| Rule in `AppCheck.tla` | The harm when it breaks |
|---|---|
| `AnAppSeesTheEndInTime`: an app lets nobody in more than 30 seconds after the session ended | You sign out everywhere, and an app stays open for longer than we say |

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

`SignIns.today.cfg` holds for all four of its rules: `POST /login` and `POST /account/password` read the account again
in the transaction that writes, and the change also looks whether its own session is still live. Four configs leave a
part of that out, and each breaks one rule:

- `SignIns.sign-in-trusts-its-read.cfg` and `SignIns.sign-in-misses-a-disable.cfg`: a sign-in that opens its session on
  the row it read before the password check.
- `SignIns.change-trusts-its-read.cfg`: a password change that writes on the row it read before.
- `SignIns.change-forgets-its-session.cfg`: a password change that reads the account again, and not its session.

`AppCheck.today.cfg` holds: `checkSession` keeps an answer for 30 seconds from the moment before it asks.
`AppCheck.from-the-answer.cfg` counts from the answer, which may take five seconds to arrive, and breaks the rule.

## Run it

```sh
node vendor/house-style/bin/check-models.mjs run verify-sessions
npx vitest run replay
```

The first needs Java 11 or later and takes about a minute. The second runs `api/src/auth/sessions.replay.test.ts` and
`api/src/auth/ended-session-change.replay.test.ts` on the real routes, `ui/src/lib/session.replay.test.ts` on the
page's code and `shared-library/src/ward/app-check.replay.test.ts` on the library's client. A test that is expected to fail (`it.fails`)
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
- `SignIns.tla` has two sign-ins, two password changes and three things an admin does. Its sessions have no tokens, and
  a password change moves the browser to a new session. "Sign out my other devices" is `AdminEndsAll`.
- `AppCheck.tla` counts time in steps of 2.5 seconds, with one session and one call at a time.
- Left out of `SignIns.tla`: an account that is deleted, and one whose username changes.
- Also left out: a browser without Web Locks, or one that refuses the lock. Its tabs read out of turn, so both broken rules can happen to them.
