export const prose = "mb-4 max-w-[44ch] text-sm text-ward-text-muted last:mb-0 max-sm:text-base";

export const proseSpaced = "mt-6 mb-4 max-w-[44ch] text-sm text-ward-text-muted last:mb-0 max-sm:text-base";

export const link = "rounded-xs text-ward-accent underline decoration-1 underline-offset-2 hover:decoration-2";

export const footLink =
  "inline-flex min-h-11 items-center rounded-xs text-ward-accent underline decoration-1 underline-offset-2 hover:decoration-2";

export const card = "rounded-ward-card border border-ward-border bg-ward-surface p-6 shadow-ward max-sm:p-4";

export const doorCard =
  "max-w-ward rounded-ward-card border border-ward-border bg-ward-surface p-6 shadow-ward max-sm:max-w-none max-sm:px-4 max-sm:py-5";

export const note = "text-sm text-ward-text-muted max-sm:text-base";

export const cardTitle = "mb-2 text-lg font-semibold text-ward-text";

export const form = "grid gap-4";

export const actions = "flex flex-wrap items-center gap-3";

export const hint = "text-xs text-ward-text-faint";

export const hintError = "text-sm text-ward-danger";

const BUTTONS = {
  primary:
    "inline-flex min-h-11 cursor-pointer items-center justify-center rounded-ward border border-ward-accent bg-ward-accent px-5 py-3 text-center text-sm font-semibold whitespace-nowrap text-ward-accent-text transition-[background-color,border-color,color] duration-120 ease-ward hover:enabled:border-ward-accent-hover hover:enabled:bg-ward-accent-hover disabled:cursor-not-allowed disabled:border-ward-border disabled:bg-ward-surface-sunken disabled:text-ward-text-faint max-sm:min-h-12",
  block:
    "mt-1 inline-flex min-h-11 w-full cursor-pointer items-center justify-center rounded-ward border border-ward-accent bg-ward-accent px-5 py-3 text-center text-sm font-semibold whitespace-nowrap text-ward-accent-text transition-[background-color,border-color,color] duration-120 ease-ward hover:enabled:border-ward-accent-hover hover:enabled:bg-ward-accent-hover disabled:cursor-not-allowed disabled:border-ward-border disabled:bg-ward-surface-sunken disabled:text-ward-text-faint max-sm:min-h-12",
  choose:
    "mt-1 inline-flex min-h-11 w-full cursor-pointer items-center justify-center rounded-ward border border-ward-accent bg-ward-accent px-5 py-3 text-center text-sm font-semibold [overflow-wrap:anywhere] text-ward-accent-text transition-[background-color,border-color,color] duration-120 ease-ward hover:enabled:border-ward-accent-hover hover:enabled:bg-ward-accent-hover disabled:cursor-not-allowed disabled:border-ward-border disabled:bg-ward-surface-sunken disabled:text-ward-text-faint max-sm:min-h-12",
  chooseOther:
    "inline-flex min-h-11 w-full cursor-pointer items-center justify-center rounded-ward border border-ward-border-strong bg-transparent px-5 py-3 text-center text-sm font-semibold text-ward-text transition-[background-color,border-color,color] duration-120 ease-ward hover:enabled:bg-ward-surface-sunken disabled:cursor-not-allowed disabled:border-ward-border disabled:bg-ward-surface-sunken disabled:text-ward-text-faint max-sm:min-h-12",
  quiet:
    "inline-flex min-h-11 cursor-pointer items-center justify-center rounded-ward border border-ward-border-strong bg-transparent px-5 py-3 text-center text-sm font-semibold whitespace-nowrap text-ward-text transition-[background-color,border-color,color] duration-120 ease-ward hover:enabled:bg-ward-surface-sunken disabled:cursor-not-allowed disabled:border-ward-border disabled:bg-ward-surface-sunken disabled:text-ward-text-faint max-sm:min-h-12",
  pass: "mt-3 inline-flex min-h-11 w-full cursor-pointer items-center justify-center rounded-ward border border-ward-border-strong bg-transparent px-5 py-3 text-center text-sm font-semibold whitespace-nowrap text-ward-text transition-[background-color,border-color,color] duration-120 ease-ward hover:enabled:bg-ward-surface-sunken disabled:cursor-not-allowed disabled:border-ward-border disabled:bg-ward-surface-sunken disabled:text-ward-text-faint max-sm:mt-0 max-sm:min-h-12 max-sm:w-auto max-sm:flex-none",
  danger:
    "inline-flex min-h-11 cursor-pointer items-center justify-center rounded-ward border border-ward-danger bg-transparent px-5 py-3 text-center text-sm font-semibold whitespace-nowrap text-ward-danger transition-[background-color,border-color,color] duration-120 ease-ward hover:enabled:bg-ward-danger hover:enabled:text-ward-accent-text disabled:cursor-not-allowed disabled:border-ward-border disabled:bg-ward-surface-sunken disabled:text-ward-text-faint max-sm:min-h-12",
} as const;

export function button(variant: keyof typeof BUTTONS = "primary"): string {
  return BUTTONS[variant];
}
