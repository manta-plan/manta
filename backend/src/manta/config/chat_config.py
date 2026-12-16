# SPDX-FileCopyrightText: Manta contributors
#
# SPDX-License-Identifier: Apache-2.0

import os
import threading
from functools import lru_cache
from pathlib import Path
from urllib.parse import urlsplit

import google.auth
import httpx2
from dotenv import load_dotenv
from google.auth.exceptions import DefaultCredentialsError, RefreshError
from google.auth.transport.requests import Request

from manta.services.worker_state import SharedSlots, worker_state_path

_REPO_ROOT = Path(__file__).resolve().parents[4]
_VERTEX_CHAT_BASE_URL = (
    "https://aiplatform.googleapis.com/v1/projects/<project>/locations/global/endpoints/openapi"
)
_VERTEX_EMBED_BASE_URL = (
    "https://aiplatform.googleapis.com/v1beta1/projects/<project>/locations/global"
)
_GCP_SCOPES = ["https://www.googleapis.com/auth/cloud-platform"]
_VERTEX_HOST = "aiplatform.googleapis.com"


class ChatCredentialsError(Exception):
    """The chat cannot sign its requests: the machine has no Google Cloud
    credentials, or they could not be refreshed."""


def chat_embed_base_url() -> str:
    """The embeddings API base, by default the shape of Vertex AI's for the `vertex`
    API. `<project>` stands for the Google Cloud project, which each deployment
    sets."""
    load_dotenv()
    return os.environ.get("CHAT_EMBED_BASE_URL", _VERTEX_EMBED_BASE_URL).rstrip("/")


def chat_embed_model() -> str:
    load_dotenv()
    return os.environ.get("CHAT_EMBED_MODEL", "gemini-embedding-2")


def chat_embed_api() -> str:
    """Which API embeds: `openai` is the OpenAI-compatible `/embeddings` route, and
    `vertex` is Vertex AI's own `:embedContent` call on a Google model. Vertex AI
    serves `gemini-embedding-2` through the second one only."""
    load_dotenv()
    return os.environ.get("CHAT_EMBED_API") or "vertex"


def chat_docs_dir() -> Path:
    load_dotenv()
    return Path(os.environ.get("CHAT_DOCS_DIR", _REPO_ROOT / "docs"))


def chat_docs_sections() -> list[str]:
    """The folders below the docs folder that are indexed. `contributing` and
    `reference` are left out by default: end users rarely ask about them."""
    load_dotenv()
    sections = os.environ.get("CHAT_DOCS_SECTIONS", "user-guide,installation,design,howto,roadmap")
    return [s.strip() for s in sections.split(",") if s.strip()]


def chat_pypsa_docs_version() -> str | None:
    """The version of the PyPSA documentation the chat searches, as its site names
    it, such as `v1.4.0`. It follows the PyPSA version that playbook-library locks,
    and a unit test fails when the two differ. Set but empty means none: the chat
    then has no PyPSA documentation."""
    load_dotenv()
    return os.environ.get("CHAT_PYPSA_DOCS_VERSION", "v1.4.0").strip() or None


def chat_pypsa_docs_base_url() -> str:
    load_dotenv()
    return os.environ.get("CHAT_PYPSA_DOCS_BASE_URL", "https://docs.pypsa.org").rstrip("/")


def chat_pypsa_docs_sections() -> list[str]:
    """The paths of the PyPSA documentation that are indexed. The API reference and
    the examples are left out by default: they are for people who write code with
    PyPSA, and the chat explains its terms to people who do not."""
    load_dotenv()
    sections = os.environ.get("CHAT_PYPSA_DOCS_SECTIONS", "user-guide")
    return [s.strip() for s in sections.split(",") if s.strip()]


def chat_pypsa_docs_excluded() -> list[str]:
    """Paths below `chat_pypsa_docs_sections` that are not indexed. Plotting is
    left out by default, as it is about PyPSA's Python API only."""
    load_dotenv()
    excluded = os.environ.get("CHAT_PYPSA_DOCS_EXCLUDED", "user-guide/plotting")
    return [s.strip() for s in excluded.split(",") if s.strip()]


def chat_rag_top_k() -> int:
    load_dotenv()
    return int(os.environ.get("CHAT_RAG_TOP_K", "5"))


def chat_rag_min_score() -> float:
    """The lowest fused score a docs hit needs to reach the model. A chunk that only
    one of the two rankings found scores at most 1/61 (about 0.016), which is what an
    off-topic question gets, so the default keeps chunks both rankings found."""
    load_dotenv()
    return float(os.environ.get("CHAT_RAG_MIN_SCORE", "0.02"))


def chat_enabled() -> bool:
    """Off unless set. Also the kill switch: turning it off makes every chat route
    except the status answer 404."""
    load_dotenv()
    return os.environ.get("CHAT_ENABLED", "false").lower() == "true"


def chat_base_url() -> str:
    """An OpenAI-compatible chat-completions API base, by default the shape of
    Vertex AI's. `<project>` stands for the Google Cloud project, which each
    deployment sets."""
    load_dotenv()
    return os.environ.get("CHAT_BASE_URL", _VERTEX_CHAT_BASE_URL).rstrip("/")


