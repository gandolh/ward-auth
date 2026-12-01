import { AlertDialog } from "@base-ui/react/alert-dialog";
import { useEffect, useRef } from "react";
import type { ReactNode } from "react";

import * as look from "../looks.js";

export interface ConfirmProps {
  open: boolean;
  title: string;
  children: ReactNode;
  confirmLabel: string;
  tone?: "primary" | "danger";
  busy?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}

export function Confirm({
  open,
  title,
  children,
  confirmLabel,
  tone = "danger",
  busy,
  onConfirm,
  onCancel,
}: ConfirmProps): React.JSX.Element | null {
  const popupRef = useRef<HTMLDivElement>(null);
  const confirmed = useRef(false);
  useEffect(() => {
    if (open) confirmed.current = false;
  }, [open]);

  return (
    <AlertDialog.Root
      open={open}
      onOpenChange={(next) => {
        if (!next && busy !== true) onCancel();
      }}
    >
      <AlertDialog.Portal>
        <AlertDialog.Backdrop className={look.dialogBackdrop} />
        <AlertDialog.Popup
          ref={popupRef}
          className={look.dialog}
          data-ward-surface="console"
          finalFocus={() => !confirmed.current}
        >
          <AlertDialog.Title className={look.dialogTitle}>{title}</AlertDialog.Title>
          {children}
          <div className={look.dialogActions}>
            <button type="button" className={look.btn} onClick={onCancel} disabled={busy}>
              Cancel
            </button>
            <button
              type="button"
              className={look.btn}
              data-tone={tone}
              onClick={() => {
                confirmed.current = true;
                popupRef.current?.focus();
                onConfirm();
              }}
              disabled={busy}
            >
              {busy === true ? "Working…" : confirmLabel}
            </button>
          </div>
        </AlertDialog.Popup>
      </AlertDialog.Portal>
    </AlertDialog.Root>
  );
}
