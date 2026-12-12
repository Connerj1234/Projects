import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { createReader, fromASA, validTable, matchKey } from "./feeds.mjs";
import { readLineups } from "./lineups.mjs";

test("duplicate reads share a request and rate limits stop only the affected provider", async () => {
  let count = 0;
  const read = createReader(async url => {
    count++;
    return url.includes("espn") ? new Response("", { status: 429 }) : Response.json([1]);
  });
  const url = "https://site.api.espn.com/schedule";
  await assert.rejects(read(url), /429/);
  await assert.rejects(read("https://site.web.api.espn.com/roster"), /Paused/);
  const [a,b] = await Promise.all([read("https://other.org"), read("https://other.org")]);
  assert.deepEqual(a, [1]);
  assert.equal(a,b);
  assert.equal(count, 2);
});

test("requests expire even when the feed hangs", async () => {
  const read = createReader((url, {signal}) => new Promise((resolve,reject) => {
    const timer = setTimeout(resolve, 1000);
    signal.addEventListener("abort", () => { clearTimeout(timer); reject(signal.reason); });
  }), 10);
  await assert.rejects(read("https://example.org"), {name:"TimeoutError"});
});

test("ASA uses unique final league games only and rejects partial tables", () => {
  const teams = "ATL CLT CHI CIN CLB DCU MIA MTL NSH NER NYC NYRB ORL PHI TOR ATX COL FCD HOU LAG LAFC MIN POR RSL SD SJE SEA SKC STL VAN"
    .split(" ").map(code => ({team_id:code, team_abbreviation:code, team_name:code}));
  const game = { game_id:"abc", home_team_id:"NYRB", away_team_id:"ATL", home_score:3, away_score:0,
    date_time_utc:"2026-11-07 21:00:00 UTC", knockout_game:false, status:"FullTime" };
  const backup = fromASA(teams, [game,game,{...game,game_id:"cup",knockout_game:true},
    {...game,game_id:"pending",status:"Pending"}], () => true, iso => iso.slice(0,10));
  assert.equal(backup.fixtures.length,1);
  const [result] = backup.fixtures;
  assert.equal(result.score,"0-3");
  assert.equal(result.eventId,undefined);
  const record = {wins:0,draws:0,losses:1};
  const table = backup.standings;
  assert.ok(validTable(table,record));
  assert.ok(!validTable(table,{...record,wins:1}));
  assert.ok(!validTable(table,record,{east:[{team:"ATL",played:2}]}));
  assert.ok(!validTable({...table,west:[]},record));
});

test("published match links use ESPN MLS event IDs for the right opponent, date and venue", async () => {
  const raw = await readFile(new URL("../history-data.js", import.meta.url),"utf8");
  const data = JSON.parse(raw.split(" = ")[1].trim().slice(0,-1));
  let count = 0;
  for (const season of data.historicalSeasons.filter(s => s.season <= 2026)) {
    const games = await readLineups(season.season);
    for (const match of season.fullSchedule) {
      const game = games.find(g => g.league === "usa.1" && g.id === match.eventId);
      assert.ok(game);
      assert.equal(matchKey(game),matchKey(match));
      count++;
    }
  }
  assert.equal(count,347);
});

test("2017–26 season pages preserve both conference rankings and ESPN profiles", async () => {
  const raw = await readFile(new URL("../history-data.js", import.meta.url), "utf8");
  const { historicalSeasons } = JSON.parse(raw.split(" = ")[1].trim().slice(0,-1));
  const counts = [[11,11], [11,12], [12,12], [14,12], [14,13], [14,14], [15,14], [15,14], [15,15], [15,15]];
  for (const [index, sizes] of counts.entries()) {
    const season = historicalSeasons.find(s => s.season === 2017 + index);
    const rows = season.tableSnapshot;
    for (const [i, side] of ["Eastern", "Western"].entries()) {
      const conference = rows.filter(r => r.conference.startsWith(side));
      assert.equal(conference.length, sizes[i]);
      assert.ok(conference.every((r, n) => r.rank === n + 1 && /^\d+$/.test(r.teamId)));
    }
    assert.equal(new Set(rows.map(r => r.teamId)).size, rows.length);
    assert.equal(rows.find(r => r.isAtlanta).rank, parseInt(season.seasonPulse.finish, 10));
    assert.ok(season.rosterStats.length && season.rosterStats.every(p => /^\d+$/.test(p.espnId)));
  }
});
