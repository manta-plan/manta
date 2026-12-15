# SPDX-FileCopyrightText: Manta contributors
#
# SPDX-License-Identifier: Apache-2.0

from starlette.datastructures import MutableHeaders
from starlette.types import ASGIApp, Message, Receive, Scope, Send

INSTANCE_ID_HEADER = "X-Manta-Instance-Id"


class InstanceHeadersMiddleware:
    """Names the instance in a header of every response, so that the web app can tell
    that the instance was reset since it last heard from it.

    It reads `app.state.instance_id`, which each worker sets as it starts. It is a plain
    ASGI middleware, not `BaseHTTPMiddleware`, so that the streamed responses of runs and
    chat go out as they are written.
    """

    def __init__(self, app: ASGIApp) -> None:
        self.app = app

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if scope["type"] != "http":
            await self.app(scope, receive, send)
            return
        instance_id = getattr(scope["app"].state, "instance_id", None)

        async def send_with_headers(message: Message) -> None:
            if message["type"] == "http.response.start" and instance_id is not None:
                MutableHeaders(scope=message)[INSTANCE_ID_HEADER] = str(instance_id)
            await send(message)

        await self.app(scope, receive, send_with_headers)
