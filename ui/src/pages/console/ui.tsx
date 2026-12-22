import { useCallback, useEffect, useId, useRef, useState } from "react";
import type { ReactNode } from "react";
import { cn } from "../../lib/cn.js";
import * as look from "./looks.js";

export interface TextFieldProps {
  label: string;
  value: string;
  onChange: (value: string) => void;
  type?: "text" | "password";
  autoComplete?: string;
  hint?: ReactNode;
  error?: string;
  required?: boolean;
  disabled?: boolean;
  placeholder?: string;
  opaque?: boolean;
  name?: string;
  list?: string;
  inputRef?: React.Ref<HTMLInputElement>;
  spellCheck?: boolean;
}

export function TextField({
  label,
  value,
  onChange,
  type = "text",
  autoComplete,
  hint,
  error,
  required,
  disabled,
  placeholder,
  opaque,
  name,
  list,
  inputRef,
  spellCheck,
}: TextFieldProps): React.JSX.Element {
  const id = useId();
  const hintId = `${id}-hint`;
  const errorId = `${id}-error`;
  const describedBy = [hint === undefined ? undefined : hintId, error === undefined ? undefined : errorId]
    .filter((part): part is string => part !== undefined)
    .join(" ");

  return (
    <p className={look.field}>
      <label htmlFor={id} className={look.fieldLabel}>
        {label}
        {required === true ? " (required)" : ""}
      </label>
      <input
        id={id}
        className={opaque === true ? look.controlMono : look.control}
        name={name}
        type={type}
        value={value}
        onChange={(event) => {
          onChange(event.target.value);
        }}
        autoComplete={autoComplete}
        required={required}
        disabled={disabled}
        placeholder={placeholder}
        list={list}
        spellCheck={spellCheck}
        data-opaque={opaque === true ? "true" : undefined}
        aria-invalid={error === undefined ? undefined : true}
        aria-describedby={describedBy === "" ? undefined : describedBy}
        ref={inputRef}
      />
      {hint === undefined ? null : (
        <span className={look.fieldHint} id={hintId}>
          {hint}
        </span>
      )}
      {error === undefined ? null : (
        <span className={look.fieldError} id={errorId}>
          {error}
        </span>
      )}
    </p>
  );
}

export interface AlertProps {
  tone: "error" | "notice" | "done";
  title?: string;
  children: ReactNode;
  takeFocus?: boolean;
}

export function Alert({ tone, title, children, takeFocus }: AlertProps): React.JSX.Element {
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (takeFocus === true) ref.current?.focus();
  }, [takeFocus]);

  return (
    <div className={look.alert} data-tone={tone} role={tone === "done" ? "status" : "alert"} tabIndex={-1} ref={ref}>
      {title === undefined ? null : <h2>{title}</h2>}
      <p>{children}</p>
    </div>
  );
}

export function useAnnounce(): {
  announce: (message: string) => void;
  region: React.JSX.Element;
  latest: string;
} {
  const [message, setMessage] = useState("");
  const announce = useCallback((next: string) => {
    setMessage(next);
  }, []);
  return {
    announce,
    latest: message,
    region: (
      <div className={look.sr} role="status" aria-live="polite">
        {message}
      </div>
    ),
  };
}

export function Panel({
  title,
  note,
  tone,
  focusKey,
  children,
}: {
  title: string;
  note?: ReactNode;
  tone?: "danger" | "notice";
  focusKey?: string;
  children?: ReactNode;
}): React.JSX.Element {
  return (
    <section className={look.panel} data-tone={tone}>
      {focusKey === undefined ? (
        <h2>{title}</h2>
      ) : (
        <h2 tabIndex={-1} data-wc-focus={focusKey}>
          {title}
        </h2>
      )}
      {note === undefined ? null : <p className={look.panelNote}>{note}</p>}
      {children}
    </section>
  );
}

export function Empty({ title, children }: { title: string; children: ReactNode }): React.JSX.Element {
  return (
    <div className={look.empty}>
      <h3>{title}</h3>
      {children}
    </div>
  );
}

// A table wider than its box scrolls inside it, and takes focus so that a keyboard can scroll it.
export function TableScroll({
  label,
  className,
  children,
}: {
  label: string;
  className?: string;
  children: ReactNode;
}): React.JSX.Element {
  return (
    <div className={cn(look.tableScroll, className)} role="region" aria-label={label} tabIndex={0}>
      {children}
    </div>
  );
}

export function Id({ children }: { children: ReactNode }): React.JSX.Element {
  return <span className={look.id}>{children}</span>;
}

export type Loadable<T> =
  { state: "loading" } | { state: "ready"; data: T } | { state: "failed"; message: string; code: string };

export function useLoadable<T>(
  key: string,
  load: () => Promise<T>,
  onUnauthorized: () => void,
  stale = 0,
): { result: Loadable<T>; reload: () => void } {
  const [result, setResult] = useState<Loadable<T>>({ state: "loading" });
  const [nonce, setNonce] = useState(0);

  const loadRef = useRef(load);
  useEffect(() => {
    loadRef.current = load;
  });
  const unauthorizedRef = useRef(onUnauthorized);
  useEffect(() => {
    unauthorizedRef.current = onUnauthorized;
  });

  const requestId = `${key}:${String(nonce)}`;
  const [loadedFor, setLoadedFor] = useState(requestId);
  if (loadedFor !== requestId) {
    setLoadedFor(requestId);
    setResult({ state: "loading" });
  }

  useEffect(() => {
    let live = true;
    loadRef.current().then(
      (data) => {
        if (live) setResult({ state: "ready", data });
      },
      (error: unknown) => {
        if (!live) return;
        if (isUnauthorized(error)) {
          unauthorizedRef.current();
          return;
        }
        const failed: Loadable<T> = { state: "failed", message: messageFor(error), code: codeFor(error) };
        // a load that only went stale keeps what it shows when Ward stays silent
        setResult((current) => (current.state === "ready" && isUnanswered(error) ? current : failed));
      },
    );
    return () => {
      live = false;
    };
  }, [key, nonce, stale]);

  return {
    result,
    reload: useCallback(() => {
      setNonce((value) => value + 1);
    }, []),
  };
}

export function isUnauthorized(error: unknown): boolean {
  return typeof error === "object" && error !== null && (error as { status?: unknown }).status === 401;
}

function isUnanswered(error: unknown): boolean {
  return typeof error === "object" && error !== null && (error as { status?: unknown }).status === 0;
}

export function codeFor(error: unknown): string {
  if (typeof error === "object" && error !== null) {
    const code: unknown = (error as { code?: unknown }).code;
    if (typeof code === "string" && code !== "") return code;
  }
  return "unknown";
}

export function messageFor(error: unknown): string {
  if (error instanceof Error && error.message !== "") return error.message;
  return "Something failed and Ward gave no reason. Check the service log.";
}
