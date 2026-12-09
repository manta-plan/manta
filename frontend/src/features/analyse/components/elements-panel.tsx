// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { useState, type ReactNode } from "react";
import type { IconType } from "react-icons";
import {
  LuChevronDown,
  LuChevronRight,
  LuFolder,
  LuListFilter,
  LuPlus,
  LuShare2,
  LuSlidersHorizontal,
  LuStickyNote,
  LuTrash2,
} from "react-icons/lu";
import { blankCustomItem } from "../lib/blank-inspection";
import { setLibraryDragging, startLibraryDrag, type LibraryRef } from "../lib/library-drag";
import { useAddElement } from "../lib/use-add-element";
import {
  LIBRARY_FOLDERS,
  itemOfSaved,
  libraryItem,
  type SavedElement,
} from "../lib/element-library";
import { newFilterItem, newNoteItem, type ElementSetItem } from "../lib/element-sets";
import { ImportElementDialog, ShareElementDialog } from "./element-share-dialogs";
import { useProjectStore } from "../../project/store/project-store";
import { useElementsTarget } from "../lib/use-elements-target";

function ActionCard({
  icon: Icon,
  title,
  hint,
  disabled,
  onClick,
  tourId,
}: {
  icon: IconType;
  title: string;
  hint: string;
  disabled: boolean;
  onClick: () => void;
  tourId?: string;
}) {
  return (
    <button
      type="button"
      data-tour={tourId}
      disabled={disabled}
      onClick={onClick}
      title={hint}
      aria-label={`${title}: ${hint}`}
      className="border-surface-600 bg-surface-900 hover:border-accent-500 focus-visible:border-accent-500 disabled:hover:border-surface-600 flex min-w-0 flex-col items-center gap-1 rounded border px-1 py-2 outline-none disabled:cursor-default disabled:opacity-50"
    >
      <Icon size={16} className="text-accent-400 shrink-0" />
      <span className="text-surface-100 max-w-full truncate text-[11px] font-medium">{title}</span>
    </button>
  );
}

function Folder({
  name,
  count,
  defaultOpen = false,
  children,
}: {
  name: string;
  count: number;
  defaultOpen?: boolean;
  children: ReactNode;
}) {
  const [isOpen, setOpen] = useState(defaultOpen);
  const Chevron = isOpen ? LuChevronDown : LuChevronRight;
  return (
    <div>
      <button
        type="button"
        aria-expanded={isOpen}
        onClick={() => setOpen((open) => !open)}
        className="text-surface-200 hover:bg-surface-700/60 focus-visible:bg-surface-700/60 flex w-full items-center gap-1.5 px-3 py-1.5 text-left text-[12px] font-medium outline-none"
      >
        <Chevron size={12} className="text-surface-400 shrink-0" />
        <LuFolder size={13} className="text-surface-400 shrink-0" />
        <span className="min-w-0 flex-1 truncate">{name}</span>
        <span className="text-surface-500 text-[11px] font-normal">{count}</span>
      </button>
      {isOpen && <div>{children}</div>}
    </div>
  );
}

function LibraryRow({
  title,
  hint,
  disabled,
  dragRef,
  onAdd,
  onDelete,
  onShare,
}: {
  title: string;
  hint: string;
  disabled: boolean;
  /** What a drag of this row carries onto the dashboard. */
  dragRef: LibraryRef;
  onAdd: () => void;
  onDelete?: () => void;
  onShare?: () => void;
}) {
  return (
    <div className="group relative">
      <button
        type="button"
        disabled={disabled}
        aria-label={`Add ${title}`}
        draggable={!disabled}
        onDragStart={(event) => startLibraryDrag(event, dragRef)}
        onDragEnd={() => setLibraryDragging(false)}
        onClick={onAdd}
        className="hover:bg-surface-700/60 focus-visible:bg-surface-700/60 flex w-full items-center gap-2 py-1.5 pr-3 pl-9 text-left outline-none disabled:cursor-default disabled:opacity-50 disabled:hover:bg-transparent"
      >
        <span className="min-w-0 flex-1">
          <span className="text-surface-100 block truncate text-[12px]">{title}</span>
          <span className="text-surface-400 block truncate text-[11px]">{hint}</span>
        </span>
        {!disabled && (
          <LuPlus
            size={13}
            className="text-surface-400 shrink-0 opacity-0 group-focus-within:opacity-100 group-hover:opacity-100"
          />
        )}
      </button>
      {onShare && (
        <button
          type="button"
          aria-label={`Share ${title}`}
          title="Share"
          onClick={onShare}
          className="text-surface-400 hover:bg-surface-600 hover:text-surface-50 absolute top-1/2 right-[52px] flex h-6 w-6 -translate-y-1/2 items-center justify-center rounded opacity-0 outline-none group-focus-within:opacity-100 group-hover:opacity-100"
        >
          <LuShare2 size={12} />
        </button>
      )}
      {onDelete && (
        <button
          type="button"
          aria-label={`Remove ${title} from My elements`}
          title="Remove from My elements"
          onClick={onDelete}
          className="text-surface-400 hover:bg-surface-600 hover:text-danger-400 absolute top-1/2 right-7 flex h-6 w-6 -translate-y-1/2 items-center justify-center rounded opacity-0 outline-none group-focus-within:opacity-100 group-hover:opacity-100"
        >
          <LuTrash2 size={12} />
        </button>
      )}
    </div>
  );
}

