import { useEffect, useRef, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { CloseIcon, LoadingIcon } from "@/components/icons";
import { Button, type ButtonTheme } from "../Button";
import "./Dialog.css";

const FOCUSABLE_SELECTOR = [
  "button:not([disabled])",
  "[href]",
  "input:not([disabled])",
  "select:not([disabled])",
  "textarea:not([disabled])",
  '[tabindex]:not([tabindex="-1"])',
].join(",");

export type DialogProps = {
  open: boolean;
  title?: ReactNode;
  content?: ReactNode;
  footer?: ReactNode;
  cancelText?: ReactNode;
  confirmText?: ReactNode;
  confirmTheme?: ButtonTheme;
  onClose?: () => void;
  onConfirm?: () => void;
  confirmDisabled?: boolean;
  confirmLoading?: boolean;
  className?: string;
};

export function Dialog({
  open,
  title,
  content,
  footer,
  cancelText = "取消",
  confirmText = "确认",
  confirmTheme = "primary",
  onClose,
  onConfirm,
  confirmDisabled = false,
  confirmLoading = false,
  className,
}: DialogProps) {
  const dialogRef = useRef<HTMLDivElement>(null);
  const onCloseRef = useRef(onClose);
  const confirmLoadingRef = useRef(confirmLoading);
  onCloseRef.current = onClose;
  confirmLoadingRef.current = confirmLoading;

  useEffect(() => {
    if (!open || typeof document === "undefined") return;

    const previousFocus =
      document.activeElement instanceof HTMLElement
        ? document.activeElement
        : null;
    const dialog = dialogRef.current;
    if (dialog && !dialog.contains(document.activeElement)) {
      dialog.focus();
    }

    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") {
        event.preventDefault();
        if (!confirmLoadingRef.current) onCloseRef.current?.();
        return;
      }
      if (event.key !== "Tab" || !dialog) return;
      const focusable = Array.from(
        dialog.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR),
      ).filter((element) => element.getClientRects().length > 0);
      if (focusable.length === 0) {
        event.preventDefault();
        dialog.focus();
        return;
      }
      const first = focusable[0]!;
      const last = focusable[focusable.length - 1]!;
      const active = document.activeElement;
      if (event.shiftKey) {
        if (active === first || !dialog.contains(active)) {
          event.preventDefault();
          last.focus();
        }
      } else if (active === last || !dialog.contains(active)) {
        event.preventDefault();
        first.focus();
      }
    }

    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("keydown", handleKeyDown);
      if (previousFocus?.isConnected) {
        previousFocus.focus();
      }
    };
  }, [open]);

  if (!open || typeof document === "undefined") {
    return null;
  }

  const confirmBusy = confirmDisabled || confirmLoading;

  function handleClose() {
    if (confirmLoading) return;
    onClose?.();
  }

  const resolvedFooter =
    footer !== undefined ? (
      footer
    ) : (
      <div className="ui-dialog-footer-actions">
        <Button
          round
          content={cancelText}
          disabled={confirmLoading}
          onClick={handleClose}
        />
        <Button
          theme={confirmTheme}
          round
          prefix={
            confirmLoading ? (
              <LoadingIcon className="is-spinning" aria-hidden />
            ) : undefined
          }
          content={confirmText}
          disabled={confirmBusy}
          onClick={onConfirm}
        />
      </div>
    );

  return createPortal(
    <div className="ui-dialog-root" role="presentation">
      <button
        type="button"
        className="ui-dialog-mask"
        aria-label="关闭对话框"
        disabled={confirmLoading}
        onClick={handleClose}
      />
      <div
        ref={dialogRef}
        tabIndex={-1}
        className={["ui-dialog", className].filter(Boolean).join(" ")}
        role="dialog"
        aria-modal="true"
        aria-busy={confirmLoading || undefined}
        aria-label={typeof title === "string" ? title : undefined}
      >
        <button
          type="button"
          className="ui-dialog-close"
          aria-label="关闭"
          disabled={confirmLoading}
          onClick={handleClose}
        >
          <CloseIcon aria-hidden />
        </button>

        {title != null ? <header className="ui-dialog-header">{title}</header> : null}
        <div className="ui-dialog-body">{content}</div>
        {resolvedFooter != null ? (
          <footer className="ui-dialog-footer">{resolvedFooter}</footer>
        ) : null}
      </div>
    </div>,
    document.body,
  );
}
