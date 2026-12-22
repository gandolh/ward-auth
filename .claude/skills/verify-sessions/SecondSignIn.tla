---------------------------- MODULE SecondSignIn ----------------------------
(***************************************************************************)
(* One browser, two tabs, one ward_refresh cookie. A sign-in ends the      *)
(* session of the cookie it was shown, and the four requests that write    *)
(* the cookie take turns. A request has three moments: it leaves with the  *)
(* cookie of then, its transaction runs, its answer reaches the browser    *)
(* and sets, clears or leaves the cookie.                                  *)
(***************************************************************************)
EXTENDS Naturals, Sequences, FiniteSets

CONSTANTS
  FirstTab,     \* what the first tab may send: "sign in", "sign out", "refresh", "change password"
  SecondTab,    \* the same for the second
  MaxRequests,  \* how many requests are sent in all
  SignInEnds,   \* TRUE: a sign-in ends the session of the cookie it was shown. FALSE: it ends nothing
  InTurn        \* TRUE: a request leaves only when the other tab has its answer (ui/src/lib/session.ts). FALSE: they overlap

Tabs == {"tab 1", "tab 2"}
MaySend(t) == IF t = "tab 1" THEN FirstTab ELSE SecondTab
NoCookie == [session |-> 0, token |-> 0]
Leaves == [session |-> 0, token |-> 99]   \* an answer without a Set-Cookie
Idle == [at |-> "idle", sent |-> "nothing", shown |-> NoCookie, answer |-> NoCookie]

VARIABLES
  sessions,  \* a sequence of [live, newest]: every session that began in this browser
  jar,       \* ward_refresh, and ward_session beside it: which session, which of its tokens
  tab,       \* [Tabs -> [at, sent, shown, answer]]
  requests

vars == <<sessions, jar, tab, requests>>

Init ==
  /\ \/ sessions = <<>> /\ jar = NoCookie
     \/ sessions = <<[live |-> TRUE, newest |-> 1]>> /\ jar = [session |-> 1, token |-> 1]
  /\ tab = [t \in Tabs |-> Idle]
  /\ requests = 0

(* The browser puts the cookie of this moment on the request. *)
Sends(t, what) ==
  /\ tab[t].at = "idle"
  /\ requests < MaxRequests
  /\ InTurn => \A other \in Tabs : tab[other].at = "idle"
  /\ what = "sign in" \/ jar # NoCookie
  /\ tab' = [tab EXCEPT ![t] = [at |-> "asking", sent |-> what, shown |-> jar, answer |-> NoCookie]]
  /\ requests' = requests + 1
  /\ UNCHANGED <<sessions, jar>>

Ended(list, i) == IF i = 0 THEN list ELSE [list EXCEPT ![i].live = FALSE]
Opened(list) == Append(list, [live |-> TRUE, newest |-> 1])
Answers(t, cookie) == tab' = [tab EXCEPT ![t].at = "answered", ![t].answer = cookie]

(* POST /refresh/login: the transaction that opens the new session. A refused sign-in writes nothing and isn't here. *)
SignIn(t) ==
  /\ tab[t].at = "asking" /\ tab[t].sent = "sign in"
  /\ sessions' = Opened(IF SignInEnds THEN Ended(sessions, tab[t].shown.session) ELSE sessions)
  /\ Answers(t, [session |-> Len(sessions) + 1, token |-> 1])
  /\ UNCHANGED <<jar, requests>>

(* POST /refresh/logout: endSession. The answer clears the cookie, whatever it was shown. *)
SignOut(t) ==
  /\ tab[t].at = "asking" /\ tab[t].sent = "sign out"
  /\ sessions' = Ended(sessions, tab[t].shown.session)
  /\ Answers(t, NoCookie)
  /\ UNCHANGED <<jar, requests>>

(* POST /refresh: rotateRefreshToken, all inside its ten seconds. A lost race leaves the cookie, a refusal clears it. *)
Refresh(t) ==
  LET i == tab[t].shown.session
      n == tab[t].shown.token
  IN /\ tab[t].at = "asking" /\ tab[t].sent = "refresh"
     /\ CASE ~sessions[i].live ->
               Answers(t, NoCookie) /\ UNCHANGED sessions
          [] sessions[i].live /\ n = sessions[i].newest ->
               /\ sessions' = [sessions EXCEPT ![i].newest = n + 1]
               /\ Answers(t, [session |-> i, token |-> n + 1])
          [] sessions[i].live /\ n + 1 = sessions[i].newest ->
               Answers(t, Leaves) /\ UNCHANGED sessions
          [] OTHER -> sessions' = Ended(sessions, i) /\ Answers(t, NoCookie)
     /\ UNCHANGED <<jar, requests>>

(* POST /account/password: every session of the account ends, and this browser gets a new one. *)
ChangePassword(t) ==
  LET i == tab[t].shown.session
  IN /\ tab[t].at = "asking" /\ tab[t].sent = "change password"
     /\ IF sessions[i].live
        THEN /\ sessions' = Opened(Ended(sessions, i))
             /\ Answers(t, [session |-> Len(sessions) + 1, token |-> 1])
        ELSE Answers(t, Leaves) /\ UNCHANGED sessions
     /\ UNCHANGED <<jar, requests>>

TheAnswerArrives(t) ==
  /\ tab[t].at = "answered"
  /\ jar' = IF tab[t].answer = Leaves THEN jar ELSE tab[t].answer
  /\ tab' = [tab EXCEPT ![t] = Idle]
  /\ UNCHANGED <<sessions, requests>>

Next ==
  \E t \in Tabs :
    \/ \E what \in MaySend(t) : Sends(t, what)
    \/ SignIn(t) \/ SignOut(t) \/ Refresh(t) \/ ChangePassword(t)
    \/ TheAnswerArrives(t)

Spec == Init /\ [][Next]_vars

-----------------------------------------------------------------------------

(* Once every answer is here, the only live session of this browser is the one its cookie names. Any other one can't *)
(* be ended from here any more, and an app that was opened through it stays signed in.                              *)
NoOtherSessionOfThisBrowser ==
  (\A t \in Tabs : tab[t].at = "idle") => \A i \in DOMAIN sessions : sessions[i].live => i = jar.session

=============================================================================