const savedHint = (saved: SavedElement) =>
  saved.item.kind === "preset" ? "Built-in chart" : "Custom chart";

// Where elements come from: a new one, a note or a filter, the built-in
// library, and the elements the user saved. A click adds to the open tab.
export function ElementsPanel() {
  const addElement = useAddElement();
  const { tabLabel, insertBefore, isFrozen } = useElementsTarget();
  const myElements = useProjectStore((s) => s.myElements);
  const removeMyElement = useProjectStore((s) => s.removeMyElement);
  const setInsertTarget = useProjectStore((s) => s.setInsertTarget);
  const importMyElement = useProjectStore((s) => s.importMyElement);
  const [sharing, setSharing] = useState<SavedElement | null>(null);
  const [isImporting, setImporting] = useState(false);
  const isDisabled = tabLabel === null;
  const add = (item: ElementSetItem | null) => {
    if (item) addElement(item);
  };

  return (
    <div className="h-full overflow-y-auto pb-2">
      {isDisabled && (
        <div className="text-surface-400 px-3 pt-2 text-[11px] leading-4">
          {isFrozen
            ? "A frozen dashboard keeps the elements it was frozen with. Duplicate it as a live dashboard to add more."
            : "Open a dashboard to add elements to it."}
        </div>
      )}
      {insertBefore && (
        <div className="border-accent-500/40 bg-accent-600/10 text-surface-200 mx-3 mt-2 flex items-center gap-2 rounded border px-2 py-1 text-[11px]">
          <span className="min-w-0 flex-1 truncate">Adds before “{insertBefore}”</span>
          <button
            type="button"
            onClick={() => setInsertTarget(null)}
            className="text-accent-300 hover:text-accent-200 shrink-0 outline-none focus-visible:underline"
          >
            Cancel
          </button>
        </div>
      )}
      <div className="grid grid-cols-3 gap-1.5 px-3 py-2">
        <ActionCard
          icon={LuSlidersHorizontal}
          title="New chart"
          hint="Build your own, with the builder or SQL"
          disabled={isDisabled}
          tourId="new-element-action"
          onClick={() => add(blankCustomItem())}
        />
        <ActionCard
          icon={LuStickyNote}
          title="New note"
          hint="Markdown text on the dashboard"
          disabled={isDisabled}
          onClick={() => add(newNoteItem())}
        />
        <ActionCard
          icon={LuListFilter}
          title="New filter"
          hint="Dropdown, multi-select or slider that visitors use to filter this tab"
          disabled={isDisabled}
          onClick={() => add(newFilterItem())}
        />
      </div>
      <div className="text-surface-500 flex items-center px-3 pt-1 pb-1 text-[10px] font-medium tracking-wide uppercase">
        <span className="flex-1">Library</span>
        <button
          type="button"
          onClick={() => setImporting(true)}
          className="text-accent-300 hover:text-accent-200 text-[11px] font-normal tracking-normal normal-case outline-none focus-visible:underline"
        >
          Import
        </button>
      </div>
      {LIBRARY_FOLDERS.map((folder) => (
        <Folder key={folder.id} name={folder.name} count={folder.entries.length}>
          {folder.entries.map((entry) => (
            <LibraryRow
              key={entry.id}
              title={entry.title}
              hint={entry.hint}
              disabled={isDisabled || !entry.elementId}
              dragRef={{ source: "library", id: entry.id }}
              onAdd={() => add(libraryItem(entry))}
            />
          ))}
        </Folder>
      ))}
      <Folder name="My elements" count={myElements.length} defaultOpen>
        {myElements.map((saved) => (
          <LibraryRow
            key={saved.id}
            title={saved.title}
            hint={savedHint(saved)}
            disabled={isDisabled}
            dragRef={{ source: "saved", id: saved.id }}
            onAdd={() => add(itemOfSaved(saved))}
            onDelete={() => removeMyElement(saved.id)}
            onShare={saved.item.kind === "custom" ? () => setSharing(saved) : undefined}
          />
        ))}
        {myElements.length === 0 && (
          <div className="text-surface-400 py-1.5 pr-3 pl-9 text-[11px] leading-4">
            Nothing saved yet. Use the bookmark in an element’s header to save it here.
          </div>
        )}
      </Folder>
      {sharing?.item.kind === "custom" && (
        <ShareElementDialog
          item={sharing.item}
          title={sharing.title}
          open
          onOpenChange={(open) => !open && setSharing(null)}
        />
      )}
      <ImportElementDialog
        open={isImporting}
        onOpenChange={setImporting}
        onImport={importMyElement}
      />
    </div>
  );
}
