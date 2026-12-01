from pydantic import BaseModel


class AuthConfigResult(BaseModel):
    guest_login_enabled: bool
