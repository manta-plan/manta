# SPDX-FileCopyrightText: Manta contributors
#
# SPDX-License-Identifier: Apache-2.0

import os
import threading
from functools import lru_cache
from pathlib import Path

import google.auth
import httpx2
from dotenv import load_dotenv
from google.auth.exceptions import DefaultCredentialsError, RefreshError
from google.auth.transport.requests import Request

from manta.services.worker_state import SharedSlots, worker_state_path

_REPO_ROOT = Path(__file__).resolve().parents[4]
_GEMINI_BASE_URL = "https://generativelanguage.googleapis.com/v1beta/openai"
_API_KEY_MODE = "api_key"
_GCP_SERVICE_ACCOUNT_MODE = "gcp_service_account"
_GCP_SCOPES = ["https://www.googleapis.com/auth/cloud-platform"]


class ChatCredentialsError(Exception):
    """The chat cannot sign its requests: `CHAT_AUTH_MODE` names no mode, or the
    machine has no Google Cloud credentials, or they could not be refreshed."""


def chat_embed_base_url() -> str:
    """An OpenAI-compatible API base, by default Google's, which serves Gemini.
    Another provider is a change of this value."""
    load_dotenv()
    return os.environ.get("CHAT_EMBED_BASE_URL", _GEMINI_BASE_URL).rstrip("/")


def chat_embed_model() -> str:
    load_dotenv()
    return os.environ.get("CHAT_EMBED_MODEL", "gemini-embedding-2")


def chat_embed_api() -> str:
    """Which API embeds: `openai` is the OpenAI-compatible `/embeddings` route, and
    `vertex` is Vertex AI's own `:embedContent` call on a Google model. Vertex AI
    serves `gemini-embedding-2` through the second one only."""
    load_dotenv()
    return os.environ.get("CHAT_EMBED_API") or "openai"


def chat_embed_api_key() -> str | None:
    """Injected by `op run` from 1Password; never written to a file."""
    load_dotenv()
    return os.environ.get("CHAT_EMBED_API_KEY") or None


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
    """An OpenAI-compatible API base, by default Google's, which serves Gemini.
    Another provider is a change of this value."""
    load_dotenv()
    return os.environ.get("CHAT_BASE_URL", _GEMINI_BASE_URL).rstrip("/")


def chat_model() -> str:
    load_dotenv()
    return os.environ.get("CHAT_MODEL", "gemini-3.5-flash-lite")


def chat_api_key() -> str | None:
    """Injected by `op run` from 1Password; never written to a file."""
    load_dotenv()
    return os.environ.get("CHAT_API_KEY") or None


def chat_auth_header() -> str:
    """The header the API key goes in. Vertex AI wants `x-goog-api-key`."""
    load_dotenv()
    return os.environ.get("CHAT_AUTH_HEADER", "Authorization")


def chat_auth_mode() -> str:
    """How the chat signs its requests: `api_key` sends a key, and
    `gcp_service_account` sends a short-lived token of the Google Cloud account the
    machine runs as. Unset or empty means `api_key`."""
    load_dotenv()
    mode = os.environ.get("CHAT_AUTH_MODE") or _API_KEY_MODE
    if mode not in (_API_KEY_MODE, _GCP_SERVICE_ACCOUNT_MODE):
        raise ChatCredentialsError(
            f"CHAT_AUTH_MODE is '{mode}', but it must be "
            f"'{_API_KEY_MODE}' or '{_GCP_SERVICE_ACCOUNT_MODE}'."
        )
    return mode


class GcpAccessToken:
    """The access token of the machine's Google Cloud account, found through
    Application Default Credentials: the attached service account on a VM, or the
    developer's own login on a laptop. The credentials are loaded on the first use
    and kept, and a failed load is tried again on the next use."""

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


def chat_auth_headers(api_key: str | None) -> dict[str, str]:
    """The request headers that sign a request. With an API key: a Bearer token in
    `Authorization`, the bare key in any other header, and none without a key. As a
    Google Cloud service account: the account's token in `Authorization`, whatever
    the key and `CHAT_AUTH_HEADER` are. Raises `ChatCredentialsError` when that
    token cannot be had."""
    if chat_auth_mode() == _GCP_SERVICE_ACCOUNT_MODE:
        return {"Authorization": f"Bearer {get_gcp_access_token().get()}"}
    if not api_key:
        return {}
    header = chat_auth_header()
    if header == "Authorization":
        return {header: f"Bearer {api_key}"}
    return {header: api_key}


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
