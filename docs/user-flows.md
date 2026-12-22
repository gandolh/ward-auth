# User flows

The four flows Ward exists for, in the words on the screen. They were read from the code at `9a935a4` (2026-12-22) and
drawn with `/statechart`: TLC walked every order of steps in each. What happens when several tabs refresh one session, or
when a session is ended during a refresh, is in the
[verify-sessions skill](../.claude/skills/verify-sessions/SKILL.md). How sessions and tokens work is on the docs site's
[Sessions and tokens](docs/sessions.mdx) page.

## Sign in to an app with Ward

```mermaid
stateDiagram-v2
  direction LR
  s0: The app's sign-in page
  s1: Ward offers Continue as you, or Use another account
  s2: Ward asks for your username and password
  s3: The app says Sign-in cancelled
  s4: The app says Ward didn't let you in
  s5: In the app, signed in
  s6: Ward says This account is turned off
  s7: Ward says That username and password don't match
  s8: Ward says Too many sign-in attempts from your network
  [*] --> s0
  s0 --> s1: you press Sign in with Ward [signed in to Ward before]
  s0 --> s2: you press Sign in with Ward
  s1 --> s2: you press Use another account
  s1 --> s3: you press Back to the app
  s1 --> s4: you press Continue as [no grant for this app]
  s1 --> s5: you press Continue as
  s2 --> s3: you press Back to the app
  s2 --> s4: you press Sign in [no grant for this app]
  s2 --> s6: you press Sign in [the account is disabled]
  s2 --> s7: you press Sign in [wrong name or password]
  s2 --> s5: you press Sign in
  s3 --> s0: you start again
  s6 --> s2: you type another account
  s7 --> s2: you type it again
  s7 --> s8: you try again after five wrong tries
  s8 --> s2: the wait on the page is over
```

A right password is not enough to get into an app: the account needs a grant for that app, which an admin usually gives in
the console. Without one, the app says "Ward didn't let you in", and Ward says nothing itself. The five wrong tries are counted
for the whole network for 15 minutes, so one device can lock out another behind the same router.

Left out: a form that was open for more than 10 minutes (Ward then says "This sign-in has expired" after a right
password), the app's own password form beside the button, Ward or the app not answering, an account that asks to sign in
for the first time in an app (the app makes its user then), and linking Ward to an account the app already has.

## Sign out my other devices, or change the password

```mermaid
stateDiagram-v2
  direction LR
  state "At the same time" as all {
    state "This device" as r0 {
      s0: Your account
      s1: That's not your current password
      s2: Password changed. This browser is still signed in
      s3: 1 other session signed out
      s4: Too many attempts at changing your password
      [*] --> s0
      s0 --> s1: you press Change password [wrong current password]
      s0 --> s2: you press Change password
      s0 --> s3: you press Sign out my other devices
      s1 --> s0: you type it again
      s1 --> s4: you try again after five wrong tries
      s4 --> s0: the wait on the page is over
    }
    --
    state "Another device" as r1 {
      s5: In an app, signed in
      s6: Ward's account page is open
      s7: The app says Your Ward session ended. Sign in again
      s8: The page says You're signed out
      [*] --> s5
      [*] --> s6
      s5 --> s7: the app asks Ward again [the session was ended]
      s6 --> s8: the page loads again, or you press a button on it [the session was ended]
    }
  }
```

The other device isn't told. An app asks Ward at most every 30 seconds, and Ward's own page asks when it loads or when you
press a button on it. Until then the other device still shows what it showed before. After a password change this browser
has a new session, so its own apps ask you to sign in again too.

Left out: a new password that is too short or typed differently the second time, Ward not answering, and a page that has
been open for more than 15 minutes. On such a page both buttons answer "You're signed out" until you load it again.

## An admin ends a session or disables an account

```mermaid
stateDiagram-v2
  direction LR
  state "At the same time" as all {
    state "The console" as r0 {
      s0: The account, with its live sessions
      s1: Disabled, and its sessions revoked
      s2: That session was ended
      s3: Re-enabled. Its old sessions did not come back
      [*] --> s0
      s0 --> s1: Disable account, then Disable and end sessions
      s0 --> s2: End this session, or End all sessions
      s1 --> s3: Re-enable account
      s2 --> s1: Disable account, then Disable and end sessions
    }
    --
    state "The person" as r1 {
      s4: In an app, signed in
      s5: The app says Your Ward session ended. Sign in again
      s6: Ward's password form
      s7: Ward says This account is turned off
      s8: In the app again, a new session
      [*] --> s4
      s4 --> s5: the app asks Ward again [the session was ended]
      s5 --> s6: they press Sign in with Ward
      s6 --> s7: they sign in [the account is disabled]
      s6 --> s8: they sign in [the account is not disabled]
      s7 --> s6: they try again [it was re-enabled]
    }
  }
```

Ending a session takes nothing else away: the person can sign in again at once. Disabling the account ends its sessions and
blocks the next sign-in. "Rotate password" in the console ends every session too. An app never says why a session ended.

Left out: deleting the account, taking away a grant (the app then says "Your Ward session ended" and, on the next try,
"Ward didn't let you in"), and the console's own sign-in.

## A tab that comes back after a long time

```mermaid
stateDiagram-v2
  s0: Your account, Loading
  s1: Your account
  s2: Still Loading, while the page renews the session
  s3: Ward isn't answering. Your session is probably fine
  s4: You're signed out, but the session goes on
  s5: You're signed out here, in your other tabs and in the apps
  s6: You're signed out
  [*] --> s0
  s0 --> s1: you were away less than 15 minutes
  s0 --> s2: you were away longer
  s0 --> s3: Ward doesn't answer
  s1 --> s0: you go away and come back
  s2 --> s1: Ward gives the page a new token
  s2 --> s3: Ward doesn't answer
  s2 --> s4: another tab used this token less than 10 seconds ago
  s2 --> s5: this token was used more than 10 seconds ago
  s2 --> s6: the session was ended, or it is 30 days old
  s3 --> s0: you press Try again
  s4 --> s0: you load the page again
  classDef breaks fill:#ffecee,stroke:#e72e3b,stroke-width:2.5px,color:#cd2834
  class s4 breaks
```

The red state is a mistake in the page: another tab renewed the session a moment earlier, and this one says it is over.
[Brief 18](../corpus/briefs/todo/18-the-tabs-of-one-browser-refresh-in-turn.md) closes it. A token that was used more than
ten seconds ago looks like a copied one, so Ward ends the session everywhere. That is on purpose.

Left out: three tabs at once, cookies that the browser deleted, and an app's own tab, which asks Ward as in the flows
above.
