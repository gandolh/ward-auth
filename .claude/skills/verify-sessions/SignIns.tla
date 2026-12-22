------------------------------- MODULE SignIns -------------------------------
(***************************************************************************)
(* Sign-ins and password changes of one account, while its password is     *)
(* changed, its sessions are ended or the account is disabled. A sign-in   *)
(* and a password change read the account's row, then wait: for scrypt,    *)
(* and for the access token's signature.                                   *)
(***************************************************************************)
EXTENDS Naturals, Sequences, FiniteSets

CONSTANTS
  SignIns,      \* requests to POST /login
  Changes,      \* requests to POST /account/password
  MaxAdmin,     \* how often an admin does something
  SignInLooks,  \* TRUE: login stores its token in a transaction that reads the row again (the code today). FALSE: it doesn't
  ChangeLooks   \* what the password change's transaction reads again:
                \*   "the session"   the hash it proved, disabled_at, and that its own session is still live (the code today)
                \*   "the account"   only the hash it proved and disabled_at
                \*   "nothing"

VARIABLES
  password,   \* the account's password, as a version: 1 is the first
  versions,   \* how many passwords there have been
  disabled,   \* disabled_at
  disables,   \* how often it was disabled
  sessions,   \* a sequence of [live, password, disables]: what was true when its owner's row was read
  signIn,     \* [SignIns -> [at, password, disables]]: the row it read
  change,     \* [Changes -> [at, password, disables, session]]
  admin,      \* what an admin did so far, counted
  undone,     \* TRUE once a change that proved an older password replaced a newer one
  fromDead    \* TRUE once a change opened a session for one that had ended

vars == <<password, versions, disabled, disables, sessions, signIn, change, admin, undone, fromDead>>

Init ==
  /\ password = 1
  /\ versions = 1
  /\ disabled = FALSE
  /\ disables = 0
  /\ sessions = <<[live |-> TRUE, password |-> 1, disables |-> 0]>>
  /\ signIn = [r \in SignIns |-> [at |-> "start", password |-> 0, disables |-> 0]]
  /\ change = [r \in Changes |-> [at |-> "start", password |-> 0, disables |-> 0, session |-> 0]]
  /\ admin = 0
  /\ undone = FALSE
  /\ fromDead = FALSE

NoneLive == [i \in DOMAIN sessions |-> [sessions[i] EXCEPT !.live = FALSE]]

(* auth/routes.ts, /login: findUserByUsername. The person types the password of this moment; a wrong one opens nothing. *)
FindUserByUsername(r) ==
  /\ signIn[r].at = "start"
  /\ signIn' = [signIn EXCEPT ![r] = [at |-> IF disabled THEN "refused" ELSE "read",
                                      password |-> password, disables |-> disables]]
  /\ UNCHANGED <<password, versions, disabled, disables, sessions, change, admin, undone, fromDead>>

(* await verifyPassword and await mintAccessToken; user is the row that was read before. *)
VerifyPassword(r) ==
  /\ signIn[r].at = "read"
  /\ signIn' = [signIn EXCEPT ![r].at = "verified"]
  /\ UNCHANGED <<password, versions, disabled, disables, sessions, change, admin, undone, fromDead>>

(* The transaction: findUserBySubject, issueRefreshToken. A new session, or a 401 or 403. *)
IssueRefreshToken(r) ==
  /\ signIn[r].at = "verified"
  /\ IF SignInLooks /\ (disabled \/ password # signIn[r].password)
     THEN signIn' = [signIn EXCEPT ![r].at = "refused"] /\ UNCHANGED sessions
     ELSE /\ sessions' = Append(sessions, [live |-> TRUE, password |-> signIn[r].password,
                                           disables |-> IF SignInLooks THEN disables ELSE signIn[r].disables])
          /\ signIn' = [signIn EXCEPT ![r].at = "done"]
  /\ UNCHANGED <<password, versions, disabled, disables, change, admin, undone, fromDead>>

