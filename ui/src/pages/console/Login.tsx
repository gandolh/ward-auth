import { useRef, useState } from "react";

import { consoleApi, ConsoleApiError, type ConsoleSessionView } from "../../console-api.js";
import { Alert, TextField } from "./ui.js";
import { formatRemaining } from "./format.js";
import * as look from "./looks.js";

export function ConsoleLogin({
  onSignedIn,
  notice,
}: {
  onSignedIn: (session: ConsoleSessionView) => void;
  notice?: { title: string; text: string };
}): React.JSX.Element {
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string | undefined>(undefined);
  const usernameRef = useRef<HTMLInputElement>(null);

  async function submit(event: React.FormEvent): Promise<void> {
    event.preventDefault();
    if (busy) return;

    setBusy(true);
    setFailure(undefined);
    try {
      const session = await consoleApi.login({ username, password });
      setPassword("");
      onSignedIn(session);
    } catch (error) {
      setPassword("");
      if (error instanceof ConsoleApiError) {
        setFailure(
          error.status === 429 && error.retryAfterSeconds !== undefined
            ? `${error.message} Try again in ${formatRemaining(error.retryAfterSeconds)}.`
            : error.message,
        );
      } else {
        setFailure("The sign-in request failed before it reached Ward.");
      }
      usernameRef.current?.focus();
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className={look.frame} data-ward-surface="console">
      <div className={look.hazard} />
      <div className={look.gateInner}>
        <div>
          <h1 className={look.gateHeading}>Ward console</h1>
          <p className={look.lede}>
            Break-glass access to the estate&rsquo;s identity service. Sign in with the credential from Ward&rsquo;s
            environment, not with a Ward account.
          </p>

          {notice === undefined || failure !== undefined ? null : (
            <Alert tone="notice" title={notice.title}>
              {notice.text}
            </Alert>
          )}

          {failure === undefined ? null : (
            <Alert tone="error" title="Refused" takeFocus>
              {failure}
            </Alert>
          )}

          <form
            className={look.form}
            onSubmit={(event) => {
              void submit(event);
            }}
          >
            <TextField
              label="Console username"
              name="username"
              value={username}
              onChange={setUsername}
              autoComplete="username"
              required
              disabled={busy}
              opaque
              spellCheck={false}
              inputRef={usernameRef}
              hint="WARD_ADMIN_USERNAME, as set in Ward's environment."
            />
            <TextField
              label="Console password"
              name="password"
              type="password"
              value={password}
              onChange={setPassword}
              autoComplete="current-password"
              required
              disabled={busy}
            />
            <div className={look.actions}>
              <button type="submit" className={look.btn} data-tone="primary" disabled={busy}>
                {busy ? "Signing in…" : "Sign in to the console"}
              </button>
            </div>
          </form>
        </div>

        <div>
          <h2 className={look.wordmark}>What this credential is</h2>
          <dl className={look.gateTerms}>
            <dt>It is not an account</dt>
            <dd>
              Ward&rsquo;s database holds no row for it: no subject, no grants, nothing in the account list below, and
              nothing to revoke. It reaches this console and no app in the estate, because access in this estate is a
              grant and this credential holds none.
            </dd>

            <dt>It cannot be rotated from here</dt>
            <dd>
              Changing the password means editing <span className={look.id}>WARD_ADMIN_PASSWORD</span> and restarting
              Ward. That friction is deliberate for a credential of this kind, and a restart also ends every open
              console session.
            </dd>

            <dt>Every attempt is recorded</dt>
            <dd>
              Successes and failures both land in the audit log. Since the credential cannot be revoked, that log is the
              only observability it has, which is why this console renders it.
            </dd>

            <dt>Day-to-day work belongs elsewhere</dt>
            <dd>
              The apps are run by an ordinary Ward account holding explicit admin grants, created on the accounts
              screen. This credential is for when something is broken.
            </dd>
          </dl>
        </div>
      </div>
    </div>
  );
}
