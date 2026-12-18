// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import type { TourAction } from "../../tours/tour-runner";
import { useProjectStore, type ProjectState } from "../store/project-store";

/** `check` holds on the project store: tested as the step opens and on every change. */
export function storeHolds(check: (state: ProjectState) => boolean): TourAction {
  return (done) => {
    if (check(useProjectStore.getState())) {
      done();
      return () => {};
    }
    return useProjectStore.subscribe((state) => {
      if (check(state)) done();
    });
  };
}

/** `count` on the project store grows past what it is as the step opens. */
export function storeGrows(count: (state: ProjectState) => number): TourAction {
  return (done) => {
    const before = count(useProjectStore.getState());
    return useProjectStore.subscribe((state) => {
      if (count(state) > before) done();
    });
  };
}
