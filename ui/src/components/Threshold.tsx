import type { ReactNode } from "react";

const DOOR =
  "relative ml-[clamp(0rem,7vw,9rem)] max-w-[calc(var(--container-ward)+1.5rem)] pl-6 before:absolute before:inset-y-0 before:left-0 before:w-px before:bg-ward-border-strong after:absolute after:top-0 after:-left-px after:h-11 after:w-0.75 after:bg-ward-accent max-sm:ml-0 max-sm:max-w-none max-sm:pl-0 max-sm:before:hidden max-sm:after:hidden";

const DOOR_HEAD =
  "relative mb-6 max-sm:mb-4 max-sm:pl-4 max-sm:before:absolute max-sm:before:inset-y-0 max-sm:before:left-0 max-sm:before:w-px max-sm:before:bg-ward-border-strong max-sm:after:absolute max-sm:after:top-0 max-sm:after:-left-px max-sm:after:h-11 max-sm:after:w-0.75 max-sm:after:bg-ward-accent";

const PAGE = "ml-[clamp(0rem,7vw,9rem)] max-w-ward-account max-sm:ml-0";

const PAGE_HEAD =
  "relative mb-6 max-w-[40rem] pl-6 before:absolute before:inset-y-0 before:left-0 before:w-px before:bg-ward-border-strong after:absolute after:top-0 after:-left-px after:h-11 after:w-0.75 after:bg-ward-accent max-sm:mb-4 max-sm:pl-4";

const HEADING = "text-ward-signpost font-bold tracking-[-0.01em] text-balance";

const LEDE = "mt-3 max-w-[30rem] text-sm text-ward-text-muted max-sm:mt-2 max-sm:text-base";

export function Threshold({
  heading,
  lede,
  children,
  wide = false,
  footer,
}: {
  heading: ReactNode;
  lede: ReactNode;
  children?: ReactNode;
  wide?: boolean;
  footer?: ReactNode;
}): React.JSX.Element {
  const head = (
    <>
      <h1 className={HEADING}>{heading}</h1>
      <p className={LEDE}>{lede}</p>
    </>
  );

  return (
    <div className="grid min-h-dvh grid-rows-[auto_1fr_auto]">
      <div className="flex h-ward-band items-center border-b border-ward-border bg-ward-surface px-6 max-sm:h-12 max-sm:px-5">
        <p className="text-sm font-semibold text-ward-text-muted">Ward</p>
      </div>
      {wide ? (
        <main className="flex flex-col px-6 pt-8 pb-10 max-sm:px-5 max-sm:pt-4 max-sm:pb-6">
          <div className={PAGE}>
            <div className={PAGE_HEAD}>{head}</div>
            {children}
          </div>
        </main>
      ) : (
        <main className="flex flex-col justify-center px-6 pt-8 pb-10 max-sm:justify-start max-sm:px-5 max-sm:pt-4 max-sm:pb-6">
          <div className={DOOR}>
            <div className={DOOR_HEAD}>{head}</div>
            {children}
          </div>
        </main>
      )}
      {footer === undefined ? (
        <div />
      ) : (
        <div className="px-6 pt-4 pb-6 max-sm:px-5 max-sm:pt-3">
          <p className="ml-[clamp(0rem,7vw,9rem)] flex flex-wrap items-center gap-x-1 text-xs text-ward-text-faint max-sm:ml-0">
            {footer}
          </p>
        </div>
      )}
    </div>
  );
}
