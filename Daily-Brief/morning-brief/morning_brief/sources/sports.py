from __future__ import annotations

import logging
import re
from concurrent.futures import ThreadPoolExecutor
from datetime import date, datetime, timedelta
from typing import Any

from morning_brief.http_client import safe_get_json
from morning_brief.time_format import parse_datetime, eastern_date


def collect_sports(teams: list[dict[str, Any]], start_date: date, lookahead_days: int, as_of: datetime | None = None) -> list[dict[str, Any]]:
    return collect_schedule(teams, [], start_date, lookahead_days, as_of)["followed_teams"]


def collect_major_events(
    events: list[dict[str, Any]],
    start_date: date,
    default_lookahead_days: int,
    as_of: datetime | None = None,
) -> list[dict[str, Any]]:
    return collect_schedule([], events, start_date, default_lookahead_days, as_of)["major_events"]


def collect_schedule(
    teams: list[dict[str, Any]],
    events: list[dict[str, Any]],
    start_date: date,
    lookahead_days: int,
    as_of: datetime | None,
) -> dict[str, list[dict[str, Any]]]:
    # One scoreboard per league/day, even when a team and a tournament overlap.
    requests = {}
    games = {"followed_teams": [], "major_events": []}
    seen = set()
    for group, configs in (("followed_teams", teams), ("major_events", events)):
        for config in configs:
            if not is_active_event(config, start_date):
                continue
            for offset in range(int(config.get("lookahead_days", lookahead_days)) + 1):
                day = start_date + timedelta(days=offset)
                url = (f"https://site.api.espn.com/apis/site/v2/sports/"
                       f"{config['sport_path']}/scoreboard?dates={day:%Y%m%d}")
                requests.setdefault(url, []).append((group, config))

    # Ordered results preserve the configured team priority regardless of latency.
    failures = 0
    with ThreadPoolExecutor(max_workers=3) as pool:
        for url, (data, error) in zip(requests, pool.map(safe_get_json, requests)):
            if error or not isinstance(data, dict) or not isinstance(data.get("events"), list):
                failures += 1
                continue
            for group, config in requests[url]:
                terms = config.get("match_terms", [])
                for event in data["events"]:
                    if not isinstance(event, dict) or (terms and not event_matches_team(event, terms)):
                        continue
                    key = (config["sport_path"], event.get("id") or event.get("uid")
                           or (event.get("name"), event.get("date")))
                    if key in seen:
                        continue
                    item = normalize_event(event, config["name"], config["sport_path"])
                    if is_upcoming_event(item, as_of, start_date):
                        games[group].append(item)
                        seen.add(key)
    if failures:
        logging.warning("ESPN scoreboards unavailable: %d of %d", failures, len(requests))
    for items in games.values():
        items.sort(key=lambda item: item["starts_at"])
    return games


def is_upcoming_event(item: dict[str, Any], as_of: datetime | None = None, start_date: date | None = None) -> bool:
    status = str(item.get("status") or "").lower()
    if item.get("completed") or item.get("status_state") in {"in", "post"}:
        return False
    if any(term in status for term in ("final", "complete", "canceled", "cancelled", "postponed", "in progress", "halftime", "full time")):
        return False
    starts = parse_datetime(item.get("starts_at"))
    if starts is None:
        return False
    if as_of is not None and starts < as_of:
        return False
    if start_date is not None and eastern_date(starts.isoformat()) < start_date.isoformat():
        return False
    return True


def is_active_event(event_config: dict[str, Any], start_date: date) -> bool:
    active_months = event_config.get("active_months")
    if active_months and start_date.month not in set(active_months):
        return False

    start = event_config.get("active_start")
    end = event_config.get("active_end")
    if start and start_date < date.fromisoformat(start):
        return False
    if end and start_date > date.fromisoformat(end):
        return False

    return True


def event_matches_team(event: dict[str, Any], match_terms: list[str]) -> bool:
    haystack_parts = [event.get("name", ""), event.get("shortName", "")]
    for competition in event.get("competitions", []):
        for competitor in competition.get("competitors", []):
            team = competitor.get("team", {})
            haystack_parts.extend(
                [
                    team.get("displayName", ""),
                    team.get("shortDisplayName", ""),
                    team.get("name", ""),
                    team.get("abbreviation", ""),
                ]
            )
    haystack = " | ".join(str(part).lower() for part in haystack_parts)
    return any(re.search(r"\b" + re.escape(term.lower()) + r"\b", haystack) for term in match_terms)


def normalize_event(event: dict[str, Any], followed_team: str, sport_path: str) -> dict[str, Any]:
    competition = (event.get("competitions") or [{}])[0]
    competitors = competition.get("competitors", [])
    teams = []
    for competitor in competitors:
        team = competitor.get("team", {})
        teams.append(
            {
                "name": team.get("displayName"),
                "abbreviation": team.get("abbreviation"),
                "home_away": competitor.get("homeAway"),
                "score": competitor.get("score"),
            }
        )

    broadcasts = []
    for item in competition.get("broadcasts", []) or []:
        names = item.get("names")
        if names:
            broadcasts.extend(names)

    return {
        "event_id": event.get("id") or event.get("uid"),
        "followed_team": followed_team,
        "sport_path": sport_path,
        "event": event.get("name") or event.get("shortName"),
        "starts_at": event.get("date"),
        "status": event.get("status", {}).get("type", {}).get("description"),
        "status_state": event.get("status", {}).get("type", {}).get("state"),
        "completed": event.get("status", {}).get("type", {}).get("completed"),
        "venue": competition.get("venue", {}).get("fullName"),
        "teams": teams,
        "broadcasts": sorted(set(broadcasts)),
        "source_url": (event.get("links") or [{}])[0].get("href"),
        "source": "ESPN public scoreboard",
    }
