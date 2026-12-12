import assert from "node:assert/strict";
import { test } from "node:test";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { parseStarters, readLineups, syncLineups } from "./lineups.mjs";

const roster = Array.from({ length: 11 }, (_, i) => ({
  starter: true, athlete: { id: String(i + 1), displayName: `Player ${i + 1}` },
}));
const sheet = rows => ({ header: { id: "42" }, rosters: [{ team: { id: "18418" }, roster: rows }] });

test("starters require the correct event and 11 distinct Atlanta players", () => {
  const rows = [...roster, roster[0], { starter: false, athlete: { id: "12", displayName: "Sub" } }];
  assert.equal(parseStarters(sheet(rows), "42").players.length, 11);
  assert.equal(parseStarters(sheet(rows), "99"), null);
  assert.equal(parseStarters(sheet(roster.slice(1)), "42"), null);
  assert.equal(parseStarters(sheet([...roster, { starter: true, athlete: { id: "12", displayName: "Extra" } }]), "42"), null);
});

test("a feed gap preserves the fixture, retries incomplete XIs and skips completed sheets", async t => {
  const dir = pathToFileURL((await mkdtemp(join(tmpdir(), "atl-xi-"))) + "/");
  t.after(() => rm(dir, { recursive: true }));
  let requests = 0;
  const args = {
    dir, years: [2027], seasonForDate: () => ({ id: "2027-sprint" }), localDate: date => date,
    fixtures: [{ eventId: "42", completed: true, date: "2027-02-20", venue: "Home", opponent: "Toronto FC" }],
    get: async url => url.includes("/schedule") ? null : sheet(++requests === 1 ? roster.slice(1) : roster),
  };
  await syncLineups(args);
  assert.equal((await readLineups("2027-sprint", dir))[0].players, undefined);
  await syncLineups(args);
  await syncLineups(args);
  assert.equal(requests, 2);
  assert.equal((await readLineups("2027-sprint", dir))[0].players.length, 11);
});

test("2017–26 match sheets cover all MLS results and competitive cups", async () => {
  const { seasons } = JSON.parse(await readFile(new URL("../historical-data.json", import.meta.url)));
  const ids = new Set();
  for (let year = 2017; year <= 2026; year++) {
    const games = await readLineups(year);
    const schedule = seasons.find(s => s.season === year).fullSchedule;
    const league = games.filter(g => g.league === "usa.1");
    assert.deepEqual(league.map(g => g.date), schedule.map(m => m.date));
    for (const [i, match] of league.entries()) {
      assert.equal(match.opponent, schedule[i].opponent.replace("New York Red Bulls", "Red Bull New York"));
      assert.equal(match.venue, schedule[i].venue);
    }
    for (const match of games) {
      assert.ok(!ids.has(match.id));
      ids.add(match.id);
      assert.equal(match.players.length, 11);
      assert.equal(new Set(match.players.map(p => p.id)).size, 11);
      assert.ok(match.players.every(p => p.id && p.name));
    }
  }
  assert.equal(ids.size, 385);
});
