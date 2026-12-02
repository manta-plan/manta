# SPDX-FileCopyrightText: Manta contributors
#
# SPDX-License-Identifier: Apache-2.0

from fastapi import APIRouter

from manta.routes.v1.auth_route import router as auth_router
from manta.routes.v1.chat_route import router as chat_router
from manta.routes.v1.datarecord_session_route import (
    quack_auth_router as datarecord_session_quack_auth_router,
)
from manta.routes.v1.datarecord_session_route import router as datarecord_session_router
from manta.routes.v1.datarecord_store_route import router as datarecord_store_router
from manta.routes.v1.feedback_route import router as feedback_router
from manta.routes.v1.health_route import router as health_router
from manta.routes.v1.playbook_route import router as playbook_router
from manta.routes.v1.project_route import router as project_router
from manta.routes.v1.run_route import router as run_router

router = APIRouter(prefix="/v1")
router.include_router(auth_router)
router.include_router(chat_router)
router.include_router(datarecord_session_router)
router.include_router(datarecord_session_quack_auth_router)
router.include_router(datarecord_store_router)
router.include_router(feedback_router)
router.include_router(health_router)
router.include_router(playbook_router)
router.include_router(project_router)
router.include_router(run_router)
