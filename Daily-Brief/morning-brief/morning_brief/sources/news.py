from __future__ import annotations

import html
import logging
import re
import xml.etree.ElementTree as ET
from email.utils import parsedate_to_datetime
from itertools import zip_longest
from typing import Any

from morning_brief.http_client import safe_get_text


TAG_RE = re.compile(r"<[^>]+>")


def collect_rss_group(urls: list[str], per_feed: int, max_items: int) -> list[dict[str, Any]]:
    feeds = []
    for url in urls:
        text, error = safe_get_text(url)
        if error or not text:
            logging.warning("Feed unavailable: %s", url.split("?")[0])
            continue
        try:
            feeds.append(parse_rss(text, url, per_feed))
        except (ET.ParseError, ValueError):
            logging.warning("Invalid feed: %s", url.split("?")[0])

    # Give every source a slot before taking a second story from any feed.
    items = []
    seen = set()
    for row in zip_longest(*feeds):
        for item in row:
            if not item or not item["title"]:
                continue
            key = item["link"] or item["title"]
            if key not in seen:
                items.append(item)
                seen.add(key)
    return items[:max_items]


def parse_rss(text: str, source_url: str, limit: int | None = None) -> list[dict[str, Any]]:
    if "<!DOCTYPE" in text:
        raise ValueError("Unexpected document type")
    root = ET.fromstring(text)
    ns = "{http://www.w3.org/2005/Atom}"
    if root.tag == ns + "feed":
        source = clean(text_value(root, ns + "title")) or source_url
        return [
            {
                "title": clean(text_value(entry, ns + "title")),
                "link": next((link.get("href", "") for link in entry.findall(ns + "link")
                              if link.get("rel", "alternate") == "alternate"), ""),
                "published_at": text_value(entry, ns + "published") or text_value(entry, ns + "updated"),
                "summary": clean(text_value(entry, ns + "summary")),
                "source": source,
                "source_feed": source_url,
            }
            for entry in root.findall(ns + "entry")[:limit]
        ]
    channel = root.find("channel")
    source_name = text_value(channel, "title") if channel is not None else source_url
    raw_items = root.findall("./channel/item")
    parsed = []
    for item in raw_items[:limit]:
        parsed.append(
            {
                "title": clean(text_value(item, "title")),
                "link": text_value(item, "link"),
                "published_at": normalize_date(text_value(item, "pubDate")),
                "summary": clean(text_value(item, "description")),
                "source": clean(source_name),
                "source_feed": source_url,
            }
        )
    return parsed


def text_value(node: ET.Element | None, child_name: str) -> str:
    if node is None:
        return ""
    child = node.find(child_name)
    if child is None or child.text is None:
        return ""
    return child.text.strip()


def clean(value: str) -> str:
    value = html.unescape(value or "")
    value = TAG_RE.sub("", value)
    return " ".join(value.split())


def normalize_date(value: str) -> str:
    if not value:
        return ""
    try:
        return parsedate_to_datetime(value).isoformat()
    except Exception:
        return value
