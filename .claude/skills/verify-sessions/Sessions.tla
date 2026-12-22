------------------------------ MODULE Sessions ------------------------------
(***************************************************************************)
(* A Ward session is a row of refresh tokens: each is used once and        *)
(* replaced by the next. The browser keeps the newest in a cookie, and all *)
(* its tabs share that cookie. Tabs refresh, someone signs out, an admin   *)
(* ends sessions, all at the same time.                                    *)
(*                                                                         *)
(* The model starts when both sessions are open and their fifteen-minute   *)
(* access cookies have run out.                                            *)
(***************************************************************************)
EXTENDS Naturals, Sequences, FiniteSets

CONSTANTS
  HereTabs,    \* the tabs of one browser
  ThereTabs,   \* the tabs of a second device, signed in to the same account
  MaxTokens,   \* how many tokens one session gets
  Rotation,    \* rotateRefreshToken:
               \*   "one transaction"   nothing gets in between (the code today)
               \*   "reads, then spends" it looks whether the token is unspent, and spends it in a second step
               \*   "spends, then issues" it waits for something between spending the token and storing the next
  Grace,       \* raceSuccessor, for a spent token that is shown again:
               \*   "ten seconds"  forgiven while the next token is that young (the code today)
               \*   "always"       forgiven however old the next token is
  SignOutEnds, \* endSession: "the session" (the code today) or only "the token" it was shown
  Losing,      \* readSession in the page, after a refused refresh:
               \*   "gives up"     asks /session, and says "You're signed out" whatever it answers (the code today)
               \*   "looks again"  believes the answer
  OneByOne,    \* TRUE: the tabs of a browser take turns in readSession (the code today). FALSE: they don't
  WaitsTooLong \* readInTurn, after five seconds of waiting for the turn:
               \*   "only asks"   asks /session and never refreshes (the code today)
               \*   "refreshes"   reads and refreshes out of turn

Browsers == {"here", "there"}
Tabs == HereTabs \cup ThereTabs
At(t) == IF t \in HereTabs THEN "here" ELSE "there"
Nobody == "nobody"
NoReply == [says |-> "nothing", token |-> 0]

