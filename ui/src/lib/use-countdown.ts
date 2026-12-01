import { useCallback, useSyncExternalStore } from "react";

export function useCountdown(deadline: number | undefined): number {
  const subscribe = useCallback(
    (onStoreChange: () => void): (() => void) => {
      if (deadline === undefined) return () => {};
      const timer = setInterval(() => {
        if (Date.now() >= deadline) clearInterval(timer);
        onStoreChange();
      }, 500);
      return () => {
        clearInterval(timer);
      };
    },
    [deadline],
  );

  const getSnapshot = useCallback((): number => {
    if (deadline === undefined) return 0;
    return Math.max(0, Math.ceil((deadline - Date.now()) / 1000));
  }, [deadline]);

  return useSyncExternalStore(subscribe, getSnapshot);
}

export function deadlineIn(seconds: number): number {
  return Date.now() + seconds * 1000;
}
