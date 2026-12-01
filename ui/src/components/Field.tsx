import type { InputHTMLAttributes, Ref } from "react";

import { hint as hintLook, hintError } from "./looks.js";

const INPUT =
  "h-11 w-full rounded-ward border border-ward-border-strong bg-ward-surface-sunken px-3 text-base text-ward-text transition-[border-color] duration-120 ease-ward hover:enabled:border-ward-text-faint aria-invalid:border-ward-danger disabled:text-ward-text-faint max-sm:h-12";

export function Field({
  id,
  label,
  hint,
  error,
  inputRef,
  ...input
}: {
  id: string;
  label: string;
  hint?: string;
  error?: string;
  inputRef?: Ref<HTMLInputElement>;
} & Omit<InputHTMLAttributes<HTMLInputElement>, "id" | "className"> & {
    autoComplete: string;
  }): React.JSX.Element {
  const hintId = `${id}-hint`;
  const errorId = `${id}-error`;
  const describedBy =
    [hint === undefined ? undefined : hintId, error === undefined ? undefined : errorId]
      .filter((value): value is string => value !== undefined)
      .join(" ") || undefined;

  return (
    <div className="grid gap-2">
      <label htmlFor={id} className="text-sm font-semibold text-ward-text">
        {label}
      </label>
      <input
        {...input}
        id={id}
        ref={inputRef}
        className={INPUT}
        aria-describedby={describedBy}
        aria-invalid={error === undefined ? undefined : true}
      />
      {hint !== undefined && (
        <span className={hintLook} id={hintId}>
          {hint}
        </span>
      )}
      {error !== undefined && (
        <span className={hintError} id={errorId}>
          {error}
        </span>
      )}
    </div>
  );
}
