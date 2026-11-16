"""Optional owner-only access for a workspace behind an HTTPS hosting proxy."""
import base64
import binascii
import secrets
from urllib.parse import urlsplit

from fastapi.responses import JSONResponse


def validate_access(settings):
    if bool(settings.access_user) != bool(settings.access_password):
        raise ValueError("Set both LUMEN_ACCESS_USER and LUMEN_ACCESS_PASSWORD.")
    if settings.access_password and len(settings.access_password) < 16:
        raise ValueError("LUMEN_ACCESS_PASSWORD must contain at least 16 characters.")
    if settings.public_mode:
        origin = urlsplit(settings.public_origin)
        if (origin.scheme != "https" or not origin.hostname or origin.username
                or origin.password or origin.path or origin.query or origin.fragment):
            raise ValueError("Set LUMEN_PUBLIC_ORIGIN to the site's HTTPS origin, without a path.")
        if not settings.access_password:
            raise ValueError("Public mode requires LUMEN_ACCESS_USER and LUMEN_ACCESS_PASSWORD.")


def access_response(request, settings):
    # Hosting health probes can check availability without workspace credentials.
    if request.url.path == "/api/health" and request.method in {"GET", "HEAD"}:
        return None
    if not settings.access_password:
        return None
    header = request.headers.get("authorization", "")
    username, password = "", ""
    try:
        scheme, encoded = header.split(" ", 1)
        if scheme.lower() == "basic":
            username, password = base64.b64decode(encoded, validate=True).decode("utf-8").split(":", 1)
    except (ValueError, UnicodeDecodeError, binascii.Error):
        pass
    valid_user = secrets.compare_digest(username.encode(), settings.access_user.encode())
    valid_password = secrets.compare_digest(password.encode(), settings.access_password.encode())
    if not (valid_user and valid_password):
        return JSONResponse({"detail": "Sign in to your private workspace."}, status_code=401,
                            headers={"WWW-Authenticate": 'Basic realm="Lumen", charset="UTF-8"',
                                     "Cache-Control": "no-store"})
    return None
