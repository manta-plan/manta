// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { useEffect, useRef, useState } from "react";
import type { ReactElement, RefObject } from "react";

export interface OnThisPageSection {
  id: string;
  title: string;
}

/** Distance in pixels below the scroll root's top at which a heading counts as reached; matches `scroll-mt-8`. */
export const HEADING_OFFSET = 32;

const itemBase = "-ml-px block border-l py-1 pl-3 text-[12px]";
const itemIdle = `${itemBase} border-transparent text-surface-300 hover:border-surface-400 hover:text-surface-50`;
const itemCurrent = `${itemBase} border-surface-50 text-surface-50 font-medium`;

/** The top of each section's heading, with a missing heading placed below everything so it is never current. */
function headingTops(sections: OnThisPageSection[]): number[] {
  return sections.map(
    ({ id }) => document.getElementById(id)?.getBoundingClientRect().top ?? Infinity,
  );
}

/**
 * The index of the last heading whose top is at most `offset` (within a pixel, for rounding)
 * below `rootTop`, or 0 when no heading has reached it yet, so the first section is current
 * before the first heading.
 */
function currentSection(tops: number[], rootTop: number, offset: number): number {
  let current = 0;
  tops.forEach((top, index) => {
    if (top - rootTop <= offset + 1) current = index;
  });
  return current;
}

/** Whether `root` is scrolled to its end, where the last sections can no longer reach its top. */
function isAtBottom(root: HTMLElement): boolean {
  return root.scrollTop + root.clientHeight >= root.scrollHeight - 1;
}

/** Whether the heading of section `id` is inside the visible part of `root`. */
function isHeadingVisible(id: string, root: HTMLElement): boolean {
  const heading = document.getElementById(id);
  if (heading === null) return false;
  const { top, bottom } = root.getBoundingClientRect();
  const headingTop = heading.getBoundingClientRect().top;
  return headingTop >= top && headingTop < bottom;
}

/**
 * The section to mark as current. At the end of the scroll, the sections below the last one
 * that reached the top are all on screen: the clicked one wins if visible, else the last.
 */
function pickCurrent(
  sections: OnThisPageSection[],
  root: HTMLElement,
  clickedId: string | null,
): string {
  if (isAtBottom(root)) {
    return clickedId !== null && isHeadingVisible(clickedId, root)
      ? clickedId
      : sections[sections.length - 1].id;
  }
  const index = currentSection(
    headingTops(sections),
    root.getBoundingClientRect().top,
    HEADING_OFFSET,
  );
  return sections[index].id;
}

/** The sections' links, with the section at the top of `scrollRootRef` marked as the current one. */
export function OnThisPage({
  sections,
  scrollRootRef,
}: {
  sections: OnThisPageSection[];
  scrollRootRef: RefObject<HTMLElement | null>;
}): ReactElement | null {
  const [currentId, setCurrentId] = useState<string | null>(null);
  const clickedIdRef = useRef<string | null>(null);

  useEffect(() => {
    const root = scrollRootRef.current;
    if (root === null || sections.length === 0) return;
    let frame = 0;
    const update = () => {
      frame = 0;
      setCurrentId(pickCurrent(sections, root, clickedIdRef.current));
    };
    const onScroll = () => {
      if (frame === 0) frame = requestAnimationFrame(update);
    };
    const forgetClick = () => {
      clickedIdRef.current = null;
    };
    const userScrolls = ["wheel", "touchstart", "keydown"] as const;
    update();
    root.addEventListener("scroll", onScroll, { passive: true });
    for (const type of userScrolls) root.addEventListener(type, forgetClick, { passive: true });
    return () => {
      root.removeEventListener("scroll", onScroll);
      for (const type of userScrolls) root.removeEventListener(type, forgetClick);
      cancelAnimationFrame(frame);
    };
  }, [sections, scrollRootRef]);

  if (sections.length === 0) return null;
  const current = sections.some(({ id }) => id === currentId) ? currentId : sections[0].id;

  return (
    <nav aria-label="On this page" className="mb-8 lg:sticky lg:top-8 lg:mb-0 lg:self-start">
      <p className="text-surface-400 mb-3 text-[11px] font-semibold tracking-wide uppercase">
        On this page
      </p>
      <ul className="border-surface-700 border-l">
        {sections.map(({ id, title }) => (
          <li key={id}>
            <a
              href={`#${id}`}
              className={id === current ? itemCurrent : itemIdle}
              aria-current={id === current ? "location" : undefined}
              onClick={() => {
                clickedIdRef.current = id;
                setCurrentId(id);
              }}
            >
              {title}
            </a>
          </li>
        ))}
      </ul>
    </nav>
  );
}
