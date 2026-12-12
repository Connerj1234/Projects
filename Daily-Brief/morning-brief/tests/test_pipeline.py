import json
import os
import ssl
import tempfile
import unittest
from datetime import date
from pathlib import Path
from unittest.mock import patch

import run_brief
from morning_brief import http_client
from morning_brief.dashboard import refresh_archive_navigation
from morning_brief.emailer import send_email
from morning_brief.markdown_email import format_inline
from morning_brief.openai_renderer import render_summary_with_openai
from morning_brief.publication import check_public_directory, check_public_text, widget_feed
from morning_brief.sources.markets import collect_market_watchlist
from morning_brief.sources.news import collect_rss_group, parse_rss
from morning_brief.sources.sports import collect_schedule
from morning_brief.sources.weather import collect_weather


class PipelineTests(unittest.TestCase):
    @patch("morning_brief.sources.sports.safe_get_json")
    def test_shared_scoreboard_favors_team_and_matches_whole_abbreviation(self, fetch):
        fetch.return_value = ({"events": [
            {"id": "1", "name": "ATL vs NYC", "date": "2026-12-11T20:00:00Z"},
            {"id": "2", "name": "Seattle vs NYC", "date": "2026-12-11T21:00:00Z"},
        ]}, None)
        team = {"name": "Atlanta", "sport_path": "soccer/usa.1", "match_terms": ["ATL"]}
        playoff = {**team, "name": "Playoffs", "match_terms": ["NYC"]}
        result = collect_schedule([team], [playoff], date(2026, 12, 11), 0, None)
        fetch.assert_called_once()
        self.assertEqual([g["event_id"] for g in result["followed_teams"]], ["1"])
        self.assertEqual([g["event_id"] for g in result["major_events"]], ["2"])

    @patch("morning_brief.sources.news.safe_get_text")
    def test_atom_and_rss_share_slots_even_with_a_failed_feed(self, fetch):
        atom = """<feed xmlns="http://www.w3.org/2005/Atom"><title>Verge</title>
        <entry><title>AI</title><link rel="self" href="https://example.org/self"/>
        <link href="https://example.org/article"/><updated>2026-12-11T12:00:00Z</updated>
        </entry></feed>"""
        rss = "<rss><channel><item><title>One</title></item><item><title>Two</title></item></channel></rss>"
        fetch.side_effect = [(None, "HTTP 404"), (rss, None), (atom, None)]
        with self.assertLogs(level="WARNING"):
            items = collect_rss_group(["failed", "rss", "atom"], 5, 2)
        self.assertEqual([i["title"] for i in items], ["One", "AI"])
        self.assertEqual(items[1]["link"], "https://example.org/article")
        self.assertEqual(items[1]["source"], "Verge")
        with self.assertRaises(ValueError):
            parse_rss("<!DOCTYPE rss><rss/>", "feed")

    @patch("morning_brief.sources.weather.safe_get_json")
    def test_forecasts_stay_on_weather_service(self, fetch):
        fetch.side_effect = [({"properties": {"forecast": "https://example.org/"}}, None),
                             ({"features": []}, None)]
        collect_weather([{"name": "City", "latitude": 1, "longitude": 2}])
        self.assertEqual(fetch.call_count, 2)
        self.assertTrue(all(call.args[0].startswith("https://api.weather.gov/") for call in fetch.call_args_list))

    @patch("morning_brief.sources.markets.safe_get_json", return_value=({"chart": {"result": None}}, None))
    def test_empty_quote_is_unavailable(self, fetch):
        self.assertIn("error", collect_market_watchlist([{"symbol": "TEST"}])[0])

    @patch("urllib.request.urlopen")
    def test_bounded_download(self, fetch):
        with patch.object(http_client, "MAX_BYTES", 3):
            response = fetch.return_value.__enter__.return_value
            response.read.return_value = b"1234"
            with self.assertRaises(ValueError):
                http_client.get_text("https://example.org/")
            response.read.assert_called_once_with(4)

    @patch("run_brief.send_email")
    @patch("run_brief.collect_all", return_value={"weather": [{"error": "offline"}]})
    @patch("sys.argv", ["run_brief.py", "--send", "--dotenv", "/dev/null"])
    def test_total_outage_preserves_previous_edition(self, collect, send):
        with tempfile.TemporaryDirectory() as folder, patch.dict(os.environ, BRIEF_OUTPUT_DIR=folder):
            latest = Path(folder) / "latest.json"
            latest.write_text("{}")
            with self.assertRaisesRegex(SystemExit, "No usable"):
                run_brief.main()
            self.assertEqual(list(Path(folder).iterdir()), [latest])
            self.assertEqual(json.loads(latest.read_text()), {})
            send.assert_not_called()

    @patch("urllib.request.urlopen", side_effect=TimeoutError())
    def test_ai_timeout_is_recoverable(self, fetch):
        with self.assertRaises(RuntimeError):
            render_summary_with_openai({}, "model", "dummy")

    @patch.dict(os.environ, SMTP_HOST="example.org", SMTP_USERNAME="user", SMTP_PASSWORD="dummy",
                EMAIL_FROM="user@example.org", EMAIL_TO="recipient@example.org")
    @patch("smtplib.SMTP")
    def test_smtp_verifies_server(self, smtp):
        send_email("Test", "Test")
        context = smtp.return_value.__enter__.return_value.starttls.call_args.kwargs["context"]
        self.assertTrue(context.check_hostname)
        self.assertEqual(context.verify_mode, ssl.CERT_REQUIRED)

    def test_bold_email_link(self):
        html = format_inline("**[A & B](https://example.org/)**")
        self.assertIn("<strong><a ", html)
        self.assertIn("A &amp; B</a></strong>", html)
        self.assertNotIn("**", html)

    def test_archive_migration_runs_once(self):
        with tempfile.TemporaryDirectory() as folder:
            root = Path(folder)
            page = root / "2026-12-10.html"
            page.write_text('<head></head><footer>Saved brief</footer>')
            (root / "2026-12-10-facts.json").write_text("{}")
            self.assertEqual(refresh_archive_navigation(root, "2026-12-11"), 1)
            self.assertNotIn("facts.json", page.read_text())
            self.assertEqual(refresh_archive_navigation(root, "2026-12-12"), 0)

    def test_widget_fields_are_allowlisted(self):
        data = widget_feed({
            "date": "2026-12-11", "private": "hidden",
            "weather": [{"latitude": "hidden"}],
            "market_watchlist": [{"symbol": "ABC", "price": 10, "extra": "hidden"}],
            "local_news": [{"title": "Story", "source": "hidden - Google News", "link": "hidden"}],
            "sports": {"major_events": [{"event": "Game", "broadcasts": [{"extra": "hidden"}]}]},
        })
        self.assertNotIn("hidden", json.dumps(data))
        self.assertEqual(data["market_watchlist"], [{"symbol": "ABC", "price": 10}])
        self.assertEqual(data["local_news"][0]["source"], "Google News")

    def test_block_unexpected_files_and_symlinks(self):
        with tempfile.TemporaryDirectory() as folder:
            root = Path(folder)
            (root / "index.html").write_text("ok")
            check_public_directory(root)
            (root / "latest.json").symlink_to(root / "index.html")
            with self.assertRaises(RuntimeError):
                check_public_directory(root)
            (root / "latest.json").unlink()
            (root / "2026-12-11-brief.txt").write_text("private")
            with self.assertRaises(RuntimeError):
                check_public_directory(root)

    @patch.dict(os.environ, SMTP_PASSWORD="dummy-secret")
    def test_public_output_rejects_configured_secret(self):
        with self.assertRaises(RuntimeError) as error:
            check_public_text("dummy-secret")
        self.assertNotIn("dummy-secret", str(error.exception))
