// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

/** The answer of the backend, when it is not a successful one. */
export class ApiError extends Error {
  readonly status: number;
  /** Seconds the server asks to wait before trying again (`Retry-After`), when it says so. */
  readonly retryAfterSeconds: number | null;
  /** The server's own name for the failure (`detail.code`), when it gives one. */
  readonly code: string | null;

  constructor(
    status: number,
    message: string,
    retryAfterSeconds: number | null = null,
    code: string | null = null,
  ) {
    super(message);
    this.status = status;
    this.retryAfterSeconds = retryAfterSeconds;
    this.code = code;
  }
}