VARIABLES
  tokens,    \* refresh_tokens: [Browsers -> a sequence of [spent, revoked]], each session in the order of issue
  young,     \* [Browsers -> TRUE for ten seconds after the newest token was issued]
  disabled,  \* the account's disabled_at
  cookie,    \* [Browsers -> the number of the token in ward_refresh, 0 for no cookie]
  access,    \* [Browsers -> TRUE while ward_session is there and hasn't run out]
  tab,       \* [Tabs -> where its page is]
  shown,     \* [Tabs -> the token its request carries]
  reply,     \* [Tabs -> Ward's answer on its way back]
  turn,      \* [Browsers -> the tab whose turn it is, when they take turns]
  ended,     \* [Browsers -> "no", "signed out" or "ended by someone"]
  lateShow,  \* [Browsers -> TRUE once a spent token was shown after the ten seconds]
  tooStrict  \* [Browsers -> TRUE once a tab's refresh ended the session inside the ten seconds]

vars == <<tokens, young, disabled, cookie, access, tab, shown, reply, turn, ended, lateShow, tooStrict>>

Usable(token) == ~token.spent /\ ~token.revoked
Alive(token) == ~token.revoked
Live(b) == \E n \in DOMAIN tokens[b] : Alive(tokens[b][n])
Revoked(row) == [n \in DOMAIN row |-> [row[n] EXCEPT !.revoked = TRUE]]

Init ==
  /\ tokens = [b \in Browsers |-> <<[spent |-> FALSE, revoked |-> FALSE]>>]
  /\ young = [b \in Browsers |-> FALSE]
  /\ disabled = FALSE
  /\ cookie = [b \in Browsers |-> 1]
  /\ access = [b \in Browsers |-> FALSE]
  /\ tab = [t \in Tabs |-> "loading"]
  /\ shown = [t \in Tabs |-> 0]
  /\ reply = [t \in Tabs |-> NoReply]
  /\ turn = [b \in Browsers |-> Nobody]
  /\ ended = [b \in Browsers |-> "no"]
  /\ lateShow = [b \in Browsers |-> FALSE]
  /\ tooStrict = [b \in Browsers |-> FALSE]

SessionAnswers(b) == access[b] /\ Live(b) /\ ~disabled

(* The turn is given back when the tab knows what to show. *)
Settles(t, page) ==
  /\ tab' = [tab EXCEPT ![t] = page]
  /\ turn' = IF turn[At(t)] = t THEN [turn EXCEPT ![At(t)] = Nobody] ELSE turn

(* ui/src/lib/session.ts, readInTurn() and read(): the tab gets its turn and asks GET /session. *)
ReadSessionState(t) ==
  /\ tab[t] = "loading"
  /\ OneByOne => turn[At(t)] = Nobody
  /\ IF SessionAnswers(At(t))
     THEN Settles(t, "account")
     ELSE /\ tab' = [tab EXCEPT ![t] = "inactive"]
          /\ turn' = IF OneByOne THEN [turn EXCEPT ![At(t)] = t] ELSE turn
  /\ UNCHANGED <<tokens, young, disabled, cookie, access, shown, reply, ended, lateShow, tooStrict>>

(* readInTurn(), look(): the wait for another tab's turn ran out. "only asks" shows the account or says Ward is *)
(* unreachable. "refreshes" goes on to read() without the turn.                                                  *)
GivesUpWaiting(t) ==
  /\ tab[t] = "loading"
  /\ OneByOne /\ turn[At(t)] \notin {Nobody, t}
  /\ tab' = [tab EXCEPT ![t] = IF SessionAnswers(At(t)) THEN "account"
                               ELSE IF WaitsTooLong = "only asks" THEN "unreachable" ELSE "inactive"]
  /\ UNCHANGED <<tokens, young, disabled, cookie, access, shown, reply, turn, ended, lateShow, tooStrict>>

(* read(): refresh(). The browser puts the cookie of this moment on the request. POST /refresh looks the *)
(* token up and signs the access token before rotateRefreshToken: all of that is "asking".               *)
Refresh(t) ==
  /\ tab[t] = "inactive"
  /\ Len(tokens[At(t)]) < MaxTokens
  /\ IF cookie[At(t)] = 0
     THEN Settles(t, "signed out") /\ UNCHANGED shown
     ELSE /\ tab' = [tab EXCEPT ![t] = "asking"]
          /\ shown' = [shown EXCEPT ![t] = cookie[At(t)]]
          /\ UNCHANGED turn
  /\ UNCHANGED <<tokens, young, disabled, cookie, access, reply, ended, lateShow, tooStrict>>

Answers(t, says, token) ==
  /\ reply' = [reply EXCEPT ![t] = [says |-> says, token |-> token]]
  /\ tab' = [tab EXCEPT ![t] = "answered"]

(* completeRotation: a disabled account gets nothing and loses the session; else the next token is stored. *)
CompleteRotation(t, b, n) ==
  IF disabled
  THEN /\ tokens' = [tokens EXCEPT ![b] = Revoked([@ EXCEPT ![n].spent = TRUE])]
       /\ Answers(t, "refused", 0)
       /\ UNCHANGED young
  ELSE /\ tokens' = [tokens EXCEPT ![b] =
            Append([@ EXCEPT ![n] = [spent |-> TRUE, revoked |-> TRUE]], [spent |-> FALSE, revoked |-> FALSE])]
       /\ young' = [young EXCEPT ![b] = TRUE]
       /\ Answers(t, "rotated", Len(tokens[b]) + 1)

(* raceSuccessor: the next token is the newest, still usable, and at most ten seconds old. *)
Raced(b, n) ==
  /\ n + 1 = Len(tokens[b])
  /\ Usable(tokens[b][n + 1])
  /\ Grace = "always" \/ young[b]

(* handleReuse: a lost race changes nothing. Any other spent token ends the session. *)
HandleReuse(t, b, n) ==
  /\ lateShow' = [lateShow EXCEPT ![b] = @ \/ ~young[b]]
  /\ IF Raced(b, n)
     THEN Answers(t, "raced", 0) /\ UNCHANGED <<tokens, tooStrict>>
     ELSE /\ tokens' = [tokens EXCEPT ![b] = Revoked(@)]
          /\ tooStrict' = [tooStrict EXCEPT ![b] = @ \/ (young[b] /\ Live(b))]
          /\ Answers(t, "refused", 0)

(* api/src/auth/refresh.ts, rotateRefreshToken: one transaction, so one step. *)
RotateRefreshToken(t) ==
  LET b == At(t)
      n == shown[t]
  IN /\ tab[t] = "asking"
     /\ CASE Usable(tokens[b][n]) /\ Rotation = "one transaction" ->
               CompleteRotation(t, b, n) /\ UNCHANGED <<lateShow, tooStrict>>
          [] Usable(tokens[b][n]) /\ Rotation = "reads, then spends" ->
               /\ tab' = [tab EXCEPT ![t] = "rotating"]
               /\ UNCHANGED <<tokens, young, reply, lateShow, tooStrict>>
          [] Usable(tokens[b][n]) /\ Rotation = "spends, then issues" ->
               /\ tokens' = [tokens EXCEPT ![b][n].spent = TRUE]
               /\ tab' = [tab EXCEPT ![t] = "rotating"]
               /\ UNCHANGED <<young, reply, lateShow, tooStrict>>
          [] tokens[b][n].spent -> HandleReuse(t, b, n) /\ UNCHANGED young
          [] OTHER -> Answers(t, "refused", 0) /\ UNCHANGED <<tokens, young, lateShow, tooStrict>>
     /\ UNCHANGED <<disabled, cookie, access, shown, turn, ended>>

(* The second half of the two broken rotations. The code today never gets here. *)
SecondHalfOfTheRotation(t) ==
  /\ tab[t] = "rotating"
  /\ CompleteRotation(t, At(t), shown[t])
  /\ UNCHANGED <<disabled, cookie, access, shown, turn, ended, lateShow, tooStrict>>

(* The answer reaches the browser. "rotated" sets both cookies, "raced" leaves them, "refused" clears them. *)
TheAnswerArrives(t) ==
  LET b == At(t)
  IN /\ tab[t] = "answered"
     /\ CASE reply[t].says = "rotated" ->
               /\ cookie' = [cookie EXCEPT ![b] = reply[t].token]
               /\ access' = [access EXCEPT ![b] = TRUE]
               /\ tab' = [tab EXCEPT ![t] = "refreshed"]
          [] reply[t].says = "raced" ->
               tab' = [tab EXCEPT ![t] = "refused"] /\ UNCHANGED <<cookie, access>>
          [] OTHER ->
               /\ cookie' = [cookie EXCEPT ![b] = 0]
               /\ access' = [access EXCEPT ![b] = FALSE]
               /\ tab' = [tab EXCEPT ![t] = "refused"]
     /\ reply' = [reply EXCEPT ![t] = NoReply]
     /\ shown' = [shown EXCEPT ![t] = 0]
     /\ UNCHANGED <<tokens, young, disabled, turn, ended, lateShow, tooStrict>>

(* read(): the second GET /session. *)
ReadSessionStateAgain(t) ==
  /\ tab[t] \in {"refreshed", "refused"}
  /\ Settles(t, IF SessionAnswers(At(t)) /\ (tab[t] = "refreshed" \/ Losing = "looks again")
                THEN "account" ELSE "signed out")
  /\ UNCHANGED <<tokens, young, disabled, cookie, access, shown, reply, ended, lateShow, tooStrict>>

(* A tab that shows the account reads the session again: the person comes back and it loads, or a button on it is *)
(* refused and withSession calls readSession. A tab that says Ward is unreachable can be loaded again too.          *)
Reload(t) ==
  /\ tab[t] \in {"account", "unreachable"}
  /\ tab' = [tab EXCEPT ![t] = "loading"]
  /\ UNCHANGED <<tokens, young, disabled, cookie, access, shown, reply, turn, ended, lateShow, tooStrict>>

(* Account.tsx, "Sign out": POST /refresh/logout with the cookie of this moment. *)
SignOut(t) ==
  /\ tab[t] = "account"
  /\ cookie[At(t)] # 0
  /\ tab' = [tab EXCEPT ![t] = "signing out"]
  /\ shown' = [shown EXCEPT ![t] = cookie[At(t)]]
  /\ UNCHANGED <<tokens, young, disabled, cookie, access, reply, turn, ended, lateShow, tooStrict>>

Ends(b, why) == ended' = [ended EXCEPT ![b] = IF @ = "no" THEN why ELSE @]

(* api/src/auth/refresh.ts, endSession: one transaction. The answer clears the cookies. *)
EndSession(t) ==
  LET b == At(t)
  IN /\ tab[t] = "signing out"
     /\ tokens' = [tokens EXCEPT ![b] =
          IF SignOutEnds = "the session" THEN Revoked(@) ELSE [@ EXCEPT ![shown[t]].revoked = TRUE]]
     /\ Ends(b, "signed out")
     /\ cookie' = [cookie EXCEPT ![b] = 0]
     /\ access' = [access EXCEPT ![b] = FALSE]
     /\ shown' = [shown EXCEPT ![t] = 0]
     /\ tab' = [tab EXCEPT ![t] = "left"]
     /\ UNCHANGED <<young, disabled, reply, turn, lateShow, tooStrict>>

Untouched == UNCHANGED <<young, cookie, access, tab, shown, reply, turn, lateShow, tooStrict>>

(* api/src/db/refresh-tokens.ts, revokeFamily: one session, from the console or from an app's sign-out. *)
RevokeFamily(b) ==
  /\ Live(b)
  /\ tokens' = [tokens EXCEPT ![b] = Revoked(@)]
  /\ Ends(b, "ended by someone")
  /\ UNCHANGED disabled
  /\ Untouched

(* revokeAllForSubject: every session of the account. *)
RevokeAllForSubject ==
  /\ \E b \in Browsers : Live(b)
  /\ tokens' = [b \in Browsers |-> Revoked(tokens[b])]
  /\ ended' = [b \in Browsers |-> IF ended[b] = "no" THEN "ended by someone" ELSE ended[b]]
  /\ UNCHANGED disabled
  /\ Untouched

(* revokeAllForSubjectExceptFamily: "Sign out my other devices", pressed here, is RevokeFamily("there"). *)

(* api/src/features/admin/accounts.ts, disable: setDisabled and revokeAllForSubject in one transaction. *)
Disable ==
  /\ ~disabled
  /\ disabled' = TRUE
  /\ tokens' = [b \in Browsers |-> Revoked(tokens[b])]
  /\ ended' = [b \in Browsers |-> IF ended[b] = "no" THEN "ended by someone" ELSE ended[b]]
  /\ Untouched

(* enable: the account comes back, its sessions don't. *)
Enable ==
  /\ disabled
  /\ disabled' = FALSE
  /\ UNCHANGED <<tokens, ended>>
  /\ Untouched

TenSecondsPass ==
  /\ \E b \in Browsers : young[b]
  /\ young' = [b \in Browsers |-> FALSE]
  /\ UNCHANGED <<tokens, disabled, cookie, access, tab, shown, reply, turn, ended, lateShow, tooStrict>>

(* The access cookies run out. No request takes that long, so no tab is in the middle of one. *)
FifteenMinutesPass ==
  /\ \E b \in Browsers : access[b]
  /\ \A t \in Tabs : tab[t] \in {"loading", "account", "unreachable", "signed out", "left"}
  /\ access' = [b \in Browsers |-> FALSE]
  /\ young' = [b \in Browsers |-> FALSE]
  /\ UNCHANGED <<tokens, disabled, cookie, tab, shown, reply, turn, ended, lateShow, tooStrict>>

Next ==
  \/ \E t \in Tabs : ReadSessionState(t)
  \/ \E t \in Tabs : GivesUpWaiting(t)
  \/ \E t \in Tabs : Refresh(t)
  \/ \E t \in Tabs : RotateRefreshToken(t)
  \/ \E t \in Tabs : SecondHalfOfTheRotation(t)
  \/ \E t \in Tabs : TheAnswerArrives(t)
  \/ \E t \in Tabs : ReadSessionStateAgain(t)
  \/ \E t \in Tabs : Reload(t)
  \/ \E t \in Tabs : SignOut(t)
  \/ \E t \in Tabs : EndSession(t)
  \/ \E b \in Browsers : RevokeFamily(b)
  \/ RevokeAllForSubject
  \/ Disable
  \/ Enable
  \/ TenSecondsPass
  \/ FifteenMinutesPass

Spec == Init /\ [][Next]_vars

-----------------------------------------------------------------------------

OneUsableToken ==
  \A b \in Browsers : Cardinality({n \in DOMAIN tokens[b] : Usable(tokens[b][n])}) <= 1

AnEndedSessionStaysEnded ==
  \A b \in Browsers : ended[b] = "ended by someone" => ~Live(b)

ASignOutIsNotUndone ==
  \A b \in Browsers : ended[b] = "signed out" => ~Live(b)

ALateSpentTokenEndsItsSession ==
  \A b \in Browsers : lateShow[b] => ~Live(b)

ATabThatLostStaysSignedIn ==
  \A t \in Tabs : tab[t] = "signed out" => ~Live(At(t))

NoTabEndsTheSessionInTheTenSeconds ==
  \A b \in Browsers : ~tooStrict[b]

=============================================================================
