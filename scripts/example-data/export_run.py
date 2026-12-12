# SPDX-FileCopyrightText: Manta contributors
#
# SPDX-License-Identifier: Apache-2.0

"""Print a finished run as the snapshot the backend seeds into new example projects.

Run inside a deployed backend container, which reaches Prefect and Postgres:

    gcp-ssh.sh 'sudo docker exec -i -w /app/backend manta-backend-1 \
        uv run --no-sync python - <run uuid> <store>' < scripts/example-data/export_run.py

`<store>` is the name of the example store the run's revisions are uploaded in, such
as `HRV-SVN-full-res-incl-results`. Store URLs are reduced to revision ids, because
each project holds its own copy of that store.
"""

import json
import sys
from uuid import UUID

from prefect.client.orchestration import get_client
from prefect.client.schemas.filters import LogFilter, LogFilterFlowRunId
from sqlalchemy.orm import Session

from manta.config.database_config import get_engine
from manta.entities.run import Run
from manta.services.run_service import (
    RUN_LOG_PAGE_SIZE,
    _block_steps,
    _build_run_step_result,
    _flow_run_data_record,
    _flow_run_playbook,
    _flow_run_status,
    _latest_block_runs_by_step_path,
    _planned_step_paths,
    _read_block_run_outputs,
    _read_flow_run_with_block_runs,
)


def read_log(flow_run_id: UUID) -> list[str]:
    """Every message of one flow run's own log, oldest first."""
    lines: list[str] = []
    with get_client(sync_client=True) as client:
        while page := client.read_logs(
            log_filter=LogFilter(flow_run_id=LogFilterFlowRunId(any_=[flow_run_id])),
            limit=RUN_LOG_PAGE_SIZE,
            offset=len(lines),
        ):
            lines += [log.message for log in page]
    return lines


run_uuid, store = UUID(sys.argv[1]), sys.argv[2]
with Session(get_engine()) as db:
    run = db.query(Run).filter(Run.uuid == run_uuid).one()

flow_run, block_runs = _read_flow_run_with_block_runs(run.prefect_flow_run_id)
playbook = _flow_run_playbook(flow_run)
planned = _planned_step_paths(playbook, flow_run.parameters["inputs"])
by_step = _latest_block_runs_by_step_path(block_runs)
outputs = _read_block_run_outputs(list(by_step.values()))
steps = [
    _build_run_step_result(path, step, planned, by_step, outputs).model_dump(mode="json")
    for path, step in _block_steps(playbook)
]
for step in steps:
    step["output"] = step["output"] and step["output"]["revision_uuid"]
    block_run = by_step.get(tuple(step["path"]))
    step["logs"] = read_log(block_run.id) if block_run is not None else []

json.dump(
    {
        "store": store,
        "playbook": run.playbook,
        "inputs": run.inputs,
        "settings": run.settings,
        "created_at": run.created_at.isoformat(),
        "status": _flow_run_status(flow_run),
        "revision": str(_flow_run_data_record(flow_run).revision_uuid),
        "steps": steps,
        "logs": read_log(run.prefect_flow_run_id),
    },
    sys.stdout,
    indent=2,
    ensure_ascii=False,
)
