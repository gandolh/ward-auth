import { cn } from "../../lib/cn.js";

export const frame = "flex min-h-dvh flex-col bg-ward-bg font-ward text-ward-text";

export const topbar =
  "flex min-h-16 flex-wrap items-center gap-x-6 gap-y-2 px-6 py-3 max-console:gap-x-4 max-console:px-4";

export const wordmark = "text-lg font-bold tracking-[-0.01em]";

export const wordmarkLink = "text-ward-text no-underline hover:text-ward-text hover:underline";

export const standing = "min-w-0 flex-1 text-sm text-ward-notice max-console:order-4 max-console:basis-full";

export const countdown =
  "font-ward-mono text-ward-mono whitespace-nowrap text-ward-text-muted tabular-nums data-[low=true]:text-ward-notice max-console:order-3 max-console:basis-full";

export const topbarSignOut = "max-console:order-2 max-console:ml-auto";

export const hazard =
  "h-1.5 flex-none bg-ward-surface-sunken bg-[repeating-linear-gradient(135deg,var(--ward-notice)_0,var(--ward-notice)_6px,transparent_6px,transparent_14px)]";

export const body = "flex min-h-0 flex-1 items-stretch max-console:flex-col";

export const rail =
  "flex w-48 flex-none flex-col gap-1 border-r border-ward-border bg-ward-surface-sunken px-3 py-6 max-console:w-auto max-console:flex-row max-console:flex-wrap max-console:border-r-0 max-console:border-b max-console:px-3 max-console:py-2";

export const railLink =
  "flex min-h-11 w-full items-center rounded-ward bg-transparent px-3 text-left text-sm text-ward-text-muted no-underline hover:bg-ward-surface hover:text-ward-text aria-[current=page]:bg-ward-surface aria-[current=page]:text-ward-text aria-[current=page]:shadow-[inset_3px_0_0_var(--ward-accent)] max-console:w-auto";

export const main = "wc-main min-w-0 flex-1 px-8 pt-8 pb-10 max-console:px-4 max-console:pt-5 max-console:pb-6";

export const mainInner = "max-w-ward";

export const head =
  "mb-3 flex flex-wrap items-center gap-4 [&>h1]:text-xl [&>h1]:font-bold [&>h1]:tracking-[-0.01em] [&>h1]:min-w-0 [&>h1]:wrap-anywhere max-console:mb-2";

export const headActions = "ml-auto flex gap-2";

export const lede = "mb-6 max-w-[36rem] text-sm text-ward-text-muted max-console:mb-4";

export const back = "mb-3 inline-block text-sm";

// A long id in a sentence breaks so the page stays in the screen. In a table it stays whole and the table scrolls.
export const id = "font-ward-mono text-sm text-ward-text-muted wrap-anywhere [table_&]:whitespace-nowrap";

export const sr = "sr-only";

export const panel =
  "mb-6 rounded-ward-card border border-ward-border bg-ward-surface p-6 data-[tone=danger]:border-ward-danger data-[tone=notice]:border-ward-notice max-console:p-4 [&>h2]:mb-2 [&>h2]:text-lg [&>h2]:font-semibold";

export const panelNote = "mb-4 max-w-[68ch] text-sm text-ward-text-muted last:mb-0";

// relative, so that a screen-reader-only label in a far column stays inside the box and doesn't widen the page
export const tableScroll = "relative overflow-x-auto";

export const table =
  "w-full border-collapse text-sm " +
  "[&_caption]:pb-2 [&_caption]:text-left [&_caption]:text-sm [&_caption]:text-ward-text-muted " +
  "[&_:is(th,td)]:border-b [&_:is(th,td)]:border-ward-border [&_:is(th,td)]:p-3 [&_:is(th,td)]:text-left [&_:is(th,td)]:align-baseline " +
  "[&_thead_th]:border-ward-border-strong [&_thead_th]:font-normal [&_thead_th]:whitespace-nowrap [&_thead_th]:text-ward-text-faint " +
  "[&_tbody_tr:last-child_:is(th,td)]:border-b-0 [&_tbody_tr:hover]:bg-ward-surface-sunken";

export const when = "font-ward-mono text-xs whitespace-nowrap text-ward-text-muted";

