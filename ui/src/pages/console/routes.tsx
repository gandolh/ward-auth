import { useCallback, useEffect, useRef, useState } from "react";
import { Link, useLocation } from "react-router-dom";

import { consoleApi, type ConsoleSessionView } from "../../console-api.js";
import { AccountDetailScreen } from "./AccountDetail.js";
import { AccountsScreen } from "./Accounts.js";
import { AppDetailScreen } from "./AppDetail.js";
import { AppsScreen } from "./Apps.js";
import { AuditScreen } from "./Audit.js";
import { ConsoleLogin } from "./Login.js";
import { consoleHref, parseConsoleLocation, railSectionFor, type ConsoleView } from "./nav.js";
import { sessionRemaining } from "./format.js";
import { ConsoleProvider, useConsoleContextValue } from "./session.js";
import { Alert, isUnauthorized, useAnnounce } from "./ui.js";
import "./console.css";
import * as look from "./looks.js";

const TICK_MS = 10_000;

const signedOut = (text: string) => ({ title: "Signed out", text });

const IDLE_TIMEOUT = signedOut(
  "The console session ended. It idled out, hit its four-hour ceiling, or Ward was restarted. Sign in again.",
);

const NOT_CHECKED = {
  title: "Console not checked",
  text: "Ward didn't answer, so this page can't tell whether the console is open. Reload in a moment.",
};

export function ConsoleRoutes(): React.JSX.Element {
  const location = useLocation();
  const { basePath, view } = parseConsoleLocation(location.pathname);

  const [session, setSession] = useState<ConsoleSessionView | null | undefined>(undefined);
  const [notice, setNotice] = useState<{ title: string; text: string } | undefined>(undefined);
  const [now, setNow] = useState(() => Date.now());
  const { announce, region } = useAnnounce();
  const [stale, setStale] = useState(0);
  const [signOutFailed, setSignOutFailed] = useState(false);

  useEffect(() => {
    let live = true;
    consoleApi.session().then(
      (value) => {
        if (live) setSession(value);
      },
      (error: unknown) => {
        if (!live) return;
        if (!isUnauthorized(error)) setNotice(NOT_CHECKED);
        setSession(null);
      },
    );
    return () => {
      live = false;
    };
  }, []);

  const onUnauthorized = useCallback(() => {
    setSession(null);
    setNotice(IDLE_TIMEOUT);
  }, []);

  const touch = useCallback(() => {
    setSession((current) => {
      if (current === null || current === undefined) return current;
      const at = Date.now();
      return {
        ...current,
        lastSeenAt: new Date(at).toISOString(),
        idleExpiresAt: new Date(at + current.idleTimeoutSeconds * 1000).toISOString(),
      };
    });
  }, []);

  const markStale = useCallback(() => {
    setStale((count) => count + 1);
  }, []);

  const context = useConsoleContextValue({ basePath, onUnauthorized, touch, announce, stale, markStale });

  const remaining = session === null || session === undefined ? undefined : sessionRemaining(session, now);
  const remainingSeconds = remaining?.seconds;
  const expiredLocally = remainingSeconds !== undefined && remainingSeconds <= 0;

  useEffect(() => {
    if (session === null || session === undefined || expiredLocally) return;
    const timer = setInterval(() => {
      setNow(Date.now());
    }, TICK_MS);
    return () => {
      clearInterval(timer);
    };
  }, [session, expiredLocally]);

  if (session === undefined) {
    return (
      <div className={look.frame} data-ward-surface="console">
        <div className={look.hazard} />
        <div className={look.main}>
          <p className={look.lede}>Checking for a console session…</p>
        </div>
      </div>
    );
  }

  if (session === null || expiredLocally) {
    return (
      <ConsoleLogin
        notice={expiredLocally ? IDLE_TIMEOUT : notice}
        onSignedIn={(value) => {
          setNotice(undefined);
          setSession(value);
          setNow(Date.now());
        }}
      />
    );
  }

  return (
    <div className={look.frame} data-ward-surface="console">
      <TopBar
        basePath={basePath}
        remaining={remaining}
        onTry={() => {
          setSignOutFailed(false);
        }}
        onFailed={() => {
          setSignOutFailed(true);
        }}
        onSignedOut={() => {
          setSession(null);
          setNotice(signedOut("Signed out of the console."));
        }}
      />
      <div className={look.hazard} />
      <ConsoleProvider value={context}>
        <div className={look.body}>
          <Rail basePath={basePath} view={view} />
          <main className={look.main}>
            <div className={look.mainInner}>
              {signOutFailed ? (
                <Alert tone="error" title="Sign-out not confirmed" takeFocus>
                  The console may still be open. Ward didn&rsquo;t answer. Try again in a moment.
                </Alert>
              ) : null}
              <Screen view={view} basePath={basePath} />
            </div>
          </main>
        </div>
        {region}
      </ConsoleProvider>
    </div>
  );
}

