export function escapeHtml(value: unknown): string {
  return String(value).replace(/[&<>"']/g, (char) => HTML_ESCAPES[char] ?? char);
}

const HTML_ESCAPES: Record<string, string> = {
  "&": "&amp;",
  "<": "&lt;",
  ">": "&gt;",
  '"': "&quot;",
  "'": "&#39;",
};

const BOOT_SCRIPT = `(function () {
  var theme = "light";
  try {
    var saved = localStorage.getItem("ward.theme");
    if (saved !== "light" && saved !== "dark" && saved !== "system") {
      var legacy = localStorage.getItem("theme");
      saved = legacy === "light" || legacy === "dark" || legacy === "system" ? legacy : null;
      if (saved) localStorage.setItem("ward.theme", saved);
    }
    if (saved === "dark" || saved === "system") theme = saved;
  } catch (error) {
    // Storage is blocked: light.
  }
  var dark = theme === "dark" || (theme === "system" && window.matchMedia("(prefers-color-scheme: dark)").matches);
  document.documentElement.dataset.theme = dark ? "dark" : "light";
  document.querySelector('meta[name="color-scheme"]').setAttribute("content", dark ? "dark" : "light");
})();`;

const STYLE = `:root{color-scheme:light;--ward-bg:#e9e8e1;--ward-surface:#fff;--ward-border:#cac8bd;--ward-text:#191b19;--ward-text-muted:#4a4f49;--ward-accent:#2f4a3a;--ward-accent-hover:#223829}
:root[data-theme="dark"]{color-scheme:dark;--ward-bg:#121412;--ward-surface:#202520;--ward-border:#363c36;--ward-text:#e9ebe7;--ward-text-muted:#b5b9b2;--ward-accent:#a3c2ab;--ward-accent-hover:#b9d4c0}
body{font:16px/1.5 system-ui,sans-serif;max-width:32rem;margin:4rem auto;padding:0 1rem;color:var(--ward-text);background:var(--ward-bg)}
h1{font-size:1.4rem;font-weight:600}
a{color:var(--ward-accent)}
a:hover{color:var(--ward-accent-hover)}
code{font-size:.9em}`;

export interface PageShellOptions {
  title: string;
  documentTitle?: string;
  body: string;
  headExtra?: string;
}

export function pageShell({ title, documentTitle, body, headExtra = "" }: PageShellOptions): string {
  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <meta name="color-scheme" content="light">
  ${headExtra}<script>${BOOT_SCRIPT}</script>
  <title>${escapeHtml(documentTitle ?? title)}</title>
  <style>${STYLE}</style>
</head>
<body>
  <h1>${escapeHtml(title)}</h1>
  ${body}
</body>
</html>
`;
}
