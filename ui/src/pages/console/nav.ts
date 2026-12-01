export type ConsoleView =
  | { kind: "accounts" }
  | { kind: "account"; subject: string }
  | { kind: "apps" }
  | { kind: "app"; slug: string }
  | { kind: "audit" }
  | { kind: "unknown"; rest: string[] };

export interface ConsoleLocation {
  basePath: string;
  view: ConsoleView;
}

function segments(pathname: string): string[] {
  return pathname.split("/").filter((segment) => segment !== "");
}

export function parseConsoleLocation(pathname: string): ConsoleLocation {
  const parts = segments(pathname);
  const at = parts.indexOf("console");
  const before = at === -1 ? parts : parts.slice(0, at);
  const rest = at === -1 ? [] : parts.slice(at + 1);
  const basePath = `/${[...before, "console"].join("/")}`;

  return { basePath, view: viewFor(rest) };
}

function viewFor(rest: string[]): ConsoleView {
  const [head, second, ...tail] = rest;

  if (head === undefined) return { kind: "accounts" };

  if (head === "accounts" && second === undefined) return { kind: "accounts" };
  if (head === "accounts" && second !== undefined && tail.length === 0) {
    return { kind: "account", subject: decodeURIComponent(second) };
  }

  if (head === "apps" && second === undefined) return { kind: "apps" };
  if (head === "apps" && second !== undefined && tail.length === 0) {
    return { kind: "app", slug: decodeURIComponent(second) };
  }

  if (head === "audit" && second === undefined) return { kind: "audit" };

  return { kind: "unknown", rest };
}

export function consoleHref(basePath: string, view: ConsoleView): string {
  switch (view.kind) {
    case "accounts":
      return `${basePath}/accounts`;
    case "account":
      return `${basePath}/accounts/${encodeURIComponent(view.subject)}`;
    case "apps":
      return `${basePath}/apps`;
    case "app":
      return `${basePath}/apps/${encodeURIComponent(view.slug)}`;
    case "audit":
      return `${basePath}/audit`;
    case "unknown":
      return `${basePath}/accounts`;
  }
}

export function railSectionFor(view: ConsoleView): "accounts" | "apps" | "audit" | null {
  switch (view.kind) {
    case "accounts":
    case "account":
      return "accounts";
    case "apps":
    case "app":
      return "apps";
    case "audit":
      return "audit";
    case "unknown":
      return null;
  }
}
