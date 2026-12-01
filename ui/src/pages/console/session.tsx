import { createContext, useCallback, useContext, useMemo, useRef, useState } from "react";
import type { ReactNode } from "react";

import type { ConsoleSessionView } from "../../console-api.js";
import { isUnauthorized, messageFor, useLoadable, type Loadable } from "./ui.js";

interface ConsoleContextValue {
  basePath: string;
  onUnauthorized: () => void;
  touch: () => void;
  announce: (message: string) => void;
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
  const { onUnauthorized, touch } = useConsole();

  const wrapped = useCallback(async (): Promise<T> => {
    const data = await load();
    touch();
    return data;
  }, [load, touch]);

  return useLoadable(key, wrapped, onUnauthorized);
}

export function useWriter(): {
  busy: boolean;
  error: string | undefined;
  clearError: () => void;
  run: <T>(action: () => Promise<T>, describe: (result: T) => string) => Promise<boolean>;
} {
  const { onUnauthorized, touch, announce } = useConsole();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | undefined>(undefined);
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
        return false;
      } finally {
        inFlight.current = false;
        setBusy(false);
      }
    },
    [announce, onUnauthorized, touch],
  );

  return {
    busy,
    error,
    clearError: useCallback(() => {
      setError(undefined);
    }, []),
    run,
  };
}

export function useConsoleContextValue(parts: ConsoleContextValue): ConsoleContextValue {
  const { basePath, onUnauthorized, touch, announce } = parts;
  return useMemo(() => ({ basePath, onUnauthorized, touch, announce }), [basePath, onUnauthorized, touch, announce]);
}

export type { ConsoleSessionView };