function TopBar({
  basePath,
  remaining,
  onTry,
  onFailed,
  onSignedOut,
}: {
  basePath: string;
  remaining: { text: string; low: boolean } | undefined;
  onTry: () => void;
  onFailed: () => void;
  onSignedOut: () => void;
}): React.JSX.Element {
  const [busy, setBusy] = useState(false);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  return (
    <div className={look.topbar}>
      <p className={look.wordmark}>
        <Link className={look.wordmarkLink} to={consoleHref(basePath, { kind: "accounts" })}>
          Ward console
        </Link>
      </p>
      <span className={look.standing}>Break-glass credential. Every route here changes authority</span>
      {remaining === undefined ? null : (
        <span className={look.countdown} data-low={remaining.low ? "true" : "false"}>
          Session {remaining.text}
        </span>
      )}
      <div className={look.topbarSignOut}>
        <button
          type="button"
          className={look.btn}
          disabled={busy}
          onClick={() => {
            setBusy(true);
            onTry();
            void consoleApi
              .logout()
              .then(onSignedOut, (error: unknown) => {
                if (isUnauthorized(error)) onSignedOut();
                else onFailed();
              })
              .finally(() => {
                if (mounted.current) setBusy(false);
              });
          }}
        >
          {busy ? "Signing out…" : "Sign out"}
        </button>
      </div>
    </div>
  );
}

function Rail({ basePath, view }: { basePath: string; view: ConsoleView }): React.JSX.Element {
  const current = railSectionFor(view);
  const entries: { section: "accounts" | "apps" | "audit"; label: string; view: ConsoleView }[] = [
    { section: "accounts", label: "Accounts", view: { kind: "accounts" } },
    { section: "apps", label: "Apps", view: { kind: "apps" } },
    { section: "audit", label: "Audit log", view: { kind: "audit" } },
  ];

  return (
    <nav className={look.rail} aria-label="Console sections">
      {entries.map((entry) => (
        <Link
          key={entry.section}
          className={look.railLink}
          to={consoleHref(basePath, entry.view)}
          aria-current={current === entry.section ? "page" : undefined}
        >
          {entry.label}
        </Link>
      ))}
    </nav>
  );
}

function Screen({ view, basePath }: { view: ConsoleView; basePath: string }): React.JSX.Element {
  switch (view.kind) {
    case "accounts":
      return <AccountsScreen />;
    case "account":
      return <AccountDetailScreen subject={view.subject} />;
    case "apps":
      return <AppsScreen />;
    case "app":
      return <AppDetailScreen slug={view.slug} />;
    case "audit":
      return <AuditScreen />;
    case "unknown":
      return (
        <>
          <div className={look.head}>
            <h1>No such console page</h1>
          </div>
          <p className={look.lede}>
            <code>{view.rest.join("/")}</code> is not a console screen.{" "}
            <Link to={consoleHref(basePath, { kind: "accounts" })}>Go to accounts</Link>.
          </p>
        </>
      );
  }
}