(* account/routes.ts, /account/password: callerFor reads the session and the row. *)
CallerFor(r) ==
  /\ change[r].at = "start"
  /\ ~disabled
  /\ \E i \in DOMAIN sessions :
       /\ sessions[i].live
       /\ change' = [change EXCEPT ![r] = [at |-> "read", password |-> password, disables |-> disables, session |-> i]]
  /\ UNCHANGED <<password, versions, disabled, disables, sessions, signIn, admin, undone, fromDead>>

(* await verifyPassword, await hashPassword, await mintAccessToken. *)
HashPassword(r) ==
  /\ change[r].at = "read"
  /\ change' = [change EXCEPT ![r].at = "hashed"]
  /\ UNCHANGED <<password, versions, disabled, disables, sessions, signIn, admin, undone, fromDead>>

(* The transaction: findUserBySubject, setPasswordHash, revokeAllForSubject, issueRefreshToken. Or a 401. *)
SetPassword(r) ==
  /\ change[r].at = "hashed"
  /\ IF \/ ChangeLooks # "nothing" /\ (disabled \/ password # change[r].password)
        \/ ChangeLooks = "the session" /\ ~sessions[change[r].session].live
     THEN change' = [change EXCEPT ![r].at = "refused"] /\ UNCHANGED <<password, versions, sessions, undone, fromDead>>
     ELSE /\ password' = versions + 1
          /\ versions' = versions + 1
          /\ sessions' = Append(NoneLive, [live |-> TRUE, password |-> versions + 1,
                                            disables |-> IF ChangeLooks = "nothing" THEN change[r].disables ELSE disables])
          /\ change' = [change EXCEPT ![r].at = "done"]
          /\ undone' = (undone \/ password # change[r].password)
          /\ fromDead' = (fromDead \/ ~sessions[change[r].session].live)
  /\ UNCHANGED <<disabled, disables, signIn, admin>>

Does == admin < MaxAdmin /\ admin' = admin + 1

(* admin/accounts.ts, password: setPasswordHash and revokeAllForSubject in one transaction. *)
AdminSetsAPassword ==
  /\ Does
  /\ password' = versions + 1
  /\ versions' = versions + 1
  /\ sessions' = NoneLive
  /\ UNCHANGED <<disabled, disables, signIn, change, undone, fromDead>>

(* admin/accounts.ts, disable. *)
AdminDisables ==
  /\ Does
  /\ ~disabled
  /\ disabled' = TRUE
  /\ disables' = disables + 1
  /\ sessions' = NoneLive
  /\ UNCHANGED <<password, versions, signIn, change, undone, fromDead>>

(* admin/accounts.ts, enable. *)
AdminEnables ==
  /\ Does
  /\ disabled
  /\ disabled' = FALSE
  /\ UNCHANGED <<password, versions, disables, sessions, signIn, change, undone, fromDead>>

(* admin/sessions.ts, revoke all; or "Sign out my other devices" pressed on another device. *)
AdminEndsAll ==
  /\ Does
  /\ sessions' = NoneLive
  /\ UNCHANGED <<password, versions, disabled, disables, signIn, change, undone, fromDead>>

Next ==
  \/ \E r \in SignIns : FindUserByUsername(r) \/ VerifyPassword(r) \/ IssueRefreshToken(r)
  \/ \E r \in Changes : CallerFor(r) \/ HashPassword(r) \/ SetPassword(r)
  \/ AdminSetsAPassword
  \/ AdminDisables
  \/ AdminEnables
  \/ AdminEndsAll

Spec == Init /\ [][Next]_vars

-----------------------------------------------------------------------------

NoSessionFromAnOldPassword == \A i \in DOMAIN sessions : sessions[i].live => sessions[i].password = password
NoSessionFromBeforeADisable == \A i \in DOMAIN sessions : sessions[i].live => sessions[i].disables = disables
ANewPasswordIsNotUndone == ~undone
AnEndedSessionOpensNoOther == ~fromDead

=============================================================================
