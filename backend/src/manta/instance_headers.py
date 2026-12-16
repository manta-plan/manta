# SPDX-FileCopyrightText: Manta contributors
#
# SPDX-License-Identifier: Apache-2.0

from starlette.datastructures import MutableHeaders
from starlette.types import ASGIApp, Message, Receive, Scope, Send

from manta.config.app_config import image_tag

INSTANCE_ID_HEADER = "X-Manta-Instance-Id"
COMMIT_HEADER = "X-Manta-Commit"


class InstanceHeadersMiddleware:
    """Names the instance and its version in the headers of every response, so that the
    web app can tell that the instance was reset, or runs another version, since it last
    heard from it.

    The version is the image tag of the deployment, which is the commit it built from.
    A stack without an image tag sends no version.

    It reads `app.state.instance_id`, which each worker sets as it starts. It is a plain
    ASGI middleware, not `BaseHTTPMiddleware`, so that the streamed responses of runs and
    chat go out as they are written.
    """

    def __init__(self, app: ASGIApp) -> None:
        self.app = app
        self.commit = image_tag()

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if scope["type"] != "http":
            await self.app(scope, receive, send)
            return
        instance_id = getattr(scope["app"].state, "instance_id", None)

        async def send_with_headers(message: Message) -> None:
            if message["type"] == "http.response.start":
                headers = MutableHeaders(scope=message)
                if instance_id is not None:
                    headers[INSTANCE_ID_HEADER] = str(instance_id)
                if self.commit is not None:
                    headers[COMMIT_HEADER] = self.commit
            await send(message)

        await self.app(scope, receive, send_with_headers)
