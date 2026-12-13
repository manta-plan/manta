// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { useEffect, useState, type FormEvent } from "react";
import { LuCheck, LuPencil, LuX } from "react-icons/lu";
import { useRunsStore } from "../store/runs-store";

// How long a failed rename stays on screen.
const renameErrorVisibilityMs = 10_000;

type RunNameEditorProps = {
  runId: string;
  /** The name the run shows under: its own, or, while it has none, its playbook's. */
  displayName: string;
  /** The run's own name; null until it has been given one. */
  customName: string | null;
  editing: boolean;
  onEditingChange: (editing: boolean) => void;
  /** heading shows the name itself beside the button, for the run page's title bar;
   * inline shows the button alone, for a parent that shows the name itself. */
  variant: "heading" | "inline";
  className?: string;
};

const pencilButtonClassName =
  "text-surface-400 hover:text-surface-100 focus-visible:outline-accent-400 inline-flex size-6 shrink-0 items-center justify-center rounded outline-none focus-visible:outline-2 disabled:pointer-events-none disabled:opacity-50";

const editorButtonClassName =
  "text-surface-300 hover:bg-surface-700 focus-visible:outline-accent-400 inline-flex size-6 shrink-0 items-center justify-center rounded outline-none focus-visible:outline-2 disabled:pointer-events-none disabled:opacity-50";

/**
 * Renames a run in place. Not editing, it is the run's title (heading) or a pencil
 * button (inline). Editing, it is an input seeded with the run's own name, or its
 * playbook's while it has none, so the name can be edited from what is shown.
 */
export function RunNameEditor({
  runId,
  displayName,
  customName,
  editing,
  onEditingChange,
  variant,
  className = "",
}: RunNameEditorProps) {
  const renameRun = useRunsStore((s) => s.renameRun);
  const clearRenameError = useRunsStore((s) => s.clearRenameError);
  const isRenaming = useRunsStore((s) => s.renamingRunIds[runId] === true);
  // Another run's save that completes must not close the editor opened meanwhile.
  const isRenamingAnyRun = useRunsStore((s) => Object.keys(s.renamingRunIds).length > 0);
  const renameError = useRunsStore((s) =>
    s.renameError?.runId === runId ? s.renameError.message : null,
  );

  async function save(name: string) {
    if ((await renameRun(runId, name)) || name.trim() === customName) {
      onEditingChange(false);
    }
  }

  function cancel() {
    clearRenameError();
    onEditingChange(false);
  }

  if (!editing) {
    return (
      <>
        {variant === "heading" ? (
          <h1
            className="text-surface-50 min-w-0 truncate text-[13px] font-semibold"
            title={displayName}
          >
            {displayName}
          </h1>
        ) : null}
        <button
          aria-label={`Rename run ${displayName}`}
          className={`${pencilButtonClassName} ${variant === "inline" ? className : ""}`}
          disabled={isRenamingAnyRun}
          onClick={() => onEditingChange(true)}
          title="Rename run"
          type="button"
        >
          <LuPencil size={13} aria-hidden="true" />
        </button>
      </>
    );
  }

  return (
    <NameForm
      className={className}
      customName={customName}
      displayName={displayName}
      error={variant === "inline" ? renameError : null}
      isRenaming={isRenaming}
      onCancel={cancel}
      onSave={(name) => void save(name)}
    />
  );
}

function NameForm({
  className,
  customName,
  displayName,
  error,
  isRenaming,
  onCancel,
  onSave,
}: {
  className: string;
  customName: string | null;
  displayName: string;
  error: string | null;
  isRenaming: boolean;
  onCancel: () => void;
  onSave: (name: string) => void;
}) {
  const [draft, setDraft] = useState(customName ?? displayName);
  const trimmed = draft.trim();
  const isUnchanged = customName !== null && trimmed === customName;
  const canSave = !isRenaming && trimmed !== "" && !isUnchanged;

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (canSave) {
      onSave(trimmed);
    }
  }

  return (
    <form
      className={`flex min-w-0 flex-wrap items-center gap-1.5 ${className}`}
      onSubmit={handleSubmit}
    >
      <input
        aria-label="Run name"
        autoFocus
        className="border-surface-600 bg-surface-900 text-surface-50 focus:border-accent-500 h-7 min-w-0 flex-1 rounded border px-2 text-[13px] outline-none"
        maxLength={128}
        onChange={(event) => setDraft(event.target.value)}
        onFocus={(event) => event.target.select()}
        onKeyDown={(event) => {
          if (event.key === "Escape" && !isRenaming) {
            onCancel();
          }
        }}
        value={draft}
      />
      <button
        aria-label="Save run name"
        className={editorButtonClassName}
        disabled={!canSave}
        type="submit"
      >
        <LuCheck size={13} aria-hidden="true" />
      </button>
      <button
        aria-label="Cancel renaming"
        className={editorButtonClassName}
        disabled={isRenaming}
        onClick={onCancel}
        type="button"
      >
        <LuX size={13} aria-hidden="true" />
      </button>
      {error === null ? null : (
        <p className="w-full text-[12px] text-red-300" role="alert">
          {error}
        </p>
      )}
    </form>
  );
}

// Why the last rename failed, for a limited time. With `runId`, only for that run.
export function RenameRunError({ runId, className = "" }: { runId?: string; className?: string }) {
  const renameError = useRunsStore((s) => s.renameError);
  const clearRenameError = useRunsStore((s) => s.clearRenameError);

  useEffect(() => {
    if (renameError === null) {
      return;
    }

    const timer = setTimeout(clearRenameError, renameErrorVisibilityMs);

    return () => clearTimeout(timer);
  }, [renameError, clearRenameError]);

  if (renameError === null || (runId !== undefined && renameError.runId !== runId)) {
    return null;
  }

  return (
    <div className={`bg-red-500/10 text-[12px] text-red-300 ${className}`} role="alert">
      {renameError.message}
    </div>
  );
}
