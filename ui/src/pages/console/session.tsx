import { createContext, useCallback, useContext, useMemo, useRef, useState } from "react";
import type { ReactNode } from "react";

import type { ConsoleSessionView } from "../../console-api.js";
import { codeFor, isUnauthorized, messageFor, useLoadable, type Loadable } from "./ui.js";

interface ConsoleContextValue {
  basePath: string;
  onUnauthorized: () => void;
  touch: () => void;
  announce: (message: string) => void;
  // counts the changes that got no answer: every list on the screen is loaded again after each
  stale: number;
  markStale: () => void;
}

const ConsoleContext = createContext<ConsoleContextValue | undefined>(undefined);

export function ConsoleProvider({
  value,
  children,
}: {
  value: ConsoleContextValue;
  children: ReactNode;
}): React.JSX.Element {
  return <ConsoleContext.Provider value={value}>{children}</ConsoleContext.Provider>;
}

export function useConsole(): ConsoleContextValue {
  const value = useContext(ConsoleContext);
  if (value === undefined) {
    throw new Error("Ward console: a screen was rendered outside ConsoleProvider");
  }
  return value;
}

export function useConsoleLoad<T>(key: string, load: () => Promise<T>): { result: Loadable<T>; reload: () => void } {
  const { onUnauthorized, touch, stale } = useConsole();

  const wrapped = useCallback(async (): Promise<T> => {
    const data = await load();
    touch();
    return data;
  }, [load, touch]);

  return useLoadable(key, wrapped, onUnauthorized, stale);
}

export function useWriter(): {
  busy: boolean;
  error: string | undefined;
  errorTitle: (refused: string) => string;
  clearError: () => void;
  run: <T>(action: () => Promise<T>, describe: (result: T) => string) => Promise<boolean>;
} {
  const { onUnauthorized, touch, announce, markStale } = useConsole();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | undefined>(undefined);
  const [unanswered, setUnanswered] = useState(false);
  const inFlight = useRef(false);

  const run = useCallback(
    async <T,>(action: () => Promise<T>, describe: (result: T) => string): Promise<boolean> => {
      if (inFlight.current) return false;
      inFlight.current = true;
      setBusy(true);
      setError(undefined);
      try {
        const result = await action();
        touch();
        announce(describe(result));
        return true;
      } catch (thrown) {
        if (isUnauthorized(thrown)) {
          onUnauthorized();
          return false;
        }
        setError(messageFor(thrown));
        const silent = codeFor(thrown) === "change_unanswered";
        setUnanswered(silent);
        if (silent) markStale();
        return false;
      } finally {
        inFlight.current = false;
        setBusy(false);
      }
    },
    [announce, markStale, onUnauthorized, touch],
  );

  return {
    busy,
    error,
    errorTitle: (refused) => (unanswered ? "No answer from Ward" : refused),
    clearError: useCallback(() => {
      setError(undefined);
    }, []),
    run,
  };
}

export function useConsoleContextValue(parts: ConsoleContextValue): ConsoleContextValue {
  const { basePath, onUnauthorized, touch, announce, stale, markStale } = parts;
  return useMemo(
    () => ({ basePath, onUnauthorized, touch, announce, stale, markStale }),
    [basePath, onUnauthorized, touch, announce, stale, markStale],
  );
}

export type { ConsoleSessionView };
