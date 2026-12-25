import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { Link } from "react-router-dom";

import { Field } from "../components/Field.js";
import { Notice } from "../components/Notice.js";
import { Threshold } from "../components/Threshold.js";
import { ThemeSwitch } from "../components/ThemeSwitch.js";
import { actions, button, card, cardTitle, form, hint, note } from "../components/looks.js";
import { WardApiError, getAccount, revokeOtherSessions, type AccountResult, type WardErrorCode } from "../lib/api.js";
import { DEFAULT_NEXT, loginRouteFor, loginUrlFor } from "../lib/next.js";
import { useOpenApps } from "../lib/open-apps.js";
import { CAN_CHANGE_OWN_PASSWORD, CAN_READ_OWN_EMAIL, CAN_REVOKE_OTHER_SESSIONS } from "../lib/self-service.js";
import { deadlineIn, useCountdown } from "../lib/use-countdown.js";
import { formatWait } from "../lib/wait.js";
import { changePassword, readSession, signOut, withSession, type Session } from "../lib/session.js";

const passLabel = "mb-1 block text-xs text-ward-text-faint";

const passTitle = "mb-2 text-lg font-semibold text-ward-text max-sm:mb-1";

function passwordMessage(code: WardErrorCode): string {
  switch (code) {
    case "invalid_credentials":
      return "That's not your current password.";
    case "password_too_short":
      return "The new password needs at least 8 characters.";
    case "password_too_long":
      return "That new password is too long.";
    case "unreachable":
      return "Ward didn't answer, so the password may have changed. If you're signed out, sign in with the new one.";
    default:
      return "The password wasn't changed. Try again in a moment.";
  }
}

export function Account(): React.JSX.Element {
  const [session, setSession] = useState<Session>({ status: "loading" });

  const load = useCallback(() => {
    void readSession().then(setSession);
  }, []);

  useEffect(load, [load]);

  const showSignedOut = useCallback(() => {
    setSession({ status: "signed-out" });
  }, []);

  if (session.status === "loading") {
    return <Threshold heading="Your account" lede="Loading." wide />;
  }

  if (session.status === "unreachable") {
    return (
      <Threshold
        heading="Ward isn't answering"
        lede="Your session is probably fine. Ward just didn't respond. Try again."
        wide
      >
        <div className={actions}>
          <button className={button("quiet")} type="button" onClick={load}>
            Try again
          </button>
        </div>
      </Threshold>
    );
  }

  if (session.status === "signed-out") {
    return (
      <Threshold
        heading="You're signed out"
        lede="Sessions end after a while, and this one has. Sign in to see your account."
        wide
      >
        <div className={actions}>
          <Link className={button()} to={loginRouteFor(DEFAULT_NEXT)}>
            Sign in
          </Link>
        </div>
      </Threshold>
    );
  }

  return <SignedIn session={session} onSignedOut={showSignedOut} />;
}

type OwnAccount =
  { state: "off" } | { state: "loading" } | { state: "ready"; data: AccountResult } | { state: "failed" };

function useOwnAccount(onSignedOut: () => void): OwnAccount {
  const [state, setState] = useState<OwnAccount>(CAN_READ_OWN_EMAIL ? { state: "loading" } : { state: "off" });

  useEffect(() => {
    if (!CAN_READ_OWN_EMAIL) return;
    let live = true;
    void withSession(getAccount).then(
      (data) => {
        if (live) setState({ state: "ready", data });
      },
      (error: unknown) => {
        if (!live) return;
        if (error instanceof WardApiError && error.code === "unauthorized") {
          onSignedOut();
          return;
        }
        setState({ state: "failed" });
      },
    );
    return () => {
      live = false;
    };
  }, [onSignedOut]);

  return state;
}

