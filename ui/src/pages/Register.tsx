import { useCallback, useRef, useState, type FormEvent } from "react";
import { Link, useSearchParams } from "react-router-dom";

import { Field } from "../components/Field.js";
import { Notice } from "../components/Notice.js";
import { Threshold } from "../components/Threshold.js";
import { button, doorCard, footLink, form, link, prose, proseSpaced } from "../components/looks.js";
import { WardApiError, register, type RegisterResult, type WardErrorCode } from "../lib/api.js";
import { DEFAULT_NEXT, loginRouteFor } from "../lib/next.js";
import { useOpenApps } from "../lib/open-apps.js";
import { deadlineIn, useCountdown } from "../lib/use-countdown.js";
import { formatWait } from "../lib/wait.js";

type FieldName = "username" | "email" | "password";
const FIELD_ORDER: readonly FieldName[] = ["username", "email", "password"];

function messageFor(code: WardErrorCode): string {
  switch (code) {
    case "username_taken":
      return "That username is taken. Try another one.";
    case "password_too_short":
      return "Passwords need at least 8 characters.";
    case "password_too_long":
      return "That password is too long. Use 1024 characters or fewer.";
    case "invalid_request":
      return "Check the form: a username with no unusual spacing, and a real email address.";
    case "unreachable":
      return "Ward didn't answer, so the account may exist already. Try signing in with it before you make another.";
    default:
      return "Signing up didn't work. Try again in a moment.";
  }
}