export const listCard = "overflow-hidden rounded-ward-card border border-ward-border bg-ward-surface";

export const listCount =
  "border-b border-ward-border px-6 py-4 text-left text-sm text-ward-text-muted max-ward-list:px-4 max-ward-list:py-3";

export const accountTable =
  "w-full border-collapse text-sm max-ward-list:hidden [&_:is(th,td)]:px-2 [&_:is(th,td):first-child]:pl-6 [&_:is(th,td):last-child]:pr-6 [&_thead_th]:h-10 [&_thead_th]:border-b [&_thead_th]:border-ward-border [&_thead_th]:bg-ward-surface-sunken [&_thead_th]:text-left [&_thead_th]:font-normal [&_thead_th]:text-ward-text-faint [&_tbody_:is(th,td)]:h-16 [&_tbody_:is(th,td)]:border-b [&_tbody_:is(th,td)]:border-ward-border [&_tbody_th]:text-left [&_tbody_tr:last-child_:is(th,td)]:border-b-0";

export const accountName = "font-bold";

export const accountSubject = "font-ward-mono text-ward-mono whitespace-nowrap text-ward-text-muted";

export const accountWhen = "font-ward-mono text-xs whitespace-nowrap text-ward-text-faint";

export const accountList = "ward-list:hidden";

export const accountRow =
  "grid grid-cols-[minmax(0,1fr)_auto_auto] items-center gap-x-4 border-b border-ward-border px-4 pt-2 pb-3 [grid-template-areas:'name_when_state'_'id_id_act'] last:border-b-0 max-sm:grid-cols-[minmax(0,1fr)_auto] max-sm:gap-x-3 max-sm:pt-1 max-sm:[grid-template-areas:'name_state'_'id_id'_'when_act']";

export const rowName = "flex min-h-11 min-w-0 items-center font-bold wrap-anywhere [grid-area:name]";

export const rowState = "text-right [grid-area:state]";

export const rowSubject =
  "pb-2 font-ward-mono text-xs tracking-[-0.02em] text-ward-text-muted wrap-anywhere [grid-area:id]";

export const rowWhen = "font-ward-mono text-xs whitespace-nowrap text-ward-text-faint [grid-area:when]";

export const rowAction = "justify-self-end [grid-area:act]";

export const state =
  "text-sm data-[state=disabled]:text-ward-danger data-[state=none]:text-ward-text-faint data-[state=open]:text-ward-notice";

export const roles = "flex flex-wrap gap-2";

export const role =
  "inline-flex items-center gap-2 rounded-full border border-ward-border-strong bg-ward-surface-sunken py-1 pr-1 pl-3 font-ward-mono text-sm";

export const roleDrop =
  "cursor-pointer rounded-full bg-transparent px-2 py-1 leading-none text-ward-text-muted hover:bg-ward-danger-surface hover:text-ward-danger";

export const appGrant =
  "border-b border-ward-border py-4 last-of-type:border-b-0 [&>h3]:mb-1 [&>h3]:font-ward-mono [&>h3]:text-sm [&>h3]:font-semibold";

export const appGrantMeta = "mb-3 text-xs text-ward-text-faint";

export const empty =
  "rounded-ward-card border border-dashed border-ward-border-strong bg-ward-surface p-6 max-console:p-4 [&_h3]:mb-2 [&_h3]:text-lg [&_h3]:font-semibold [&_p]:max-w-[66ch] [&_p]:text-sm [&_p]:text-ward-text-muted [&_p+p]:mt-3";

export const form = "grid max-w-[30rem] gap-4";

export const formRow = "flex flex-wrap items-end gap-3";

export const grantAdd = "mt-6 flex flex-wrap items-end gap-3";

export const field = "flex min-w-0 flex-[1_1_12rem] flex-col gap-1";

export const fieldLabel = "text-sm font-semibold";

export const fieldHint = "max-w-[60ch] text-xs text-ward-text-faint";

export const fieldError = "text-xs text-ward-danger";

export const control =
  "min-h-11 w-full min-w-0 rounded-ward border border-ward-border-strong bg-ward-surface-sunken px-3 py-2 text-sm text-ward-text placeholder:text-ward-text-faint max-console:min-h-12";

