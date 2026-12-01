import os

from dotenv import load_dotenv


def guest_login_enabled() -> bool:
    """Whether POST /v1/auth/guest creates guest accounts. Turned off on instances
    that only known users may sign in to. GET /v1/auth/config tells the frontend,
    which hides its "Continue as guest" button when this is off."""
    load_dotenv()
    return os.environ.get("GUEST_LOGIN_ENABLED", "true").lower() == "true"
