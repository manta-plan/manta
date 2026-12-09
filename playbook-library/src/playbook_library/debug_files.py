# SPDX-FileCopyrightText: Manta contributors
#
# SPDX-License-Identifier: Apache-2.0

"""The folder a block run in debug keeps the files of its solves in, whatever framework solves.

A block in debug has each solve write its model and solver log to a local folder, and keeps
them in the store of the revisions it writes, where the backend serves them for download.
"""

import gzip
import os
import shutil
from collections.abc import Iterator
from contextlib import contextmanager
from dataclasses import dataclass
from datetime import UTC, datetime
from pathlib import Path
from tempfile import TemporaryDirectory

import boto3
from botocore.config import Config
from datarecord import Revision, WorkingRecord
from datarecord.schema.meta import Meta
from playbook.blocks import DEBUG_FILES_META
from playbook.blocks.core import MantaBlock, SolveError


def gzipped(path: Path) -> Path:
    """Compress the file at `path` with gzip into `<path>.gz`, delete it, and give the new path.

    An LP file of several GB compresses to a small part of that, and is streamed through.
    """
    target = path.with_name(f"{path.name}.gz")
    with path.open("rb") as source, gzip.open(target, "wb") as compressed:
        shutil.copyfileobj(source, compressed)
    path.unlink()
    return target


def upload(path: Path, uri: str) -> None:
    """Copy the file at `path` to `uri`, a local path or an `s3://` URI, without reading it whole.

    An LP file can be several GB, so it is streamed. An `s3://` URI is reached with the AWS
    environment, as a `datarecord.Workspace` without credentials reaches it.
    """
    if "://" not in uri:
        Path(uri).parent.mkdir(parents=True, exist_ok=True)
        shutil.copyfile(path, uri)
        return
    if not uri.startswith("s3://"):
        raise ValueError(f"{uri}: a location is a local path or an s3:// URI")
    style = "path" if os.environ.get("AWS_ENDPOINT_URL") else "auto"
    s3 = boto3.client("s3", config=Config(s3={"addressing_style": style}))
    bucket, _, key = uri.removeprefix("s3://").partition("/")
    s3.upload_file(str(path), bucket, key)


@dataclass(frozen=True)
class DebugFolder:
    """The folder a block run in debug keeps the LP files and solver logs of its solves in.

    `path` is within the store of the revisions the block writes, and ends in `/`.
    Every solve of the run keeps its files there, side by side.
    """

    path: str

    @property
    def meta(self) -> Meta:
        """The `meta` of a revision that names this folder."""
        return {DEBUG_FILES_META: self.path}

    @contextmanager
    def solver_dir(self, rev: Revision, label: str) -> Iterator[Path]:
        """Give a solve of `rev` a `solver_dir` named `label`, and keep its files here.

        The files are the LP files and solver logs the solve leaves in `solver_dir`,
        which `solve_options` names after it. A solve that raises keeps them too, and then
        raises `SolveError` with a `debug_revision`: a child of `rev` that changes no data,
        with the `meta` of this folder. Its message is that of a `SolveError` the solve
        raised, or else names the exception the solve raised. If keeping the files raises,
        the exception of the solve is the context of that exception.
        """
        with TemporaryDirectory() as tmp:
            solver_dir = Path(tmp, label)
            solver_dir.mkdir()
            try:
                yield solver_dir
            except Exception as exc:
                self.keep(rev, solver_dir)
                kept = self.mark(rev)
                message = str(exc) if isinstance(exc, SolveError) else f"The solve raised {exc!r}"
                raise SolveError(message, debug_revision=kept) from exc
            self.keep(rev, solver_dir)

    def keep(self, rev: Revision, solver_dir: Path) -> None:
        """Store the LP files and solver logs in `solver_dir` here, in the store of `rev`.

        Each is compressed by `gzipped`, so `model.lp` is stored as `model.lp.gz`.
        """
        for path in sorted(solver_dir.iterdir()):
            if path.suffix in {".lp", ".log"}:
                kept = gzipped(path)
                upload(kept, f"{rev.store.uri}/{self.path}{kept.name}")

    def mark(self, rev: Revision) -> Revision:
        """Commit a child of `rev` that changes no data, with the `meta` of this folder."""
        with WorkingRecord(rev.record) as unchanged:
            return rev.store.commit(unchanged, meta=self.meta)


def debug_folder(block: MantaBlock, base: Revision) -> DebugFolder | None:
    """The `DebugFolder` of a run of `block` on `base`, or None if `block` is not in debug.

    It is `debug/<step>/<UTC time>/` within the layer of `base`, so no two runs share one.
    """
    if not block.debug:
        return None
    layer = base.store.layer_dir(base.id).removeprefix(f"{base.store.uri}/")
    stamp = datetime.now(UTC).strftime("%Y%m%dT%H%M%S%fZ")
    return DebugFolder(f"{layer}debug/{block.step}/{stamp}/")
