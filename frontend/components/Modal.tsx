"use client";

import { useEffect, useRef, type ReactNode } from "react";

/** The browser's own dialog, which traps focus and closes on Escape. */
export function Modal({
  title,
  onClose,
  locked = false,
  wide = false,
  children,
}: {
  title: string;
  onClose: () => void;
  /** Keeps the window open while a transaction is being sent. */
  locked?: boolean;
  wide?: boolean;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = ref.current;
    if (dialog && !dialog.open) dialog.showModal();
    return () => dialog?.close();
  }, []);
  return (
    <dialog
      ref={ref}
      className={`modal${wide ? " wide" : ""}`}
      aria-label={title}
      onCancel={(e) => {
        e.preventDefault();
        if (!locked) onClose();
      }}
      onClick={(e) => {
        if (e.target === ref.current && !locked) onClose();
      }}
    >
      <div className="modal-body">
        <div className="modal-title">{title}</div>
        {children}
      </div>
    </dialog>
  );
}
