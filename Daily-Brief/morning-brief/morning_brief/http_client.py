from __future__ import annotations

import http.client
import json
import logging
import urllib.error
import urllib.parse
import urllib.request
from typing import Any


USER_AGENT = "morning-brief/0.1 (personal use; contact: local)"


MAX_BYTES = 8 * 1024 * 1024


def read_response(url: str, timeout: int) -> bytes:
    if urllib.parse.urlsplit(url).scheme != "https":
        raise ValueError("Expected HTTPS source")
    request = urllib.request.Request(url, headers=headers_for_url(url))
    with urllib.request.urlopen(request, timeout=timeout) as response:
        data = response.read(MAX_BYTES + 1)
        if len(data) > MAX_BYTES:
            raise ValueError("Source response too large")
        return data


def get_json(url: str, timeout: int = 12) -> dict[str, Any] | list[Any]:
    return json.loads(read_response(url, timeout))


def get_text(url: str, timeout: int = 12) -> str:
    return read_response(url, timeout).decode("utf-8", errors="replace")


def safe_get_json(url: str, timeout: int = 12) -> tuple[dict[str, Any] | list[Any] | None, str | None]:
    try:
        return get_json(url, timeout=timeout), None
    except (OSError, ValueError, http.client.HTTPException) as exc:
        return None, source_error(url, exc)


def safe_get_text(url: str, timeout: int = 12) -> tuple[str | None, str | None]:
    try:
        return get_text(url, timeout=timeout), None
    except (OSError, ValueError, http.client.HTTPException) as exc:
        return None, source_error(url, exc)


def source_error(url: str, exc: Exception) -> str:
    # Facts are published. Keep raw exception bodies and URL parameters out.
    message = f"HTTP {exc.code}" if isinstance(exc, urllib.error.HTTPError) else type(exc).__name__
    logging.warning("Source request failed (%s): %s", url.split("?")[0], message)
    return message


def headers_for_url(url: str) -> dict[str, str]:
    # ESPN's undocumented scoreboard edge rejects explicit/spoofed user agents,
    # while weather.gov expects clients to identify themselves.
    if urllib.parse.urlparse(url).hostname == "site.api.espn.com":
        return {}
    return {"User-Agent": USER_AGENT}

