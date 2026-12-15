// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { DialogSupportActions } from "../../../components/dialog-support-actions";
import { useContext, useMemo, useState, type ReactNode } from "react";
import { Dialog } from "@base-ui/react/dialog";
import { SkeletonRows } from "../../../components/element-states";
import { LuDatabase, LuSquareFunction, LuTable2, LuX } from "react-icons/lu";
import { computedPageId, rawPageId } from "../lib/data-pages";
import { DataWorkspace } from "./data-workspace";
import { useResultSelection } from "../lib/inspect-result-selection";
import { resolveShownResult } from "../lib/shown-result";
import { ResultContext } from "../lib/result-comparison";
import { loadAttributeTypes } from "../lib/record-result-source";
import { recordResults } from "../../project/lib/record-results";
import { BUILT_IN_QUERIES, isAvailable } from "../lib/result-queries";
import { useResultRead } from "../lib/use-result-data";
import { useProjectStore } from "../../project/store/project-store";
import { RecordSearchBox } from "../../level/tree/record-search";

// The table registry, opened from the custom element's SQL editor as a large dialog: a list of
// the tables we compute from a result (Computed), then the result's own tables as the record
// stores them (Raw), grouped by the component types that have them, and beside it the page of the
// table picked. Raw tables are for browsing; elements read computed ones.

const NO_TYPES = new Map<string, string[]>();
const NO_ATTRIBUTES = new Set<string>();

function GroupLabel({ children, action }: { children: string; action?: ReactNode }) {
  return (
    <div className="flex items-center gap-2 px-3 pt-2.5 pb-1">
      <span className="text-surface-500 text-[10px] font-medium tracking-wide uppercase">
        {children}
      </span>
      {action && <span className="ml-auto">{action}</span>}
    </div>
  );
}

function Row({
  pageId,
  icon: Icon,
  name,
  detail,
  indent = false,
  selected,
  onSelect,
}: {
  pageId: string;
  icon: typeof LuDatabase;
  name: string;
  detail?: string;
  indent?: boolean;
  selected: string | null;
  onSelect: (pageId: string) => void;
}) {
  const isSelected = selected === pageId;
  return (
    <button
      type="button"
      aria-current={isSelected ? "page" : undefined}
      onClick={() => onSelect(pageId)}
      className={`flex w-full items-center gap-2 py-1.5 pr-3 text-left text-[12px] outline-none ${indent ? "pl-6" : "pl-3"} ${isSelected ? "bg-accent-600/25" : "hover:bg-surface-700/60"}`}
    >
      <Icon
        size={13}
        className={`shrink-0 ${isSelected ? "text-accent-400" : "text-surface-400"}`}
      />
      <span
        className={`min-w-0 truncate ${detail ? "text-surface-50 max-w-[55%] shrink-0 font-medium" : "text-surface-100 font-mono text-[11px]"}`}
      >
        {name}
      </span>
      {detail && (
        <>
          <span aria-hidden className="bg-surface-600 h-3 w-px shrink-0" />
          <code className="text-surface-400 min-w-0 truncate font-mono text-[11px]">{detail}</code>
        </>
      )}
    </button>
  );
}

const matches = (text: string, term: string) =>
  term
    .toLowerCase()
    .split(/\s+/)
    .filter(Boolean)
    .every((word) => text.toLowerCase().includes(word));

/** The result the registry shows: the widget's, else the page's selection. */
function useShownResult() {
  const info = useProjectStore((s) => s.record?.info ?? null);
  const selection = useResultSelection();
  const elementResultId = useContext(ResultContext);
  const results = useMemo(() => (info ? recordResults(info) : []), [info]);
  const result =
    results.length > 0
      ? resolveShownResult({ results, periods: [], tables: [] }, elementResultId, selection)
      : null;
  return { info, result };
}

/** The computed tables the shown result can answer; one reading a raw table the result lacks is left out. */
function useComputedQueries() {
  const { result } = useShownResult();
  const declared = useResultRead("declared-attributes", result, [], (handle) =>
    handle.declaredAttributes(),
  ).data;
  return BUILT_IN_QUERIES.filter((query) => isAvailable(query, declared ?? NO_ATTRIBUTES));
}

/** The shown result's attributes by component type: its own results, and with `withInputs` the inputs it was solved from. */
function useRawGroups(withInputs: boolean): {
  groups: [string, string[]][];
  loading: boolean;
} {
  const { info, result } = useShownResult();
  const revision = info?.revisions.find((item) => item.name === result?.id) ?? null;
  // Which component types have each attribute, through the record cache (SWR); without it, everything groups under Other.
  const typesRead = useResultRead("attribute-types", result, [], loadAttributeTypes);
  const types = typesRead.data ?? (typesRead.error !== undefined ? NO_TYPES : null);
  const groups = useMemo(() => {
    if (!revision) return [];
    const own = new Set(revision.results);
    const attributes = withInputs
      ? [...new Set([...revision.results, ...(info?.views.attributes ?? [])])]
      : [...own];
    const byType = new Map<string, string[]>();
    for (const attribute of attributes) {
      const ctypes = types?.get(attribute) ?? [];
      for (const ctype of ctypes.length > 0 ? ctypes : ["Other"])
        byType.set(ctype, [...(byType.get(ctype) ?? []), attribute]);
    }
    return [...byType.entries()]
      .map(([ctype, names]): [string, string[]] => [
        ctype,
        names.sort((a, b) => a.localeCompare(b)),
      ])
      .sort(([a], [b]) => (a === "Other" ? 1 : b === "Other" ? -1 : a.localeCompare(b)));
  }, [revision, info, withInputs, types]);
  return { groups, loading: result !== null && types === null };
}

