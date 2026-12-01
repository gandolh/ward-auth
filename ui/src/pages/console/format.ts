export function formatWhen(iso: string): string {
  const at = new Date(iso);
  if (Number.isNaN(at.getTime())) return iso;
  const pad = (value: number): string => String(value).padStart(2, "0");
  return (
    `${String(at.getFullYear())}-${pad(at.getMonth() + 1)}-${pad(at.getDate())} ` +
    `${pad(at.getHours())}:${pad(at.getMinutes())}`
  );
}

export function secondsUntil(iso: string, now: number = Date.now()): number {
  const at = new Date(iso).getTime();
  if (Number.isNaN(at)) return 0;
  return Math.max(0, Math.floor((at - now) / 1000));
}

export function formatRemaining(seconds: number): string {
  if (seconds <= 0) return "expired";
  if (seconds < 60) return `${String(seconds)} sec`;
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${String(minutes)} min`;
  const hours = Math.floor(minutes / 60);
  return `${String(hours)} h ${String(minutes % 60)} min`;
}

export function sessionRemaining(
  session: { idleExpiresAt: string; absoluteExpiresAt: string },
  now: number = Date.now(),
): { seconds: number; text: string; low: boolean } {
  const seconds = Math.min(secondsUntil(session.idleExpiresAt, now), secondsUntil(session.absoluteExpiresAt, now));
  return { seconds, text: formatRemaining(seconds), low: seconds <= 120 };
}

export function formatDetail(detail: unknown, maxLength = 240): string {
  if (detail === null || detail === undefined) return "";
  if (typeof detail !== "object") return clamp(String(detail), maxLength);

  if (Array.isArray(detail)) return clamp(JSON.stringify(detail), maxLength);

  const pairs = Object.entries(detail as Record<string, unknown>).map(([key, value]) => {
    const rendered =
      value === null
        ? "null"
        : typeof value === "object"
          ? JSON.stringify(value)
          : typeof value === "string"
            ? value
            : String(value);
    return `${key}=${rendered}`;
  });
  return clamp(pairs.join("  "), maxLength);
}

function clamp(text: string, maxLength: number): string {
  return text.length <= maxLength ? text : `${text.slice(0, maxLength - 1)}…`;
}

export function plural(count: number, one: string, many: string): string {
  return `${String(count)} ${count === 1 ? one : many}`;
}
