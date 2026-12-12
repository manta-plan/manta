# SPDX-FileCopyrightText: Manta contributors
#
# SPDX-License-Identifier: Apache-2.0

import os
from datetime import timedelta
from functools import lru_cache

import docker
import httpx2
from dotenv import load_dotenv

from manta.services.datarecord_session_launcher import (
    DatarecordSessionLauncher,
    DatarecordSessionLimits,
    DockerDatarecordSessionLauncher,
)
from manta.services.quack_upstreams import QuackUpstreams
from manta.services.worker_state import worker_state_path


def datarecord_session_image() -> str:
    load_dotenv()
    return os.environ["DATARECORD_SESSION_IMAGE"]


def datarecord_session_network() -> str:
    load_dotenv()
    return os.environ["DATARECORD_SESSION_NETWORK"]


def datarecord_session_s3_endpoint() -> str:
    load_dotenv()
    return os.environ["MANTA_JOB_S3_ENDPOINT"]


def datarecord_session_max_idle() -> timedelta:
    load_dotenv()
    return timedelta(minutes=int(os.environ.get("DATARECORD_SESSION_MAX_IDLE_MINUTES", "10")))


def datarecord_session_limits() -> DatarecordSessionLimits:
    load_dotenv()
    return DatarecordSessionLimits(
        memory_mb=int(os.environ.get("DATARECORD_SESSION_MEMORY_LIMIT_MB", "0")),
        cpus=float(os.environ.get("DATARECORD_SESSION_CPU_LIMIT", "0")),
    )


def datarecord_session_sweep_enabled() -> bool:
    load_dotenv()
    return os.environ.get("DATARECORD_SESSION_SWEEP", "true").lower() == "true"


@lru_cache
def get_datarecord_session_launcher() -> DatarecordSessionLauncher:
    return DockerDatarecordSessionLauncher(
        client=docker.from_env(),
        image=datarecord_session_image(),
        network=datarecord_session_network(),
        s3_endpoint=datarecord_session_s3_endpoint(),
        limits=datarecord_session_limits(),
    )


@lru_cache
def get_datarecord_session_http() -> httpx2.Client:
    return httpx2.Client(timeout=60)


@lru_cache
def get_quack_upstreams() -> QuackUpstreams:
    return QuackUpstreams(worker_state_path("quack-upstreams"))