export function Register(): React.JSX.Element {
  const [params] = useSearchParams();
  const slug = params.get("app")?.trim() ?? "";

  const [username, setUsername] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [failure, setFailure] = useState<WardErrorCode | undefined>();
  const [closed, setClosed] = useState(false);
  const [created, setCreated] = useState<RegisterResult | undefined>();
  const [lockedUntil, setLockedUntil] = useState<number | undefined>();

  const [missing, setMissing] = useState<Record<FieldName, boolean>>({
    username: false,
    email: false,
    password: false,
  });

  const waitLeft = useCountdown(lockedUntil);
  const lockedOut = lockedUntil !== undefined && waitLeft > 0;

  const openApps = useOpenApps();
  const openEntry = Array.isArray(openApps) ? openApps.find((app) => app.slug === slug) : undefined;
  const name = openEntry?.name ?? slug;
  const knownClosed = Array.isArray(openApps) && slug !== "" && openEntry === undefined;

  const usernameRef = useRef<HTMLInputElement>(null);
  const emailRef = useRef<HTMLInputElement>(null);
  const passwordRef = useRef<HTMLInputElement>(null);
  const refs: Record<FieldName, React.RefObject<HTMLInputElement | null>> = {
    username: usernameRef,
    email: emailRef,
    password: passwordRef,
  };

  const setUsernameRef = useCallback((node: HTMLInputElement | null) => {
    usernameRef.current = node;
  }, []);
  const setEmailRef = useCallback((node: HTMLInputElement | null) => {
    emailRef.current = node;
  }, []);
  const setPasswordRef = useCallback((node: HTMLInputElement | null) => {
    passwordRef.current = node;
  }, []);

  if (slug === "") {
    return (
      <Threshold
        heading="Which app?"
        lede="Signing up happens at an app, not at Ward. An account carries that app's starting role and nothing else. Start from the app you want to join and it will send you back here."
      >
        <p className={prose}>
          <Link className={link} to="/login">
            Already have an account? Sign in
          </Link>
        </p>
      </Threshold>
    );
  }

  if (created !== undefined) {
    return (
      <Threshold
        heading="Account created"
        lede={
          <>
            You're registered at {name} as <strong>{created.username}</strong> with the {created.role} role. Signing up
            doesn't sign you in: open {name} and sign in with Ward there.
          </>
        }
        footer={
          <>
            Signed up for {name}.{" "}
            <Link className={footLink} to={loginRouteFor(DEFAULT_NEXT)}>
              Sign in
            </Link>
          </>
        }
      >
        {created.verificationSent ? (
          <Notice tone="info">
            We've sent a confirmation link to {created.email}. Your account already works; the link only confirms the
            address, and it's good for 24 hours.
          </Notice>
        ) : (
          <Notice tone="wait">
            Your account is ready, but the confirmation email didn't go out. Nothing is blocked by that. Sign in and
            carry on.
          </Notice>
        )}
        <p className={proseSpaced}>
          <Link className={link} to={loginRouteFor(DEFAULT_NEXT)}>
            Sign in to your Ward account
          </Link>
        </p>
      </Threshold>
    );
  }

  if (closed || knownClosed) {
    return (
      <Threshold
        heading={<>{name} isn't taking signups</>}
        lede={
          <>
            Accounts for {name} are handed out by whoever runs the estate rather than created here. Ask them for one. If
            you already have an account, it works everywhere.
          </>
        }
      >
        <p className={prose}>
          <Link className={link} to={loginRouteFor(DEFAULT_NEXT)}>
            Sign in instead
          </Link>
        </p>
      </Threshold>
    );
  }

  async function onSubmit(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    if (submitting || lockedOut) return;

    const blank: Record<FieldName, boolean> = {
      username: username.trim() === "",
      email: email.trim() === "",
      password: password === "",
    };
    setMissing(blank);
    const firstBlank = FIELD_ORDER.find((field) => blank[field]);
    if (firstBlank !== undefined) {
      setFailure(undefined);
      refs[firstBlank].current?.focus();
      return;
    }

    setSubmitting(true);
    setFailure(undefined);
    try {
      setCreated(
        await register({
          app: slug,
          username: username.trim(),
          email: email.trim(),
          password,
        }),
      );
    } catch (error) {
      const code = error instanceof WardApiError ? error.code : "unexpected";
      if (code === "registration_closed") {
        setClosed(true);
      } else if (code === "too_many_attempts") {
        const seconds = error instanceof WardApiError ? (error.retryAfterSeconds ?? 60) : 60;
        setLockedUntil(deadlineIn(seconds));
        setFailure(code);
      } else {
        setFailure(code);
      }
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <Threshold
      heading={`Join ${name}`}
      lede={
        <>
          This creates one Ward account, which signs you in to every app here. It gives you access to {name} and nothing
          else until somebody grants more.
        </>
      }
      footer={
        <Link className={footLink} to={loginRouteFor(DEFAULT_NEXT)}>
          Already have an account? Sign in
        </Link>
      }
    >
      <div className={doorCard}>
        {lockedOut && (
          <Notice tone="wait">
            Too many signups from your network. Try again in <strong>{formatWait(waitLeft)}</strong>.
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
            id="ward-reg-username"
            label="Username"
            name="username"
            type="text"
            autoComplete="username"
            autoCapitalize="none"
            autoCorrect="off"
            spellCheck={false}
            required
            inputRef={setUsernameRef}
            value={username}
            error={missing.username ? "Enter a username." : undefined}
            hint="How you'll sign in. Letters, digits and single spaces."
            disabled={submitting}
            onChange={(event) => {
              setUsername(event.target.value);
            }}
          />
          <Field
            id="ward-reg-email"
            label="Email"
            name="email"
            type="email"
            autoComplete="email"
            autoCapitalize="none"
            spellCheck={false}
            required
            inputRef={setEmailRef}
            value={email}
            error={missing.email ? "Enter an email address." : undefined}
            hint="For confirming the address. It isn't how you sign in."
            disabled={submitting}
            onChange={(event) => {
              setEmail(event.target.value);
            }}
          />
          <Field
            id="ward-reg-password"
            label="Password"
            name="password"
            type="password"
            autoComplete="new-password"
            required
            minLength={8}
            inputRef={setPasswordRef}
            value={password}
            error={missing.password ? "Choose a password." : undefined}
            hint="At least 8 characters."
            disabled={submitting}
            onChange={(event) => {
              setPassword(event.target.value);
            }}
          />
          <button className={button("block")} type="submit" disabled={submitting || lockedOut}>
            {submitting ? "Creating account…" : `Join ${name}`}
          </button>
        </form>
      </div>
    </Threshold>
  );
}
