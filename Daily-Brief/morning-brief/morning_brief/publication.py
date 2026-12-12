"""Only the rendered dashboard and the fields used by Scriptable are public."""
from __future__ import annotations

import os
import re
from pathlib import Path
from typing import Any


PUBLIC_FILES = {"index.html", "archive.html", "latest.json", "robots.txt", "_headers", ".gitkeep"}
NEWS = ("general_news", "local_news", "market_news", "tech_ai")


def fields(item: dict, *names: str) -> dict:
    return {key: item[key] for key in names if key in item and isinstance(item[key], (str, int, float, type(None)))}


def widget_feed(facts: dict[str, Any], briefing: dict[str, Any] | None = None) -> dict[str, Any]:
    result = fields(facts, "date", "generated_at", "markets_updated_at")
    if briefing is None:
        from morning_brief.prioritization import build_briefing
        briefing = build_briefing(facts)
    # Publish only identifiers for cards actually rendered in this dated edition.
    for section in NEWS:
        result[section] = [
            {**fields(item, "title", "source"), "target": f"{section}-{index}"}
            for index, item in enumerate(briefing.get("news", {}).get(section, [])[:6])
        ]
    lead = briefing.get("one_thing", {})
    result["highlights"] = []
    if lead.get("title") and lead.get("kind") != "status":
        result["highlights"].append({"title": lead["title"], "source": "One thing to know", "target": "lead"})
    for index, item in enumerate(briefing.get("highlights", [])):
        result["highlights"].append({
            "title": item["title"], "source": item.get("source") or item["kind"].title(),
            "target": f"highlight-{index}",
        })
    result["market_watchlist"] = [
        {**fields(item, "symbol"), "error": "Unavailable"} if item.get("error")
        else fields(item, "symbol", "price", "change_percent")
        for item in facts.get("market_watchlist", [])
    ]
    sports = facts.get("sports") or {}
    if isinstance(sports, list):
        sports = {"followed_teams": sports}
    result["sports"] = {}
    for category in ("followed_teams", "major_events"):
        games = []
        for game in sports.get(category, []):
            row = fields(game, "event", "starts_at", "status", "status_state", "completed")
            row["broadcasts"] = [s for s in (game.get("broadcasts") or []) if isinstance(s, str)][:1]
            if row.get("completed"):
                row["teams"] = [fields(team, "abbreviation", "score") for team in game.get("teams", [])]
            games.append(row)
        result["sports"][category] = games
    return result


def check_public_directory(site: Path) -> None:
    for path in site.iterdir():
        allowed = path.name in PUBLIC_FILES or re.fullmatch(r"\d{4}-\d{2}-\d{2}\.html", path.name)
        if not allowed or path.is_symlink() or not path.is_file():
            raise RuntimeError("Unexpected file in public site. Check the publish directory before retrying.")


def check_public_text(text: str) -> None:
    for key in ("OPENAI_API_KEY", "SMTP_PASSWORD", "SMTP_USERNAME", "EMAIL_FROM", "EMAIL_TO"):
        for value in os.environ.get(key, "").split(","):
            if len(value.strip()) >= 6 and value.strip() in text:
                raise RuntimeError(f"Refusing to publish a value from {key}")
