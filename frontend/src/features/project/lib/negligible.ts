// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

/** Below this size an amount reads as nothing: solver noise, not a quantity. */
export const NEGLIGIBLE = 0.001;

/** How a nonzero amount below NEGLIGIBLE prints. */
export const NEGLIGIBLE_TEXT = "≈0";