function SignedIn({
  session,
  onSignedOut,
}: {
  session: Extract<Session, { status: "signed-in" }>;
  onSignedOut: () => void;
}): React.JSX.Element {
  const grants = Object.entries(session.grants);
  const account = useOwnAccount(onSignedOut);

  const openApps = useOpenApps();
  const appName = (slug: string): string =>
    (Array.isArray(openApps) ? openApps.find((app) => app.slug === slug)?.name : undefined) ?? slug;

  const unverified = account.state === "ready" && account.data.email !== null && !account.data.emailVerified;

  return (
    <Threshold
      wide
      heading="Your account"
      lede="One account for every app here. What you can reach in each of them is set per app, below."
      footer={<>Signed in as {session.username}. Ward keeps the estate’s accounts.</>}
    >
      {unverified && (
        <div className="max-w-[40rem]">
          <Notice tone="info">
            Your email address isn't confirmed. Nothing is blocked by that. Confirming an address doesn't unlock
            anything in Ward. If you got a confirmation link, it works for 24 hours, and Ward can't send a new one.
          </Notice>
        </div>
      )}

      <div className="grid items-start gap-6 max-sm:gap-4 min-[56.25rem]:grid-cols-[var(--container-ward-pass)_minmax(0,40rem)]">
        <section
          aria-labelledby="ward-who"
          className="rounded-ward-card border border-ward-border bg-ward-surface p-6 shadow-ward max-sm:p-4 min-[56.25rem]:sticky min-[56.25rem]:top-6"
        >
          <h2 id="ward-who" className={passTitle}>
            Who you are
          </h2>
          <dl>
            <dt className={passLabel}>Username</dt>
            <dd className="mb-4 text-xl font-bold tracking-[-0.01em] wrap-anywhere max-sm:mb-3">{session.username}</dd>
            <dt className={passLabel}>Account id</dt>
            <dd className="mb-4 font-ward-mono text-ward-mono wrap-anywhere max-sm:mb-3 max-sm:text-xs max-sm:tracking-[-0.02em]">
              {session.subject}
            </dd>
            {account.state === "ready" && (
              <>
                <dt className={passLabel}>Email</dt>
                <dd className="text-sm max-sm:text-base">
                  {account.data.email === null
                    ? "None on record. This account was created from the console."
                    : `${account.data.email} ${account.data.emailVerified ? "(confirmed)" : "(unconfirmed)"}`}
                </dd>
              </>
            )}
          </dl>
          <hr className="mt-5 mb-4 border-ward-border max-sm:my-3" />
          <SignOut username={session.username} />
        </section>

        <div className="flex min-w-0 flex-col gap-4">
          <section aria-labelledby="ward-reach" className={card}>
            <h2 id="ward-reach" className={cardTitle}>
              What you can reach
            </h2>
            {grants.length === 0 ? (
              <p className={note}>
                No app access yet. Access is granted per app by whoever runs the estate. Ask them, and it will appear
                here.
              </p>
            ) : (
              <>
                <p className={note}>Read-only. Changing any of this is done by whoever runs the estate.</p>
                <ul className="mt-4 border-t border-ward-border max-sm:mt-3">
                  {grants.map(([slug, roles]) => (
                    <li
                      key={slug}
                      className="flex min-h-12 items-center justify-between gap-3 border-b border-ward-border last:border-b-0"
                    >
                      <span className="min-w-0 text-sm font-semibold wrap-anywhere">{appName(slug)}</span>
                      <span className="text-right text-sm text-ward-text-muted">
                        {roles.length === 0 ? "no roles" : roles.join(", ")}
                      </span>
                    </li>
                  ))}
                </ul>
              </>
            )}
          </section>

          <ChangePassword onSignedOut={onSignedOut} />
          <OtherDevices onSignedOut={onSignedOut} />

          <section aria-labelledby="ward-theme" className={card}>
            <h2 id="ward-theme" className={cardTitle}>
              Theme
            </h2>
            <p className={note}>Light, dark, or whatever your device uses. Kept on this device only.</p>
            <ThemeSwitch />
          </section>
        </div>
      </div>
    </Threshold>
  );
}

