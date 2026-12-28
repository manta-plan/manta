// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import type { DataRecordChoice } from "./types";

// The bucket the backend stores projects in (S3_BUCKET in its env). Set VITE_S3_BUCKET
// when the backend uses another one.
const storageBucket: string = import.meta.env.VITE_S3_BUCKET ?? "manta";

/** The project and the revision that a run starts from, as the backend takes them. */
export function toRecordRequest(projectId: string, { name, revision_uuid }: DataRecordChoice) {
  return {
    project_uuid: projectId,
    data_record: { store_url: `s3://${storageBucket}/${projectId}/${name}`, revision_uuid },
  };
}
