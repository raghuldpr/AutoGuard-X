import { useId, useLayoutEffect, useRef, type ReactNode } from 'react';

export function ActionDialog({ title, onDismiss, busy = false, children }: {
  title: string;
  onDismiss: () => void;
  busy?: boolean;
  children: ReactNode;
}) {
  const heading = useId();
  const dialog = useRef<HTMLDialogElement>(null);

  useLayoutEffect(() => {
    const element = dialog.current;
    const opener = document.activeElement;
    if (!element) return;
    element.showModal();
    return () => {
      element.close();
      if (opener instanceof HTMLElement && opener.isConnected) opener.focus({ preventScroll: true });
    };
  }, []);

  return <dialog ref={dialog} aria-labelledby={heading} className="action-dialog listing-panel"
    onCancel={(event) => { event.preventDefault(); if (!busy) onDismiss(); }}>
    <div className="listing-stack">
      <h2 id={heading}>{title}</h2>
      {children}
    </div>
  </dialog>;
}