function ChangePassword({ onSignedOut }: { onSignedOut: () => void }): React.JSX.Element {
  const [current, setCurrent] = useState("");
  const [next, setNext] = useState("");
  const [confirm, setConfirm] = useState("");
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<WardErrorCode | undefined>();
  const [mismatch, setMismatch] = useState(false);
  const [done, setDone] = useState(false);
  const [missing, setMissing] = useState({ current: false, next: false, confirm: false });
  const currentRef = useRef<HTMLInputElement>(null);
  const nextRef = useRef<HTMLInputElement>(null);
  const confirmRef = useRef<HTMLInputElement>(null);
  const [lockedUntil, setLockedUntil] = useState<number | undefined>();

  const waitLeft = useCountdown(lockedUntil);
  const lockedOut = lockedUntil !== undefined && waitLeft > 0;

  async function onSubmit(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    if (busy || lockedOut) return;
    setDone(false);

    const blank = { current: current === "", next: next === "", confirm: confirm === "" };
    setMissing(blank);
    if (blank.current || blank.next || blank.confirm) {
      setMismatch(false);
      setFailure(undefined);
      (blank.current ? currentRef : blank.next ? nextRef : confirmRef).current?.focus();
      return;
    }

    if (next !== confirm) {
      setMismatch(true);
      setFailure(undefined);
      return;
    }
    setMismatch(false);
    setBusy(true);
    setFailure(undefined);
    try {
      await changePassword(current, next);
      setDone(true);
      setCurrent("");
      setNext("");
      setConfirm("");
    } catch (error) {
      const code = error instanceof WardApiError ? error.code : "unexpected";
      if (code === "unauthorized") {
        onSignedOut();
        return;
      }
      if (code === "too_many_attempts") {
        const seconds = error instanceof WardApiError ? (error.retryAfterSeconds ?? 60) : 60;
        setLockedUntil(deadlineIn(seconds));
      }
      setFailure(code);
    } finally {
      setBusy(false);
    }
  }

  return (
    <section aria-labelledby="ward-password-title" className={card}>
      <h2 id="ward-password-title" className={cardTitle}>
        Password
      </h2>
      {!CAN_CHANGE_OWN_PASSWORD ? (
        <div className="rounded-ward border border-dashed border-ward-border-strong bg-ward-surface-sunken p-4 text-sm text-ward-text-muted">
          <p>
            You can't change your own password here yet — Ward has no endpoint for it. Ask whoever runs the estate to
            set a new one from the console.
          </p>
        </div>
      ) : (
        <>
          {done && (
            <Notice tone="info" live="assertive">
              Password changed. This browser is still signed in. Ward gave it a fresh session just now. The one it had a
              moment ago, and every other device signed in as you, has been ended.
            </Notice>
          )}
          {lockedOut && (
            <Notice tone="wait">
              Too many attempts at changing your password. This is a separate limit from signing in. It doesn't affect
              that. Try again in <strong>{formatWait(waitLeft)}</strong>.
            </Notice>
          )}
          {failure !== undefined && failure !== "too_many_attempts" && (
            <Notice tone="error">{passwordMessage(failure)}</Notice>
          )}
          <form
            className={form}
            noValidate
            onSubmit={(event) => {
              void onSubmit(event);
            }}
          >
            <Field
              id="ward-current-password"
              label="Current password"
              name="current-password"
              type="password"
              autoComplete="current-password"
              required
              value={current}
              inputRef={currentRef}
              error={missing.current ? "Enter your current password." : undefined}
              disabled={busy || lockedOut}
              onChange={(event) => {
                setCurrent(event.target.value);
              }}
            />
            <div className="grid grid-cols-2 items-start gap-4 max-sm:grid-cols-1">
              <Field
                id="ward-new-password"
                label="New password"
                name="new-password"
                type="password"
                autoComplete="new-password"
                required
                minLength={8}
                hint="At least 8 characters."
                value={next}
                inputRef={nextRef}
                error={missing.next ? "Enter a new password." : undefined}
                disabled={busy || lockedOut}
                onChange={(event) => {
                  setNext(event.target.value);
                }}
              />
              <Field
                id="ward-confirm-password"
                label="New password again"
                name="confirm-password"
                type="password"
                autoComplete="new-password"
                required
                value={confirm}
                inputRef={confirmRef}
                error={
                  missing.confirm
                    ? "Type the new password again."
                    : mismatch
                      ? "The two new passwords don't match."
                      : undefined
                }
                disabled={busy || lockedOut}
                onChange={(event) => {
                  setConfirm(event.target.value);
                }}
              />
            </div>
            <div className="flex flex-col items-start gap-3">
              <button className={button()} type="submit" disabled={busy || lockedOut}>
                {busy ? "Changing…" : "Change password"}
              </button>
              <span className={hint}>
                Signs out every other device that was signed in as you. This one stays signed in. It gets a fresh
                session automatically.
              </span>
            </div>
          </form>
        </>
      )}
    </section>
  );
}

