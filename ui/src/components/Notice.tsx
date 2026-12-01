import { useEffect, useRef, type ReactNode } from "react";

export type NoticeTone = "error" | "wait" | "info";

const TONES: Record<NoticeTone, string> = {
  error: "mb-4 rounded-ward border border-ward-danger/35 bg-ward-danger-surface px-4 py-3 text-sm text-ward-danger",
  wait: "mb-4 rounded-ward border border-ward-notice/35 bg-ward-notice-surface px-4 py-3 text-sm text-ward-notice",
  info: "mb-4 rounded-ward border border-ward-border bg-ward-surface-sunken px-4 py-3 text-sm text-ward-text-muted",
};

export function Notice({
  tone,
  children,
  live,
}: {
  tone: NoticeTone;
  children: ReactNode;
  live?: "polite" | "assertive";
}): React.JSX.Element {
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (tone === "error") ref.current?.focus();
  }, [tone]);

  return (
    <div
      ref={ref}
      className={TONES[tone]}
      role={tone === "error" ? "alert" : "status"}
      aria-live={live ?? (tone === "error" ? "assertive" : "polite")}
      tabIndex={tone === "error" ? -1 : undefined}
    >
      {children}
    </div>
  );
}
