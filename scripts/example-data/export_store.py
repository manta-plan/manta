# SPDX-FileCopyrightText: Manta contributors
#
# SPDX-License-Identifier: Apache-2.0

"""Write a project's datarecord store as a tar on stdout: `store.json` and the
layers of the given revisions and all their ancestors.

Run inside a deployed backend container:

    gcp-ssh.sh 'sudo docker exec -i -w /app/backend manta-backend-1 \
        uv run --no-sync python - <project uuid> <store> <revision>...' \
        < scripts/example-data/export_store.py > store.tar
"""

import io
import json
import sys
import tarfile

from manta.config.s3_config import get_s3_client, s3_bucket_name

project, store, *revisions = sys.argv[1:]
client = get_s3_client()
bucket = s3_bucket_name()
prefix = f"{project}/{store}/"


def read(key: str) -> bytes:
    return client.get_object(Bucket=bucket, Key=prefix + key)["Body"].read()


def lineage(revision: str) -> list[str]:
    parent = json.loads(read(f"layers/{revision}/manifest.json"))["parent"]
    return [revision, *(lineage(parent) if parent else [])]


layers = {ancestor for revision in revisions for ancestor in lineage(revision)}
references = json.loads(read("store.json"))["references"]
dangling = {
    name: ref["revision"] for name, ref in references.items() if ref["revision"] not in layers
}
if dangling:
    sys.exit(f"store.json references revisions the export leaves out: {dangling}. Pass them too.")
keys = ["store.json"] + [
    obj["Key"].removeprefix(prefix)
    for layer in sorted(layers)
    for page in client.get_paginator("list_objects_v2").paginate(
        Bucket=bucket, Prefix=f"{prefix}layers/{layer}/"
    )
    for obj in page.get("Contents", [])
]
with tarfile.open(fileobj=sys.stdout.buffer, mode="w|") as tar:
    for key in keys:
        data = read(key)
        info = tarfile.TarInfo(key)
        info.size = len(data)
        tar.addfile(info, io.BytesIO(data))