function TableList({
  selected,
  onSelect,
}: {
  selected: string | null;
  onSelect: (pageId: string) => void;
}) {
  const [term, setTerm] = useState("");
  const [withInputs, setWithInputs] = useState(true);
  const find = term;
  const computed = useComputedQueries().filter((query) =>
    matches(`${query.name} ${query.label} ${query.description}`, find),
  );
  const { groups, loading } = useRawGroups(withInputs);
  const raw = groups
    .map(([ctype, names]): [string, string[]] => [
      ctype,
      names.filter((name) => matches(`${name} ${ctype}`, find)),
    ])
    .filter(([, names]) => names.length > 0);

  return (
    <div className="flex h-full flex-col">
      <RecordSearchBox term={term} onChange={setTerm} placeholder="Find a table" autoFocus />
      <div className="min-h-0 flex-1 overflow-y-auto pb-1">
        {computed.length > 0 && <GroupLabel>Computed</GroupLabel>}
        {computed.map((query) => (
          <Row
            key={query.name}
            pageId={computedPageId(query.name)}
            icon={LuSquareFunction}
            name={query.label}
            detail={query.name}
            selected={selected}
            onSelect={onSelect}
          />
        ))}
        <GroupLabel
          action={
            <button
              type="button"
              aria-pressed={withInputs}
              onClick={() => setWithInputs((on) => !on)}
              title={
                withInputs
                  ? "Show only what the solve produced"
                  : "Also show the inputs the result was solved from"
              }
              className={`text-[10px] font-medium outline-none ${withInputs ? "text-accent-400" : "text-surface-400 hover:text-surface-100"}`}
            >
              {withInputs ? "With inputs" : "Results only"}
            </button>
          }
        >
          Raw
        </GroupLabel>
        {loading && <SkeletonRows count={6} indent={24} label="Loading the result's tables" />}
        {raw.map(([ctype, names]) => (
          <div key={ctype}>
            <div className="text-surface-300 px-3 pt-1.5 pb-0.5 text-[11px] font-medium">
              {ctype}
            </div>
            {names.map((name) => (
              <Row
                key={`${ctype}/${name}`}
                pageId={rawPageId(name)}
                icon={LuTable2}
                name={name}
                indent
                selected={selected}
                onSelect={onSelect}
              />
            ))}
          </div>
        ))}
        {find && computed.length === 0 && raw.length === 0 && (
          <div className="text-surface-400 px-3 py-2 text-[12px] leading-5">
            No tables match “{find.trim()}”.
          </div>
        )}
      </div>
    </div>
  );
}

/** The button above the SQL box, and the large dialog it opens, with room around it to click the backdrop and close. A table opens beside the list, so the element editor stays where it is. */
export function TableRegistryDialog() {
  const [open, setOpen] = useState(false);
  const [selected, setSelected] = useState<string | null>(null);
  return (
    <Dialog.Root open={open} onOpenChange={setOpen}>
      <Dialog.Trigger className="border-surface-600 text-surface-200 hover:bg-surface-700 flex h-7 w-full items-center justify-center gap-1.5 rounded border px-2.5 text-[12px] font-medium outline-none">
        <LuDatabase size={12} />
        Table registry
      </Dialog.Trigger>
      <Dialog.Portal>
        <Dialog.Backdrop className="fixed inset-0 z-50 bg-black/50 transition-opacity duration-200 data-[ending-style]:opacity-0 data-[starting-style]:opacity-0" />
        <Dialog.Popup className="border-surface-600 bg-surface-900 fixed inset-6 z-50 flex flex-col overflow-hidden rounded-lg border shadow-2xl shadow-black/50 transition-[opacity,transform] duration-200 outline-none data-[ending-style]:scale-95 data-[ending-style]:opacity-0 data-[starting-style]:scale-95 data-[starting-style]:opacity-0">
          <div className="border-surface-600 bg-surface-800 flex shrink-0 items-center gap-3 border-b px-4 py-2.5">
            <LuDatabase size={14} className="text-surface-400 shrink-0" />
            <Dialog.Title className="text-surface-50 text-[14px] font-semibold">
              Table registry
            </Dialog.Title>
            <Dialog.Description className="text-surface-400 min-w-0 truncate text-[11px]">
              Computed tables are ours, built from each solved result; elements read these. Raw
              tables are the result as the record stores it, to browse.
            </Dialog.Description>
            <DialogSupportActions />
            <Dialog.Close
              aria-label="Close"
              className="text-surface-400 hover:text-surface-100 ml-auto shrink-0 rounded outline-none"
            >
              <LuX size={16} />
            </Dialog.Close>
          </div>
          <div className="flex min-h-0 flex-1">
            <aside
              aria-label="Tables"
              className="border-surface-600 bg-surface-800 w-[340px] shrink-0 border-r"
            >
              <TableList selected={selected} onSelect={setSelected} />
            </aside>
            <main className="min-w-0 flex-1">
              {selected ? (
                <DataWorkspace pageId={selected} onOpenPage={setSelected} />
              ) : (
                <div className="flex h-full flex-col items-center justify-center gap-1 px-6 text-center">
                  <div className="text-surface-100 text-[13px] font-medium">Pick a table</div>
                  <div className="text-surface-400 max-w-md text-[12px]">
                    Its SQL, columns and a preview of the shown result appear here.
                  </div>
                </div>
              )}
            </main>
          </div>
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
