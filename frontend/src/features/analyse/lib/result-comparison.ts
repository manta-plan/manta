// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { createContext } from "react";

/** The id of the result a widget draws (a revision name); every page sets it. */
export const ResultContext = createContext<string>("");
