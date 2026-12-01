import { useCallback, useRef } from "react";

export const FOCUS_KEY_ATTRIBUTE = "data-wc-focus";

export const HEADING_SELECTOR = ".wc-main h1";

export interface FocusCandidate {
  focus: (options?: FocusOptions) => void;
  disabled?: boolean;
  getAttribute: (name: string) => string | null;
}

export interface FocusRoot<T extends FocusCandidate = FocusCandidate> {
  querySelector: (selector: string) => T | null;
}

export function focusKeySelector(key: string): string {
  return `[${FOCUS_KEY_ATTRIBUTE}="${key}"]`;
}

function canTakeFocus(element: FocusCandidate): boolean {
  return element.disabled !== true && element.getAttribute("aria-disabled") !== "true";
}

export function focusTargetAfterWrite<T extends FocusCandidate>(root: FocusRoot<T>, key: string | undefined): T | null {
  if (key !== undefined) {
    const opener = root.querySelector(focusKeySelector(key));
    if (opener !== null && canTakeFocus(opener)) return opener;
  }
  return root.querySelector(HEADING_SELECTOR);
}

export function useFocusAfterWrite(): {
  request: (key: string) => void;
  settle: () => void;
} {
  const pending = useRef<string | undefined>(undefined);

  const request = useCallback((key: string) => {
    pending.current = key;
  }, []);

  const settle = useCallback(() => {
    const key = pending.current;
    if (key === undefined) return;
    pending.current = undefined;
    const root: FocusRoot<HTMLElement> = {
      querySelector: (selector) => document.querySelector<HTMLElement>(selector),
    };
    const target = focusTargetAfterWrite(root, key);
    target?.focus();
    if (target !== null && document.activeElement !== target) {
      document.querySelector<HTMLElement>(HEADING_SELECTOR)?.focus();
    }
  }, []);

  return { request, settle };
}