def chat_model() -> str:
    """Vertex AI's OpenAI-compatible API names Google's models with a `google/`
    prefix."""
    load_dotenv()
    return os.environ.get("CHAT_MODEL", "google/gemini-3.5-flash-lite")


class GcpAccessToken:
    """The access token of the machine's Google Cloud account, found through
    Application Default Credentials: the attached service account of the VM. The
    credentials are loaded on the first use and kept, and a failed load is tried
    again on the next use."""

    def __init__(self) -> None:
        self._lock = threading.Lock()
        self._credentials = None

    def get(self) -> str:
        """A token that is valid now, refreshed only when the kept one has expired.
        One thread at a time, because each answer runs in its own worker thread."""
        with self._lock:
            try:
                if self._credentials is None:
                    self._credentials, _ = google.auth.default(scopes=_GCP_SCOPES)
                if not self._credentials.valid:
                    self._credentials.refresh(Request())
            except (DefaultCredentialsError, RefreshError) as error:
                raise ChatCredentialsError(
                    "The chat could not get a Google Cloud access token. This machine has "
                    f"no credentials, or they may not call Vertex AI: {error}"
                ) from error
            return self._credentials.token


@lru_cache
def get_gcp_access_token() -> GcpAccessToken:
    """One token source per process, so every request shares the kept token."""
    return GcpAccessToken()


def is_vertex_ai_url(url: str) -> bool:
    """Whether `url` is an HTTPS address of Vertex AI: the global host
    `aiplatform.googleapis.com` or a regional one such as
    `europe-west4-aiplatform.googleapis.com`."""
    parsed = urlsplit(url)
    host = parsed.hostname or ""
    return parsed.scheme == "https" and (host == _VERTEX_HOST or host.endswith(f"-{_VERTEX_HOST}"))


def chat_auth_headers(url: str) -> dict[str, str]:
    """The request headers that sign a request to `url`: the machine's Google Cloud
    access token as a Bearer token. Only Vertex AI is sent the token, because it lets
    whoever holds it call any API the service account may. A request to any other
    host, such as a stand-in model in a test, goes unsigned, and no credentials are
    looked up for it. Raises `ChatCredentialsError` when the token cannot be had."""
    if not is_vertex_ai_url(url):
        return {}
    return {"Authorization": f"Bearer {get_gcp_access_token().get()}"}


def chat_max_output_tokens() -> int:
    load_dotenv()
    return int(os.environ.get("CHAT_MAX_OUTPUT_TOKENS", "400"))


def chat_max_messages() -> int:
    """The most messages one request may carry: the new one and the earlier turns
    the client sends along."""
    load_dotenv()
    return int(os.environ.get("CHAT_MAX_MESSAGES", "12"))


def chat_max_message_chars() -> int:
    load_dotenv()
    return int(os.environ.get("CHAT_MAX_MESSAGE_CHARS", "2000"))


def chat_max_history_chars() -> int:
    """The most characters all messages of one request may have together. The client
    leaves out its oldest turns to fit; a request over the limit is refused. Sized
    for the 8192-token context of the local model the chat first ran on; Gemini
    Flash-Lite's context is far larger."""
    load_dotenv()
    return int(os.environ.get("CHAT_MAX_HISTORY_CHARS", "6000"))


def chat_max_tool_calls() -> int:
    """Tool calls per answer. After that the model must answer without tools."""
    load_dotenv()
    return int(os.environ.get("CHAT_MAX_TOOL_CALLS", "6"))


def chat_max_tool_chars() -> int:
    """How much tool output one answer may put in the prompt, over all its tool
    calls. Each tool also has its own cap. Without this, two large results overflow
    the model's context, and the model server then silently drops the start of the
    prompt, which is where the rules are."""
    load_dotenv()
    return int(os.environ.get("CHAT_MAX_TOOL_CHARS", "12000"))


def chat_max_concurrent() -> int:
    load_dotenv()
    return int(os.environ.get("CHAT_MAX_CONCURRENT", "2"))


def chat_timeout_seconds() -> float:
    """The longest one answer may take, including its tool calls."""
    load_dotenv()
    return float(os.environ.get("CHAT_TIMEOUT_SECONDS", "120"))


def chat_daily_message_limit() -> int:
    """Messages one user may send in any 24 hours, counted over every worker of the
    backend (see ChatUsageWindow)."""
    load_dotenv()
    return int(os.environ.get("CHAT_DAILY_MESSAGE_LIMIT", "50"))


@lru_cache
def get_chat_http_client() -> httpx2.Client:
    """One client for the chat model and the embeddings API. Each request sets its
    own read timeout, so this one only bounds connecting."""
    return httpx2.Client(timeout=httpx2.Timeout(chat_timeout_seconds(), connect=10))


@lru_cache
def get_chat_slots() -> SharedSlots:
    """Bounds the answers generated at once, over every worker of the backend. Each one
    holds a request thread."""
    return SharedSlots(chat_max_concurrent(), worker_state_path("chat-slots"))
