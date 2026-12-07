// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { describe, expect, it } from "vitest";
import { DEFAULT_STORE, pickStore } from "./default-store";
import type { StoreSummary } from "./record-server/api";

const store = (name: string) => ({ name }) as StoreSummary;

describe("pickStore", () => {
    const stores = ["BEL-pre-aggregated", DEFAULT_STORE, "ac-dc-meshed"].map(store);

    it("opens the store the project names", () => {
        expect(pickStore(stores, "ac-dc-meshed")).toBe("ac-dc-meshed");
    });

    it("opens the default store when the project names none", () => {
        expect(pickStore(stores, null)).toBe(DEFAULT_STORE);
    });

    it("opens the default store when the named store no longer exists", () => {
        expect(pickStore(stores, "gone")).toBe(DEFAULT_STORE);
    });

    it("opens the first store when there is no default store", () => {
        expect(pickStore([store("BEL-pre-aggregated"), store("ac-dc-meshed")], null)).toBe(
            "BEL-pre-aggregated",
        );
    });

    it("opens nothing when the project has no store", () => {
        expect(pickStore([], null)).toBeUndefined();
    });
});
