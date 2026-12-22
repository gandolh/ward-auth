------------------------------- MODULE AppCheck -------------------------------
(***************************************************************************)
(* An app asks Ward whether a Ward session is still live, and keeps the    *)
(* answer for 30 seconds. The answer travels for up to five seconds.       *)
(***************************************************************************)
EXTENDS Naturals

CONSTANTS
  Keep,       \* how long an answer is kept, in steps of 2.5 seconds: 12
  Timeout,    \* how long a call may take: 2
  Last,       \* the last step of the model
  KeptFrom    \* "the question": Keep counts from when the app asked (the code today). "the answer": from its arrival

VARIABLES
  now, ended,   \* the second the session ended, Last + 1 while it is live
  call,         \* [at |-> "none", "asked" or "answered", asked, active]
  cached,       \* [active, until]
  served        \* the last second a request was let through

vars == <<now, ended, call, cached, served>>

Live == ended > Last

Init ==
  /\ now = 0
  /\ ended = Last + 1
  /\ call = [at |-> "none", asked |-> 0, active |-> FALSE]
  /\ cached = [active |-> FALSE, until |-> 0]
  /\ served = 0

TimePasses ==
  /\ now < Last
  /\ call.at = "none" \/ now < call.asked + Timeout
  /\ now' = now + 1
  /\ UNCHANGED <<ended, call, cached, served>>

TheSessionEnds == Live /\ ended' = now /\ UNCHANGED <<now, call, cached, served>>

(* shared-library/src/ward/client.ts, checkSession: the kept answer, or a call. *)
CheckSession ==
  IF cached.until > now
  THEN /\ cached.active
       /\ served' = now
       /\ UNCHANGED <<now, ended, call, cached>>
  ELSE /\ call.at = "none"
       /\ call' = [at |-> "asked", asked |-> now, active |-> FALSE]
       /\ UNCHANGED <<now, ended, cached, served>>

(* api/src/features/session/status.ts, sessionStatusFor: one read. *)
SessionStatusFor ==
  /\ call.at = "asked"
  /\ call' = [call EXCEPT !.at = "answered", !.active = Live]
  /\ UNCHANGED <<now, ended, cached, served>>

(* askSessionStatus(...).then: the answer is kept, and the request that waited for it goes on. *)
TheAnswerArrives ==
  /\ call.at = "answered"
  /\ cached' = [active |-> call.active, until |-> (IF KeptFrom = "the answer" THEN now ELSE call.asked) + Keep]
  /\ served' = IF call.active THEN now ELSE served
  /\ call' = [call EXCEPT !.at = "none"]
  /\ UNCHANGED <<now, ended>>

Next == TimePasses \/ TheSessionEnds \/ CheckSession \/ SessionStatusFor \/ TheAnswerArrives
Spec == Init /\ [][Next]_vars

-----------------------------------------------------------------------------

AnAppSeesTheEndInTime == ~Live => served <= ended + Keep

=============================================================================
