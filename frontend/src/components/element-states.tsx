// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import type { CSSProperties, ReactNode } from "react";
import { LuMapPinOff, LuRotateCw, LuTriangleAlert } from "react-icons/lu";
import { skeletonWidth } from "../features/project/lib/skeleton";

/** How far an element's data has got. */
export type LoadState =
  | { status: "loading" }
  | { status: "error"; error: string; retry: () => void }
  | { status: "ready"; isRefreshing: boolean };

// What an element's body shows while its data isn't there: a placeholder
// while it loads, the error with a way to try again, and a thin bar while
// newer data replaces what's on screen.

const SKELETON_BARS = [62, 88, 45, 74, 30, 56, 81, 40];

/** A grey pulsing block standing in for content; size it with `className`. */
export function SkeletonBlock({
  className = "",
  style,
}: {
  className?: string;
  style?: CSSProperties;
}) {
  return (
    <div
      aria-hidden
      style={style}
      className={`bg-surface-800 animate-pulse rounded ${className}`}
    />
  );
}

/** The same, on the sidebar's panels, whose background is the block's colour. */
export function SidebarSkeletonBlock({
  className = "",
  style,
}: {
  className?: string;
  style?: CSSProperties;
}) {
  return (
    <div
      aria-hidden
      style={style}
      className={`bg-surface-700 animate-pulse rounded ${className}`}
    />
  );
}

/** Sidebar list rows (on the sidebar's background) standing in for what's loading: a short bar per row, `indent` px in. */
export function SkeletonRows({
  count,
  indent = 12,
  height = 24,
  label = "Loading",
}: {
  count: number;
  indent?: number;
  height?: number;
  label?: string;
}) {
  return (
    <div role="status" aria-label={label}>
      {Array.from({ length: count }, (_, index) => (
        <div
          key={index}
          style={{ height, paddingLeft: indent }}
          className="flex items-center gap-1.5 pr-3"
        >
          <SidebarSkeletonBlock className="h-3 w-3 shrink-0 rounded-full" />
          <SidebarSkeletonBlock className="h-2.5" style={{ width: skeletonWidth(index) }} />
        </div>
      ))}
    </div>
  );
}

export function ElementSkeleton() {
  return (
    <div
      role="status"
      aria-label="Loading"
      className="absolute inset-0 flex items-end gap-3 px-2 pt-6 pb-4"
    >
      {SKELETON_BARS.map((height, index) => (
        <div
          key={index}
          className="bg-surface-800 flex-1 animate-pulse rounded-sm"
          style={{ height: `${height}%` }}
        />
      ))}
    </div>
  );
}

export function ElementError({ error, onRetry }: { error: string; onRetry: () => void }) {
  const outOfMemory =
    /(?:^|:)\s*Out of Memory Error:/im.test(error) ||
    /(?:^|:)\s*WebAssembly\.Memory\.grow\(\): Maximum memory size exceeded\b/im.test(error);
  return (
    <div
      role="alert"
      className="absolute inset-0 flex flex-col justify-center-safe gap-1 overflow-auto py-1 text-center wrap-anywhere"
    >
      <div className="flex shrink-0 flex-wrap items-center justify-center gap-x-3 gap-y-1">
        <div className="text-surface-200 flex items-center gap-1.5 text-[12px] font-medium">
          <LuTriangleAlert size={16} className="text-warn-500 shrink-0" />
          {outOfMemory ? "Not enough memory to load this element." : "Couldn't load this element"}
        </div>
        <button
          type="button"
          onClick={onRetry}
          className="border-surface-600 bg-surface-800 text-surface-200 hover:bg-surface-700 focus-visible:border-accent-500 flex min-h-7 items-center gap-1.5 rounded border px-2 text-[12px] font-medium outline-none"
        >
          <LuRotateCw size={12} />
          Try again
        </button>
      </div>
      {!outOfMemory && (
        <div className="text-surface-400 max-w-md shrink-0 self-center text-[11px] whitespace-pre-wrap">
          {error}
        </div>
      )}
    </div>
  );
}

