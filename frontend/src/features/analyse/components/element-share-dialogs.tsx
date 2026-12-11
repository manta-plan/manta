// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { DialogSupportActions } from "../../../components/dialog-support-actions";
import { Dialog } from "@base-ui/react/dialog";
import { useState, type ReactNode } from "react";
import { encodeElement } from "../lib/element-share";
import type { CustomItem } from "../lib/element-sets";

const fieldClassName =
  "border-surface-600 bg-surface-950 text-surface-50 placeholder:text-surface-500 focus-visible:border-accent-500 mt-1 w-full resize-none rounded border px-2 py-1.5 font-mono text-[11px] leading-4 break-all outline-none";
const ghostButtonClassName =
  "text-surface-300 hover:bg-surface-700 hover:text-surface-50 h-8 rounded px-3 text-[12px] font-medium outline-none";
const primaryButtonClassName =
  "bg-accent-600 hover:bg-accent-500 h-8 rounded px-3 text-[12px] font-medium text-white outline-none";

function DialogFrame({
  open,
  onOpenChange,
  children,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  children: ReactNode;
}) {
  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <Dialog.Portal>
        <Dialog.Backdrop className="fixed inset-0 z-40 bg-black/50" />
        <Dialog.Popup className="border-surface-600 bg-surface-800 fixed top-1/2 left-1/2 z-40 w-[440px] max-w-[calc(100vw-32px)] -translate-x-1/2 -translate-y-1/2 rounded-lg border p-5 shadow-2xl shadow-black/50 outline-none">
          {children}
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

export function ShareElementDialog({
  item,
  title,
  open,
  onOpenChange,
}: {
  item: CustomItem;
  title: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const [isCopied, setCopied] = useState(false);
  const elementString = encodeElement(item);
  const copy = () => {
    void navigator.clipboard.writeText(elementString).then(() => setCopied(true));
  };
  return (
    <DialogFrame open={open} onOpenChange={onOpenChange}>
      <Dialog.Title className="text-surface-50 text-[14px] font-semibold">
        Share “{title}”
      </Dialog.Title>
      <Dialog.Description className="text-surface-400 mt-2 text-[12px] leading-5">
        Anyone who pastes this string into Import gets the element in their own library: its query,
        chart and title, but no results. They run it against their own runs.
      </Dialog.Description>
      <label className="text-surface-300 mt-4 block text-[11px] font-medium">
        Element string
        <textarea
          readOnly
          rows={5}
          value={elementString}
          onFocus={(event) => event.currentTarget.select()}
          className={fieldClassName}
        />
      </label>
      <div className="mt-5 flex justify-end gap-2">
        <DialogSupportActions />
        <Dialog.Close className={ghostButtonClassName}>Close</Dialog.Close>
        <button type="button" onClick={copy} className={primaryButtonClassName}>
          {isCopied ? "Copied" : "Copy string"}
        </button>
      </div>
    </DialogFrame>
  );
}

export function ImportElementDialog({
  open,
  onOpenChange,
  onImport,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Returns the reason the text was refused, or null once it is added. */
  onImport: (text: string) => string | null;
}) {
  const [text, setText] = useState("");
  const [error, setError] = useState<string | null>(null);
  const close = (next: boolean) => {
    if (!next) {
      setText("");
      setError(null);
    }
    onOpenChange(next);
  };
  const submit = () => {
    const refusal = onImport(text);
    if (refusal) return setError(refusal);
    close(false);
  };
  return (
    <DialogFrame open={open} onOpenChange={close}>
      <Dialog.Title className="text-surface-50 text-[14px] font-semibold">
        Import an element
      </Dialog.Title>
      <label className="text-surface-300 mt-4 block text-[11px] font-medium">
        Element string or SQL
        <textarea
          rows={5}
          value={text}
          onChange={(event) => {
            setText(event.target.value);
            setError(null);
          }}
          aria-invalid={error !== null}
          className={fieldClassName}
        />
      </label>
      {error && (
        <p role="alert" className="text-danger-400 mt-2 text-[11px] leading-4">
          {error}
        </p>
      )}
      <div className="mt-5 flex justify-end gap-2">
        <DialogSupportActions />
        <Dialog.Close className={ghostButtonClassName}>Cancel</Dialog.Close>
        <button type="button" onClick={submit} className={primaryButtonClassName}>
          Add to My elements
        </button>
      </div>
    </DialogFrame>
  );
}
