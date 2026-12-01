export function formatWait(seconds: number): string {
  const total = Math.max(0, Math.ceil(seconds));
  if (total < 60) return `${String(total)} s`;
  const minutes = Math.floor(total / 60);
  const rest = total % 60;
  if (rest === 0) return `${String(minutes)} min`;
  return `${String(minutes)} min ${String(rest)} s`;
}