/** Along its positioned parent's top edge, or `bottom` (under a header). */
export function RefreshBar({ edge = "top" }: { edge?: "top" | "bottom" }) {
  return (
    <div
      role="status"
      aria-label="Updating"
      className={`bg-accent-500/70 pointer-events-none absolute inset-x-0 z-10 h-0.5 animate-pulse ${edge === "top" ? "top-0" : "-bottom-px"}`}
    />
  );
}

export function ElementMessage({ children }: { children: string }) {
  return (
    <div className="text-surface-400 absolute inset-0 flex items-center justify-center px-6 text-center text-[12px]">
      {children}
    </div>
  );
}

/** In place of a map that would have nothing on it: no basemap, a plain reason. */
export function ElementNoMap({ reason, hint }: { reason: string; hint?: string }) {
  return (
    <div
      role="status"
      data-settled=""
      className="bg-surface-900 absolute inset-0 flex flex-col items-center justify-center gap-2 px-6 text-center"
    >
      <LuMapPinOff size={20} className="text-surface-400" />
      <div className="text-surface-200 text-[12px] font-medium">{reason}</div>
      {hint && <div className="text-surface-400 max-w-80 text-[11px] leading-4">{hint}</div>}
    </div>
  );
}

/** The body for a load state: the children once ready, with the bar while refreshing. */
export function ElementBody({ state, children }: { state?: LoadState; children: ReactNode }) {
  if (state?.status === "loading") return <ElementSkeleton />;
  if (state?.status === "error") return <ElementError error={state.error} onRetry={state.retry} />;
  return (
    <>
      {children}
      {state?.status === "ready" && state.isRefreshing && <RefreshBar />}
    </>
  );
}

/** A few short lines standing in for small text: a list of columns, some counts. */
export function LinesSkeleton({
  lines = 4,
  label = "Loading",
}: {
  lines?: number;
  label?: string;
}) {
  return (
    <div role="status" aria-label={label} className="flex flex-col gap-2 py-1">
      {Array.from({ length: lines }, (_, index) => (
        <SkeletonBlock key={index} className="h-3" style={{ width: skeletonWidth(index) }} />
      ))}
    </div>
  );
}

/** A table's rows standing in for a preview: a header, then `rows` rows of `columns` cells. */
export function TableSkeleton({
  rows = 8,
  columns = 5,
  label = "Loading",
}: {
  rows?: number;
  columns?: number;
  label?: string;
}) {
  return (
    <div
      role="status"
      aria-label={label}
      className="border-surface-700 overflow-hidden rounded border"
    >
      {Array.from({ length: rows + 1 }, (_, row) => (
        <div
          key={row}
          className={`flex gap-3 px-2 py-1.5 ${row === 0 ? "border-surface-600 bg-surface-800 border-b" : "border-surface-700/60 border-b last:border-0"}`}
        >
          {Array.from({ length: columns }, (_, column) => (
            <SkeletonBlock
              key={column}
              className={`h-3 flex-1 ${row === 0 ? "bg-surface-700" : ""}`}
              style={{ maxWidth: `${55 + ((row * 7 + column * 13) % 40)}%` }}
            />
          ))}
        </div>
      ))}
    </div>
  );
}

/** A page of elements while it loads: its header, then `cards` element cards. */
export function PageSkeleton({ cards = 2, label = "Loading" }: { cards?: number; label?: string }) {
  return (
    <div
      role="status"
      aria-label={label}
      className="bg-surface-900 flex h-full flex-col gap-3 overflow-hidden p-4"
    >
      <div className="flex flex-col gap-1.5 pb-1">
        <SkeletonBlock className="h-4 w-48" />
        <SkeletonBlock className="h-3 w-80" />
      </div>
      {Array.from({ length: cards }, (_, index) => (
        <div
          key={index}
          className="border-surface-700 bg-surface-900 flex h-72 shrink-0 flex-col rounded border p-3"
        >
          <SkeletonBlock className="h-3.5 w-56" />
          <SkeletonBlock className="mt-1.5 h-3 w-72" />
          <div className="relative mt-2 flex-1">
            <ElementSkeleton />
          </div>
        </div>
      ))}
    </div>
  );
}
