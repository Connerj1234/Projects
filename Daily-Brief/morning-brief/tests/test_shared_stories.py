import json
import unittest

from morning_brief.dashboard import render_dashboard
from morning_brief.prioritization import build_briefing
from morning_brief.publication import widget_feed
from morning_brief.render_fallback import render_fallback


class SharedStoriesTests(unittest.TestCase):
    def test_ranked_stories_and_targets(self):
        def story(title, key):
            return {"title": title, "source": "private query - Google News",
                    "link": "https://example.org/" + key, "summary": title.replace(" - ", " ")}

        facts = {
            "date": "2026-12-11",
            "traffic_commute": [story("New MARTA railcars enter service - Outlet", "a"),
                                story("MARTA begins running new trains - Station", "b")],
            "local_news": [story("Add Us On Google Add as a preferred source - Instagram", "c"),
                           story("Library opens - Journal", "d")],
            "tech_ai": [story("New chip - Wire", "e")],
            "market_news": [story("Prices fall - Wire", "f")],
            "general_news": [story("New legislation - Journal", "g")],
        }
        brief = build_briefing(facts)
        feed = widget_feed(facts, brief)
        html = render_dashboard(facts, brief, [], None)
        email = render_fallback(facts, brief)
        self.assertEqual(feed["highlights"][0]["title"], "New MARTA railcars enter service")
        self.assertEqual(len(feed["highlights"]), 5)
        self.assertEqual(feed["local_news"][0]["source"], "Journal")
        self.assertNotIn("private query", json.dumps(feed))
        self.assertNotIn("example.org", json.dumps(feed))
        self.assertNotIn("Add Us On Google", html + email + json.dumps(feed))
        for item in feed["highlights"]:
            self.assertIn(item["title"], email.split("## Weather")[0])
            self.assertEqual(html.count('id="' + item["target"] + '"'), 1)
        self.assertNotIn("MARTA begins running", email.split("## Weather")[0])

    def test_no_padding_with_old_or_repeated_news(self):
        facts = {"generated_at": "2026-12-11T12:30:00Z", "local_news": [
            {"title": "Old event", "published_at": "2026-12-01T12:00:00Z", "link": "https://example.org/old"},
            {"title": "Repeat", "link": "https://example.org/repeat"}]}
        previous = {"local_news": [{"title": "Repeat"}]}
        self.assertEqual(build_briefing(facts, previous)["highlights"], [])
