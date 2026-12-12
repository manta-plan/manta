// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { showToast } from "../../utils/toasts";
import { useSessionUser } from "../auth/session";
import type { ProjectTab } from "../project/lib/project-route";
import { TOUR_PAGES, type TourPage } from "./tour-runner";

const SEEN_TOURS_STORAGE_PREFIX = "manta.seen-tours.";

function storageKey(userId: string) {
  return `${SEEN_TOURS_STORAGE_PREFIX}${userId}`;
}

function isTourPage(value: unknown): value is TourPage {
  return TOUR_PAGES.some((page) => page === value);
}

/** The pages whose first-use tour `userId` has had in this browser. */
export function seenTours(userId: string): TourPage[] {
  const raw = window.localStorage.getItem(storageKey(userId));
  const stored: unknown = raw === null ? [] : JSON.parse(raw);
  return Array.isArray(stored) ? stored.filter(isTourPage) : [];
}

export function markTourSeen(userId: string, page: TourPage) {
  try {
    const seen = seenTours(userId);
    if (!seen.includes(page)) {
      window.localStorage.setItem(storageKey(userId), JSON.stringify([...seen, page]));
    }
  } catch {
    showToast({
      title: "Could not save tour history",
      description: "This tour may appear again on your next visit.",
    });
  }
}

/** The first of `pages`, in order, whose first-use tour `userId` has not had yet. */
export function firstUnseenTour(userId: string, pages: readonly TourPage[]): TourPage | null {
  try {
    const seen = seenTours(userId);
    return pages.find((page) => !seen.includes(page)) ?? null;
  } catch {
    showToast({
      title: "Could not read tour history",
      description: "Use the tour button to start a tour.",
    });
    return null;
  }
}

/** A project page's welcome comes before the tour of the tab it opened on, each once per user. */
export function nextProjectFirstUseTour(
  userId: string,
  tab: ProjectTab,
): "project" | ProjectTab | null {
  const due = firstUnseenTour(userId, ["project", tab]);
  if (due === null) return null;
  return due === "project" ? "project" : tab;
}

/** The signed-in user that first-use tours are remembered for. */
export function useTourUserId(): string | null {
  const claims = useSessionUser()?.claims;
  return claims ? `${claims.iss}|${claims.sub}` : null;
}
