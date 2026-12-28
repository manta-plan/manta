// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { createContext } from "react";

/** Whether a fieldset around a picker is disabled, which the picker cannot tell from the DOM. */
export const DisabledContext = createContext(false);
