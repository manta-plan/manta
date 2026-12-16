// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

/** The PyPSA types that enter their bus as sign × p. */
export const ONE_PORTS = "'Generator', 'StorageUnit', 'Store', 'Load'";

/** The `sign` of one-port entity row `e`: PyPSA's `sign` (1e-3 for shedding generators rated in kW), else -1 for loads and 1 for the rest. */
export const oneportSign = (e: string) =>
  `coalesce(${e}.sign, CASE WHEN ${e}.ctype = 'Load' THEN -1 ELSE 1 END)`;

/** What power `p` of entity row `e` (with `ctype` and `sign`) injects into its bus, as PyPSA counts it: one-ports as sign × p, every port of other components as −p. */
export const injection = (e: string, p: string) =>
  `CASE WHEN ${e}.ctype IN (${ONE_PORTS}) THEN ${oneportSign(e)} * ${p} ELSE -${p} END`;