function OtherDevices({ onSignedOut }: { onSignedOut: () => void }): React.JSX.Element {
  const [busy, setBusy] = useState(false);
  const [revoked, setRevoked] = useState<number | undefined>();
  const [failure, setFailure] = useState<WardErrorCode | undefined>();

  async function onClick(): Promise<void> {
    if (busy) return;
    setBusy(true);
    setFailure(undefined);
    setRevoked(undefined);
    try {
      setRevoked((await withSession(revokeOtherSessions)).revoked);
    } catch (error) {
      const code = error instanceof WardApiError ? error.code : "unexpected";
      if (code === "unauthorized") {
        onSignedOut();
        return;
      }
      setFailure(code);
    } finally {
      setBusy(false);
    }
  }

  return (
    <section aria-labelledby="ward-devices" className={card}>
      <h2 id="ward-devices" className={cardTitle}>
        Other devices
      </h2>
      {!CAN_REVOKE_OTHER_SESSIONS ? (
        <div className="rounded-ward border border-dashed border-ward-border-strong bg-ward-surface-sunken p-4 text-sm text-ward-text-muted">
          <p>
            Signing out your other devices isn't possible yet — Ward has no endpoint for it. If you think somebody else
            is signed in as you, ask whoever runs the estate to revoke your sessions from the console, and change your
            password while you're there.
          </p>
        </div>
      ) : (
        <>
          <p className={note}>
            Ends every other signed-in session and leaves this one alone. Worth doing if you think somebody else has
            your session.
          </p>
          <div className="mt-4">
            {revoked !== undefined && (
              <Notice tone="info" live="assertive">
                {revoked === 0
                  ? "No other sessions were signed in."
                  : `${String(revoked)} other ${revoked === 1 ? "session" : "sessions"} signed out.`}
              </Notice>
            )}
            {failure !== undefined && (
              <Notice tone="error">
                That didn&apos;t work. Try again, and if it keeps failing ask whoever runs the estate to revoke your
                sessions.
              </Notice>
            )}
            <div className={actions}>
              <button
                className={button("danger")}
                type="button"
                disabled={busy}
                onClick={() => {
                  void onClick();
                }}
              >
                {busy ? "Signing out…" : "Sign out my other devices"}
              </button>
            </div>
          </div>
        </>
      )}
    </section>
  );
}

function SignOut({ username }: { username: string }): React.JSX.Element {
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<"not sent" | "no answer">();

  async function onClick(): Promise<void> {
    setBusy(true);
    setFailure(undefined);
    try {
      await signOut();
    } catch (error) {
      if (!(error instanceof WardApiError && error.status === 401)) {
        // every request that leaves fails with a WardApiError; the wait for a turn has an error of its own
        setFailure(error instanceof WardApiError ? "no answer" : "not sent");
        setBusy(false);
        return;
      }
    }
    window.location.replace(loginUrlFor(DEFAULT_NEXT));
  }

  return (
    <>
      <h2 className={passTitle}>Sign out</h2>
      {failure === "not sent" && <Notice tone="error">You&apos;re still signed in here. Try again in a moment.</Notice>}
      {failure === "no answer" && (
        <Notice tone="error">You may still be signed in here. Ward didn&apos;t answer. Try again in a moment.</Notice>
      )}
      <div className="max-sm:flex max-sm:items-center max-sm:gap-3">
        <p className={note}>Ends this session only, on this device. Signed in as {username}.</p>
        <button
          className={button("pass")}
          type="button"
          disabled={busy}
          onClick={() => {
            void onClick();
          }}
        >
          {busy ? "Signing out…" : "Sign out"}
        </button>
      </div>
    </>
  );
}