export const controlMono = `${control} font-ward-mono`;

export const check = "my-3.5 flex items-start gap-3 text-sm [&_input]:mt-[0.2em] [&_input]:accent-ward-accent";

export const rowActions = "flex flex-none gap-2";

export const btn =
  "inline-flex min-h-11 cursor-pointer items-center justify-center rounded-ward border border-ward-border-strong bg-transparent px-4 text-sm font-semibold whitespace-nowrap text-ward-text no-underline hover:not-disabled:bg-ward-surface-sunken disabled:cursor-default disabled:opacity-50 max-console:min-h-12 data-[tone=danger]:border-ward-danger data-[tone=danger]:text-ward-danger data-[tone=danger]:hover:not-disabled:bg-ward-danger-surface data-[tone=primary]:border-ward-accent data-[tone=primary]:bg-ward-accent data-[tone=primary]:text-ward-accent-text data-[tone=primary]:hover:not-disabled:border-ward-accent-hover data-[tone=primary]:hover:not-disabled:bg-ward-accent-hover";

export const btnAsLink = cn(btn, "text-ward-accent hover:text-ward-accent-hover");

export const btnLink = "cursor-pointer bg-transparent p-0 text-sm text-ward-accent underline underline-offset-2";

export const actions = "flex flex-wrap items-center gap-3";

export const alert =
  "mb-4 wrap-anywhere rounded-ward border border-ward-border-strong px-4 py-3 text-sm " +
  "data-[tone=error]:border-ward-danger/40 data-[tone=error]:bg-ward-danger-surface data-[tone=error]:text-ward-danger " +
  "data-[tone=notice]:border-ward-notice data-[tone=notice]:bg-ward-notice-surface " +
  "data-[tone=done]:bg-ward-surface-sunken data-[tone=done]:text-ward-text-muted " +
  "[&_h2]:mb-1 [&_h2]:text-sm [&_h2]:font-bold";

export const auditRow =
  "group/audit data-[severity=alarm]:bg-ward-danger-surface data-[severity=alarm]:hover:bg-ward-danger-surface";

export const auditLabel =
  "text-sm group-data-[severity=alarm]/audit:font-semibold group-data-[severity=alarm]/audit:text-ward-danger " +
  "group-data-[severity=authority]/audit:text-ward-text group-data-[severity=benign]/audit:text-ward-text-muted " +
  "group-data-[severity=notice]/audit:text-ward-notice";

export const action = "block font-ward-mono text-xs text-ward-text-faint";

export const auditWhy = "mt-1 max-w-[74ch] text-xs text-ward-text-muted";

export const detail = "mt-1 font-ward-mono text-xs whitespace-pre text-ward-text-muted";

export const gateInner =
  "mx-auto grid flex-1 grid-cols-[minmax(0,26rem)_minmax(0,30rem)] content-start gap-8 px-6 py-12 max-console:grid-cols-[minmax(0,34rem)]";

export const gateHeading = "mb-3 text-xl font-bold tracking-[-0.01em]";

export const gateTerms =
  "text-sm text-ward-text-muted [&>dd]:mt-1 [&>dd]:max-w-[46ch] [&>dt]:mt-4 [&>dt]:font-semibold [&>dt]:text-ward-text";

export const dialogBackdrop = "fixed inset-0 z-overlay bg-black/60";

export const dialog =
  "fixed top-1/2 left-1/2 z-dialog max-h-[calc(100dvh-3rem)] w-[calc(100vw-3rem)] max-w-[34rem] -translate-x-1/2 -translate-y-1/2 overflow-y-auto " +
  "rounded-lg border border-ward-border-strong bg-ward-surface p-6 font-ward wrap-anywhere text-ward-text shadow-ward-lg " +
  "[&_p]:mb-3 [&_p]:max-w-[62ch] [&_p]:text-sm [&_p]:text-ward-text-muted";

export const dialogTitle = "mb-3 text-lg font-bold";

// The confirming button can name an account: it wraps, and Cancel keeps its width.
export const dialogActions =
  "mt-6 flex items-end justify-end gap-3 [&>button]:min-w-0 [&>button]:py-2 [&>button]:whitespace-normal [&>button:first-child]:flex-none";
