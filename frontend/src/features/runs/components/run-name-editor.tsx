// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { useId, useRef, useState, type ReactNode } from "react";
import { flushSync } from "react-dom";
import { LuCheck, LuPencil, LuX } from "react-icons/lu";
import { useRunsStore } from "../store/runs-store";
import { runDisplayName, runNameSubmission } from "../utils";

const iconButtonClassName =
  "text-surface-400 hover:bg-surface-700 hover:text-surface-50 focus-visible:outline-accent-400 inline-flex size-6 shrink-0 items-center justify-center rounded focus-visible:outline-2 disabled:cursor-not-allowed disabled:opacity-50";

type RunNameFormProps = {
  text: string;
  /** Why the name was not saved; null when nothing is wrong with it. */
  error: string | null;
  isSaving: boolean;
  onChange: (text: string) => void;
  onSave: () => void;
  onCancel: () => void;
};

/**
 * The input a run is renamed in. Enter saves and Escape cancels; while the name is saved the
 * input can be read but not changed, so what shows is what was sent.
 */
export function RunNameForm({
  text,
  error,
  isSaving,
  onChange,
  onSave,
  onCancel,
}: RunNameFormProps) {
  const inputId = useId();
  const errorId = useId();

  return (
    <form
      aria-busy={isSaving}
      className="flex min-w-0 flex-1 flex-col gap-1"
      onSubmit={(event) => {
        event.preventDefault();
        onSave();
      }}
    >
      <div className="flex min-w-0 items-center gap-1">
        <label className="sr-only" htmlFor={inputId}>
          Run name
        </label>
        <input
          aria-describedby={error === null ? undefined : errorId}
          aria-invalid={error !== null}
          autoComplete="off"
          autoFocus
          className="border-surface-600 bg-surface-800 text-surface-50 focus-visible:outline-accent-400 h-7 max-w-md min-w-0 flex-1 rounded border px-2 text-[12px] font-normal read-only:opacity-60 focus-visible:outline-2"
          id={inputId}
          onChange={(event) => onChange(event.target.value)}
          onFocus={(event) => event.currentTarget.select()}
          onKeyDown={(event) => {
            if (event.key === "Escape") {
              event.preventDefault();
              onCancel();
            }
          }}
          readOnly={isSaving}
          type="text"
          value={text}
        />
        <button
          aria-label={isSaving ? "Saving the run name..." : "Save run name"}
          className={iconButtonClassName}
          disabled={isSaving}
          title={isSaving ? "Saving..." : "Save"}
          type="submit"
        >
          <LuCheck size={14} aria-hidden="true" />
        </button>
        <button
          aria-label={
            isSaving ? "Cannot cancel while the run name is saved" : "Cancel renaming the run"
          }
          className={iconButtonClassName}
          disabled={isSaving}
          onClick={onCancel}
          title="Cancel"
          type="button"
        >
          <LuX size={14} aria-hidden="true" />
        </button>
      </div>
      {error === null ? null : (
        <p className="text-danger-400 text-[12px] font-normal" id={errorId} role="alert">
          {error}
        </p>
      )}
    </form>
  );
}

type RunNameEditorProps = {
  runId: string;
  /** The name the user gave the run; null for a run that was never renamed. */
  name: string | null;
  /** What the run is called while it has no name of its own. */
  fallback: string;
  /** The run's title as it shows while it is not being renamed. */
  children: ReactNode;
  className?: string;
};

/**
 * A run's title with a pencil button that turns it into an input to rename the run in. Give it
 * the run's id as its `key` where one editor shows different runs, so a name typed for one run
 * is never saved to another.
 */
export function RunNameEditor({
  runId,
  name,
  fallback,
  children,
  className = "",
}: RunNameEditorProps) {
  /** What the input holds; null while the title shows instead. */
  const [text, setText] = useState<string | null>(null);
  const [invalidMessage, setInvalidMessage] = useState<string | null>(null);
  const pencilRef = useRef<HTMLButtonElement>(null);
  const isSaving = useRunsStore((s) => s.renamingRunIds[runId] === true);
  const renameError = useRunsStore((s) =>
    s.renameError?.runId === runId ? s.renameError.message : null,
  );
  const renameRun = useRunsStore((s) => s.renameRun);
  const clearRenameError = useRunsStore((s) => s.clearRenameError);
  const current = runDisplayName({ name }, fallback);

  function open() {
    clearRenameError();
    setInvalidMessage(null);
    setText(current);
  }

  /** Shows the title again and puts the focus back on the pencil, which the input replaced. */
  function close() {
    flushSync(() => setText(null));
    pencilRef.current?.focus();
  }

  function cancel() {
    if (isSaving) {
      return;
    }

    clearRenameError();
    close();
  }

  async function save() {
    if (text === null || isSaving) {
      return;
    }

    const submission = runNameSubmission(text, current);

    if (submission.kind === "invalid") {
      setInvalidMessage(submission.message);
      return;
    }

    if (submission.kind === "unchanged") {
      cancel();
      return;
    }

    if (await renameRun(runId, submission.name)) {
      close();
    }
  }

  return (
    <div className={`flex min-w-0 items-center gap-1 ${className}`}>
      {text === null ? (
        <>
          {children}
          <button
            aria-label={`Rename ${current}`}
            className={iconButtonClassName}
            onClick={open}
            ref={pencilRef}
            title="Rename run"
            type="button"
          >
            <LuPencil size={13} aria-hidden="true" />
          </button>
        </>
      ) : (
        <RunNameForm
          error={invalidMessage ?? renameError}
          isSaving={isSaving}
          onCancel={cancel}
          onChange={(next) => {
            setInvalidMessage(null);
            setText(next);
          }}
          onSave={() => void save()}
          text={text}
        />
      )}
    </div>
  );
}
