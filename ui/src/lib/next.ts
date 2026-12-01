export const DEFAULT_NEXT = "/account";

export const WARD_PAGES: readonly string[] = ["account", "console", "register", "verify"];

export const WARD_LOGIN_PATH = "/login";

export const MAX_NEXT_LENGTH = 512;

const DECODE_PASSES = 3;

/**
 * An origin no host can ever be, so a value that reaches it did so by being
 * relative. `.invalid` is reserved by RFC 2606 for exactly this.
 */
const SENTINEL_BASE = "https://ward.invalid";

export type NextRejection =
  | "absent"
  | "too_long"
  | "backslash"
  | "control_or_space"
  | "undecodable"
  | "not_absolute_path"
  | "protocol_relative"
  | "off_origin"
  | "not_a_ward_page"
  | "sign_in_loop";

export type NextDecision =
  | {
      readonly accepted: true;
      readonly path: string;
    }
  | {
      readonly accepted: false;
      readonly path: typeof DEFAULT_NEXT;
      readonly reason: NextRejection;
    };

// eslint-disable-next-line no-control-regex
const FORBIDDEN_RAW = /[\u0000-\u0020\u007f\s]/u;

// eslint-disable-next-line no-control-regex
const FORBIDDEN_DECODED = /[\u0000-\u001f\u007f]/u;

function refuse(reason: NextRejection): NextDecision {
  return { accepted: false, path: DEFAULT_NEXT, reason };
}

function shapeOf(value: string, forbidden: RegExp): NextRejection | undefined {
  if (value.includes("\\")) return "backslash";
  if (forbidden.test(value)) return "control_or_space";
  if (!value.startsWith("/")) return "not_absolute_path";
  if (value.startsWith("//")) return "protocol_relative";
  return undefined;
}

function resolvedPath(value: string): { path: string } | NextRejection {
  let url: URL;
  try {
    url = new URL(value, SENTINEL_BASE);
  } catch {
    return "off_origin";
  }
  if (url.origin !== SENTINEL_BASE) return "off_origin";

  if (url.pathname === WARD_LOGIN_PATH || url.pathname.startsWith(`${WARD_LOGIN_PATH}/`)) {
    return "sign_in_loop";
  }

  const first = url.pathname.split("/")[1] ?? "";
  if (!WARD_PAGES.includes(first)) return "not_a_ward_page";

  return { path: `${url.pathname}${url.search}${url.hash}` };
}

export function resolveNext(raw: string | null | undefined): NextDecision {
  if (raw === null || raw === undefined || raw === "") return refuse("absent");
  if (raw.length > MAX_NEXT_LENGTH) return refuse("too_long");

  const rawShape = shapeOf(raw, FORBIDDEN_RAW);
  if (rawShape !== undefined) return refuse(rawShape);

  let decoded = raw;
  for (let pass = 0; pass < DECODE_PASSES; pass += 1) {
    let next: string;
    try {
      next = decodeURIComponent(decoded);
    } catch {
      return refuse("undecodable");
    }
    if (next === decoded) break;
    decoded = next;
    const shape = shapeOf(decoded, FORBIDDEN_DECODED);
    if (shape !== undefined) return refuse(shape);
  }

  const rawResolved = resolvedPath(raw);
  if (typeof rawResolved === "string") return refuse(rawResolved);

  const decodedResolved = resolvedPath(decoded);
  if (typeof decodedResolved === "string") return refuse(decodedResolved);

  return { accepted: true, path: rawResolved.path };
}

export function loginUrlFor(next: string): string {
  return `${WARD_LOGIN_PATH}?next=${encodeURIComponent(next)}`;
}

export const WARD_BASENAME = "";

export function loginRouteFor(next: string): string {
  return loginUrlFor(next).slice(WARD_BASENAME.length);
}
