// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

/// <reference types="vite/client" />

/** Short git commit of the build, injected by vite.config.ts. */
declare const __APP_VERSION__: string;

/** ISO 8601 date of that commit, or "" when unknown; injected by vite.config.ts. */
declare const __APP_COMMIT_DATE__: string;
