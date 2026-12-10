// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

const CEILING = 92;
const EASE = 0.06;

/** The percent a wait of unknown length shows after `ticks`: it slows down and never reaches CEILING. */
export function easedProgress(ticks: number): number {
  return CEILING * (1 - (1 - EASE) ** ticks);
}
