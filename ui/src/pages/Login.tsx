import { useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { Link, useSearchParams } from "react-router-dom";

import { Field } from "../components/Field.js";
import { Notice } from "../components/Notice.js";
import { Threshold } from "../components/Threshold.js";
import { button, doorCard, footLink, form, note } from "../components/looks.js";
import { WardApiError, type WardErrorCode } from "../lib/api.js";
import { resolveNext } from "../lib/next.js";
import {
  interactionAbortUrl,
  interactionContinueUrl,
  interactionResumeUrl,
  oidcInteraction,
  useInteractionClient,
} from "../lib/oidc.js";
import { signIn } from "../lib/session.js";
import { deadlineIn, useCountdown } from "../lib/use-countdown.js";
import { formatWait } from "../lib/wait.js";

function messageFor(code: WardErrorCode): string {
  switch (code) {
    case "invalid_credentials":
      return "That username and password don't match. Check both and try again.";
    case "account_disabled":
      return "This account is turned off. Ask whoever runs the estate to turn it back on.";
    case "unreachable":
      return "Ward isn't answering. Check your connection and try again.";
    case "invalid_request":
      return "Ward refused the sign-in request. Reload the page and try again.";
    default:
      return "Sign-in didn't work. Try again in a moment.";
  }
}

export function Login(): React.JSX.Element {
  const [params] = useSearchParams();

  const destination = useMemo(() => resolveNext(params.get("next")), [params]);

  const interaction = useMemo(() => oidcInteraction(params.get("oidc")), [params]);
  const lookup = useInteractionClient(interaction);
  const over = lookup === "over";
  const interactionClient = lookup === "over" ? null : lookup;

  const [another, setAnother] = useState(false);
  const [continuing, setContinuing] = useState(false);
  const choosing = interaction !== undefined && params.get("choose") === "1" && !another;
  const offered = choosing ? (interactionClient?.account ?? null) : null;
  const waiting = interaction !== undefined && lookup === undefined;
  const showForm = !waiting && !over && offered === null;

  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [failure, setFailure] = useState<WardErrorCode | undefined>();
  const [missing, setMissing] = useState<{ username: boolean; password: boolean }>({
    username: false,
    password: false,
  });
  const [lockedUntil, setLockedUntil] = useState<number | undefined>();

  const waitLeft = useCountdown(lockedUntil);
  const lockedOut = lockedUntil !== undefined && waitLeft > 0;
  const usernameRef = useRef<HTMLInputElement>(null);
  const passwordRef = useRef<HTMLInputElement>(null);
  const continueRef = useRef<HTMLButtonElement>(null);

  // The Back button can bring this page out of the browser's cache as it was left, its button still disabled.
  useEffect(() => {
    function onPageShow(event: PageTransitionEvent): void {
      if (!event.persisted) return;
      setPassword("");
      window.location.reload();
    }
    window.addEventListener("pageshow", onPageShow);
    return () => {
      window.removeEventListener("pageshow", onPageShow);
    };
  }, []);

  useEffect(() => {
    if (showForm) usernameRef.current?.focus();
  }, [showForm]);

  useEffect(() => {
    if (offered !== null) continueRef.current?.focus();
  }, [offered]);

  const heading = interaction !== undefined && interactionClient ? `Continue to ${interactionClient.name}` : "Sign in";

  async function onSubmit(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    if (submitting || lockedOut) return;

    const blank = { username: username.trim() === "", password: password === "" };
    setMissing(blank);
    if (blank.username || blank.password) {
      setFailure(undefined);
      (blank.username ? usernameRef : passwordRef).current?.focus();
      return;
    }

    setSubmitting(true);
    setFailure(undefined);
    try {
      await signIn(username.trim(), password);

      window.location.assign(interaction === undefined ? destination.path : interactionResumeUrl(interaction));
    } catch (error) {
      const code = error instanceof WardApiError ? error.code : "unexpected";
      if (code === "too_many_attempts") {
        const seconds = error instanceof WardApiError ? (error.retryAfterSeconds ?? 60) : 60;
        setLockedUntil(deadlineIn(seconds));
      }
      setFailure(code);
      setSubmitting(false);
    }
  }

  const accountFooter = (
    <>
      One sign-in for every app here.{" "}
      <Link className={footLink} to="/account">
        Your account
      </Link>
    </>
  );

  if (over) {
    return (
      <Threshold
        heading="This sign-in is over"
        lede="Go back to the app and choose “Sign in with Ward” again."
        footer={accountFooter}
      />
    );
  }

  if (waiting) {
    return (
      <Threshold
        heading={heading}
        lede="One moment."
        footer={
          <a className={footLink} href={interactionAbortUrl(interaction)}>
            Back to the app
          </a>
        }
      />
    );
  }

  return (
    <Threshold
      heading={heading}
      lede={
        offered !== null
          ? "Choose the Ward account to use. You'll go straight back to the app."
          : interaction !== undefined
            ? "Sign in with your Ward account. You'll go straight back to the app."
            : "Ward keeps the estate’s accounts. Sign in to see yours."
      }
      footer={
        interaction !== undefined ? (
          <a className={footLink} href={interactionAbortUrl(interaction)}>
            Back to {interactionClient?.name ?? "the app"}
          </a>
        ) : (
          accountFooter
        )
      }
    >
      {offered !== null && interaction !== undefined && (
        <div className={doorCard}>
          <p className={note}>
            Signed in to Ward as <strong className="[overflow-wrap:anywhere] text-ward-text">{offered}</strong>.
          </p>
          <div className={form}>
            <button
              ref={continueRef}
              className={button("choose")}
              type="button"
              disabled={continuing}
              onClick={() => {
                setContinuing(true);
                window.location.assign(interactionContinueUrl(interaction));
              }}
            >
              {continuing ? "Continuing…" : `Continue as ${offered}`}
            </button>
            <button
              className={button("chooseOther")}
              type="button"
              disabled={continuing}
              onClick={() => {
                setAnother(true);
              }}
            >
              Use another account
            </button>
          </div>
        </div>
      )}

      {showForm && (
        <div className={doorCard}>
          {lockedOut && (
            <Notice tone="wait">
              Too many sign-in attempts from your network. Try again in <strong>{formatWait(waitLeft)}</strong>.
            </Notice>
          )}

          {failure !== undefined && failure !== "too_many_attempts" && (
            <Notice tone="error">{messageFor(failure)}</Notice>
          )}

          <form
            className={form}
            noValidate
            onSubmit={(event) => {
              void onSubmit(event);
            }}
          >
            <Field
              id="ward-username"
              label="Username"
              name="username"
              type="text"
              autoComplete="username"
              autoCapitalize="none"
              autoCorrect="off"
              spellCheck={false}
              required
              inputRef={usernameRef}
              value={username}
              error={missing.username ? "Enter your username." : undefined}
              disabled={submitting}
              onChange={(event) => {
                setUsername(event.target.value);
              }}
            />
            <Field
              id="ward-password"
              label="Password"
              name="password"
              type="password"
              autoComplete="current-password"
              required
              inputRef={passwordRef}
              value={password}
              error={missing.password ? "Enter your password." : undefined}
              disabled={submitting}
              onChange={(event) => {
                setPassword(event.target.value);
              }}
            />
            <button className={button("block")} type="submit" disabled={submitting || lockedOut}>
              {submitting ? "Signing in…" : "Sign in"}
            </button>
          </form>
        </div>
      )}
    </Threshold>
  );
}
