# SPDX-FileCopyrightText: Manta contributors
#
# SPDX-License-Identifier: Apache-2.0

"""Downloads of the datarecord stores in the public `manta-public-test-data` bucket."""

from pathlib import Path

try:
    from google.cloud.storage import Client, transfer_manager
except ImportError as err:
    raise ImportError(
        "Downloading public test data needs google-cloud-storage: "
        "install playbook-library[public-data]."
    ) from err

PUBLIC_BUCKET = "manta-public-test-data"
PUBLIC_DATA_VERSION = "2026-12-01"


def download_public_store(name: str, store_dir: Path) -> Path:
    """Download the store `name` of the public test data bucket into `store_dir`."""
    prefix = f"{PUBLIC_DATA_VERSION}/{name}/"
    bucket = Client.create_anonymous_client().bucket(PUBLIC_BUCKET)
    names = [blob.name.removeprefix(prefix) for blob in bucket.list_blobs(prefix=prefix)]
    if not names:
        raise FileNotFoundError(f"The bucket {PUBLIC_BUCKET!r} has no store under {prefix!r}.")
    transfer_manager.download_many_to_path(
        bucket,
        names,
        destination_directory=store_dir,
        blob_name_prefix=prefix,
        create_directories=True,
        raise_exception=True,
        worker_type=transfer_manager.THREAD,
    )
    return store_dir
