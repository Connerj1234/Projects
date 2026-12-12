import { syncLineups, readLineups } from "./lineups.mjs";
import { createReader, fromASA, validTable, matchKey, saveFile } from "./feeds.mjs";
import { readFile } from "node:fs/promises";

const TEAM_NAME = "Atlanta United";
const TEAM_ID = "18418";
const LEAGUE = "usa.1";
const ESPN_API_BASE = `https://site.api.espn.com/apis/site/v2/sports/soccer/${LEAGUE}`;
const HISTORICAL_DATA_FILE = new URL("../historical-data.json", import.meta.url);
const UPCOMING_GRACE_MS = 12 * 60 * 60 * 1000;
const MLS_STATS_API_BASE = "https://stats-api.mlssoccer.com";
const MLS_COMPETITION_ID = "MLS-COM-000001";
const MLS_ATLANTA_CLUB_ID = "MLS-CLU-00000A";

const STATIC_SEASON_HISTORY = [
  { season: 2017, record: "15-9-10", points: 55, finish: "4th East", playoffs: "Lost Knockout Round" },
  { season: 2018, record: "21-7-6", points: 69, finish: "2nd East", playoffs: "MLS Cup Champions" },
  { season: 2019, record: "18-12-4", points: 58, finish: "2nd East", playoffs: "Lost Conference Final" },
  { season: 2020, record: "6-13-4", points: 22, finish: "12th East", playoffs: "Did Not Qualify" },
  { season: 2021, record: "13-9-12", points: 51, finish: "5th East", playoffs: "Lost Round One" },
  { season: 2022, record: "10-14-10", points: 40, finish: "11th East", playoffs: "Did Not Qualify" },
  { season: 2023, record: "13-9-12", points: 51, finish: "6th East", playoffs: "Lost Round One" },
  { season: 2024, record: "10-14-10", points: 40, finish: "9th East", playoffs: "Lost Conference Semifinal" },
  { season: 2025, record: "5-16-13", points: 28, finish: "14th East", playoffs: "Did Not Qualify" },
  { season: 2026, record: "9-6-19", points: 33, finish: "13th East", playoffs: "Did Not Qualify" },
];

function parseRecord(recordStr) {
  const match = String(recordStr ?? "").match(/(\d+)-(\d+)-(\d+)/);
  if (!match) return { wins: null, draws: null, losses: null };
  return {
    wins: Number.parseInt(match[1], 10),
    draws: Number.parseInt(match[2], 10),
    losses: Number.parseInt(match[3], 10),
  };
}

function formatHistoricalResult(match) {
  if (!match.completed || !match.outcome) return "-";
  return `${match.score} (${match.outcome})`;
}

function buildHistoricalSeasons(seasonRows, fixturesBySeason, standingsBySeason, rosterBySeason) {
  return seasonRows
    .slice()
    .sort((a, b) => b.season - a.season)
    .map((row) => {
      const season = Number(row.season);
      const record = parseRecord(row.record);
      const fixtures = dedupeFixtures(fixturesBySeason.get(season) ?? []);
      const snapshot = deriveSeasonSnapshot(fixtures);
      const completedCount = fixtures.filter((m) => m.completed && m.outcome).length;
      const pulseRecord =
        completedCount > 0
          ? {
              wins: snapshot.record.wins,
              draws: snapshot.record.draws,
              losses: snapshot.record.losses,
            }
          : record;
      const pulsePoints = completedCount > 0 ? snapshot.stats.points : row.points;
      const standings = standingsBySeason.get(season) ?? { east: [], west: [], atlanta: null };
      const tableSnapshot = [...standings.east, ...standings.west];
      const rosterStats = (rosterBySeason?.get(season) ?? []).slice().sort((a, b) => String(a.name).localeCompare(String(b.name)));

      return {
        season,
        seasonLabel: `${season} MLS Regular Season`,
        seasonPulse: {
          wins: pulseRecord?.wins ?? null,
          draws: pulseRecord?.draws ?? null,
          losses: pulseRecord?.losses ?? null,
          points: pulsePoints ?? null,
          finish: row.finish,
          playoffs: row.playoffs,
        },
        seasonLongStats: {
          goalsFor: completedCount > 0 ? snapshot.stats.goalsFor : null,
          goalsAgainst: completedCount > 0 ? snapshot.stats.goalsAgainst : null,
          homeRecord: completedCount > 0 ? snapshot.stats.homeRecord : null,
          awayRecord: completedCount > 0 ? snapshot.stats.awayRecord : null,
          cleanSheets: completedCount > 0 ? snapshot.stats.cleanSheets : null,
          avgAttendance: completedCount > 0 ? snapshot.stats.avgAttendance : null,
        },
        fullSchedule: fixtures.map((match) => ({
          date: match.date,
          eventId: match.eventId,
          opponent: match.opponent,
          venue: match.venue,
          competition: match.competition,
          result: formatHistoricalResult(match),
        })),
        tableSnapshot,
        rosterStats,
        notes:
          fixtures.length > 0 || tableSnapshot.length > 0 || rosterStats.length > 0
            ? `Loaded ${fixtures.length} fixtures${tableSnapshot.length > 0 ? `, ${tableSnapshot.length} table rows` : ""}${rosterStats.length > 0 ? `, ${rosterStats.length} roster rows` : ""}.`
            : "Historical season feed returned no fixtures/table rows for this season.",
      };
    });
}

async function loadHistoricalDataFromFile() {
  try {
    const raw = await readFile(HISTORICAL_DATA_FILE, "utf8");
    const parsed = JSON.parse(raw);
    const seasons = Array.isArray(parsed?.seasons) ? parsed.seasons : Array.isArray(parsed) ? parsed : null;
    if (seasons?.length) {
      return seasons.map((season) => {
        const scheduleLen = Array.isArray(season?.fullSchedule) ? season.fullSchedule.length : 0;
        const stats = season?.seasonLongStats ?? {};
        const looksLikeEmptyStats =
          scheduleLen === 0 &&
          Number(stats.goalsFor) === 0 &&
          Number(stats.goalsAgainst) === 0 &&
          String(stats.homeRecord ?? "") === "0-0-0" &&
          String(stats.awayRecord ?? "") === "0-0-0";
        if (!looksLikeEmptyStats) return season;
        return {
          ...season,
          seasonLongStats: {
            ...stats,
            goalsFor: null,
            goalsAgainst: null,
            homeRecord: null,
            awayRecord: null,
            cleanSheets: null,
            avgAttendance: null,
          },
        };
      });
    }
    throw new Error("Invalid historical archive");
  } catch (error) {
    throw new Error("Cannot load saved seasons: " + error.message);
  }
}

async function writeHistoricalDataFile(seasons) {
  const output = JSON.stringify(
    {
      generatedAt: new Date().toISOString(),
      seasons,
    },
    null,
    2,
  );
  await saveFile(HISTORICAL_DATA_FILE, `${output}\n`);
}

function normalizeHistoricalSeasonForDiff(season) {
  const table = Array.isArray(season?.tableSnapshot)
    ? season.tableSnapshot
        .slice()
        .sort((a, b) => Number(a?.rank ?? 999) - Number(b?.rank ?? 999) || String(a?.team ?? "").localeCompare(String(b?.team ?? "")))
        .map((row) => ({
          rank: row?.rank ?? null,
          teamId: row?.teamId ?? "",
          team: row?.team ?? "",
          played: row?.played ?? null,
          wins: row?.wins ?? null,
          draws: row?.draws ?? null,
          losses: row?.losses ?? null,
          points: row?.points ?? null,
          goalDiff: row?.goalDiff ?? null,
          conference: row?.conference ?? "",
          isAtlanta: Boolean(row?.isAtlanta),
        }))
    : [];

  const roster = Array.isArray(season?.rosterStats)
    ? season.rosterStats
        .slice()
        .sort((a, b) => String(a?.name ?? "").localeCompare(String(b?.name ?? "")))
        .map((row) => ({
          id: row?.id ?? "",
          name: row?.name ?? "",
          espnId: row?.espnId,
          number: row?.number ?? "",
          position: row?.position ?? "",
          appearances: row?.appearances ?? null,
          starts: row?.starts ?? null,
          goals: row?.goals ?? null,
          assists: row?.assists ?? null,
          minutes: row?.minutes ?? null,
        }))
    : [];

  const schedule = Array.isArray(season?.fullSchedule)
    ? season.fullSchedule.map((match) => ({
        date: match?.date ?? "",
        eventId: match?.eventId,
        source: match?.source,
        attendance: match?.attendance,
        dateISO: match?.dateISO,
        opponent: match?.opponent ?? "",
        venue: match?.venue ?? "",
        competition: match?.competition ?? "",
        result: match?.result ?? "",
      }))
    : [];

  return {
    season: Number(season?.season),
    seasonId: String(season?.seasonId ?? season?.season ?? ""),
    seasonLabel: season?.seasonLabel ?? "",
    expectedRegularSeasonMatches: season?.expectedRegularSeasonMatches ?? null,
    seasonPulse: season?.seasonPulse ?? {},
    seasonLongStats: season?.seasonLongStats ?? {},
    fullSchedule: schedule,
    tableSnapshot: table,
    tableSource: season.tableSource,
    rosterStats: roster,
  };
}

function mergeSeasonHistoryRow(year, existingSeason) {
  const seasonRow = STATIC_SEASON_HISTORY.find((row) => Number(row.season) === Number(year));
  const parsedStaticRecord = seasonRow ? parseRecord(seasonRow.record) : null;
  return {
    static: seasonRow ?? null,
    wins: parsedStaticRecord?.wins ?? existingSeason?.seasonPulse?.wins ?? null,
    draws: parsedStaticRecord?.draws ?? existingSeason?.seasonPulse?.draws ?? null,
    losses: parsedStaticRecord?.losses ?? existingSeason?.seasonPulse?.losses ?? null,
    points: seasonRow?.points ?? existingSeason?.seasonPulse?.points ?? null,
    finish: seasonRow?.finish ?? existingSeason?.seasonPulse?.finish ?? null,
    playoffs: seasonRow?.playoffs ?? existingSeason?.seasonPulse?.playoffs ?? null,
  };
}

function buildInSeasonHistoricalEntry({ definition, fixtures, regularSeasonFixtures, standings, rosterStats, existingSeason }) {
  const year = definition.archiveYear;
  const dedupedFixtures = dedupeFixtures(fixtures ?? []);
  const regularFixtures = dedupeFixtures(regularSeasonFixtures ?? dedupedFixtures);
  const snapshot = deriveSeasonSnapshot(regularFixtures);
  const completedCount = regularFixtures.filter((m) => m.completed && m.outcome).length;
  const seasonDefaults = mergeSeasonHistoryRow(year, existingSeason);
  const tableSnapshot = standings?.east?.length && standings?.west?.length
    ? [...standings.east, ...standings.west] : existingSeason?.tableSnapshot ?? [];
  const incomingRoster = dedupeRosterStats(rosterStats ?? []);
  const existingRoster = dedupeRosterStats(existingSeason?.rosterStats ?? []);
  const sortedRoster =
    incomingRoster.length > 0 && (completedCount === 0 || hasMeaningfulRosterStats(incomingRoster))
      ? incomingRoster
      : existingRoster.length > 0
        ? existingRoster
        : incomingRoster;

  const notes =
    dedupedFixtures.length > 0 || tableSnapshot.length > 0 || sortedRoster.length > 0
      ? `In-season sync: ${dedupedFixtures.length} fixtures${tableSnapshot.length > 0 ? `, ${tableSnapshot.length} table rows` : ""}${sortedRoster.length > 0 ? `, ${sortedRoster.length} roster rows` : ""}.`
      : "In-season sync has no fixture/table/roster rows yet.";

  return {
    season: Number(year),
    seasonId: definition.id,
    seasonLabel: definition.label,
    expectedRegularSeasonMatches: definition.expectedRegularSeasonMatches,
    seasonPulse: {
      wins: completedCount > 0 ? snapshot.record.wins : seasonDefaults.wins,
      draws: completedCount > 0 ? snapshot.record.draws : seasonDefaults.draws,
      losses: completedCount > 0 ? snapshot.record.losses : seasonDefaults.losses,
      points: completedCount > 0 ? snapshot.stats.points : seasonDefaults.points,
      finish: seasonDefaults.finish,
      playoffs: seasonDefaults.playoffs,
    },
    seasonLongStats: {
      goalsFor: completedCount > 0 ? snapshot.stats.goalsFor : null,
      goalsAgainst: completedCount > 0 ? snapshot.stats.goalsAgainst : null,
      homeRecord: completedCount > 0 ? snapshot.stats.homeRecord : null,
      awayRecord: completedCount > 0 ? snapshot.stats.awayRecord : null,
      cleanSheets: completedCount > 0 ? snapshot.stats.cleanSheets : null,
      avgAttendance: completedCount > 0 ? snapshot.stats.avgAttendance ?? existingSeason?.seasonLongStats?.avgAttendance : null,
    },
    fullSchedule: dedupedFixtures.map((match) => ({
      date: match.date,
      eventId: match.eventId,
      source: match.source,
      attendance: match.attendance > 0 ? match.attendance : undefined,
      dateISO: match.dateISO,
      opponent: match.opponent,
      venue: match.venue,
      competition: match.competition,
      result: formatHistoricalResult(match),
    })),
    tableSnapshot,
    tableSource: standings?.source,
    rosterStats: sortedRoster,
    notes: existingSeason?.notes?.startsWith("https://") ? existingSeason.notes : notes,
  };
}

function upsertSeasonIfChanged(existingSeasons, nextSeason) {
  const seasons = Array.isArray(existingSeasons) ? existingSeasons.slice() : [];
  const seasonKey = (row) => String(row?.seasonId ?? row?.season ?? "");
  const idx = seasons.findIndex((row) => seasonKey(row) === seasonKey(nextSeason));
  const sorted = (rows) => rows.slice().sort((a, b) => Number(b?.season) - Number(a?.season));

  if (idx < 0) {
    return {
      seasons: sorted([...seasons, nextSeason]),
      changed: true,
      action: "inserted",
    };
  }

  const currentNorm = normalizeHistoricalSeasonForDiff(seasons[idx]);
  const nextNorm = normalizeHistoricalSeasonForDiff(nextSeason);
  if (JSON.stringify(currentNorm) === JSON.stringify(nextNorm)) {
    return {
      seasons: sorted(seasons),
      changed: false,
      action: "unchanged",
    };
  }

  seasons[idx] = nextSeason;
  return {
    seasons: sorted(seasons),
    changed: true,
    action: "updated",
  };
}

const fetchJson = createReader();

async function fetchJsonSafe(url, fallback = {}) {
  try {
    return await fetchJson(url);
  } catch {
    return fallback;
  }
}

async function fetchTextSafe(url, fallback = "") {
  return fetchJson(url, "text").catch(() => fallback);
}

function decodeHtmlEntities(text) {
  return String(text ?? "")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'");
}

function stripHtml(text) {
  return decodeHtmlEntities(String(text ?? "").replace(/<[^>]+>/g, "").replace(/\s+/g, " ").trim());
}

function collectEventLikeNodes(root) {
  const seen = new Set();
  const out = [];

  function walk(node) {
    if (!node || typeof node !== "object") return;
    if (seen.has(node)) return;
    seen.add(node);

    if (Array.isArray(node)) {
      for (const item of node) walk(item);
      return;
    }

    if (typeof node.date === "string" && (Array.isArray(node.competitions) || node.status)) {
      out.push(node);
    }

    for (const value of Object.values(node)) {
      walk(value);
    }
  }

  walk(root);
  return out;
}

function extractFixturesFromPayload(payload) {
  const explicit = [
    ...(Array.isArray(payload?.events) ? payload.events : []),
    ...(Array.isArray(payload?.team?.nextEvent) ? payload.team.nextEvent : []),
    ...(Array.isArray(payload?.nextEvent) ? payload.nextEvent : []),
  ];
  const discovered = collectEventLikeNodes(payload);
  return dedupeFixtures([...explicit, ...discovered].map(parseFixture).filter(Boolean));
}

function getCompetitors(event) {
  return event?.competitions?.[0]?.competitors ?? [];
}

function parseTeamId(competitor) {
  return String(competitor?.id ?? competitor?.team?.id ?? "");
}

function isAtlantaCompetitor(competitor) {
  const idMatch = parseTeamId(competitor) === TEAM_ID;
  const name = `${competitor?.team?.displayName ?? competitor?.team?.name ?? ""}`;
  const nameMatch = /atlanta united/i.test(name);
  return idMatch || nameMatch;
}

function parseScore(value) {
  const raw = value && typeof value === "object" ? (value.value ?? value.displayValue) : value;
  if (raw == null || !/^\d+$/.test(String(raw).trim())) return null;
  return Number(raw);
}

const atlantaDate = new Intl.DateTimeFormat("en-US", {
  timeZone: "America/New_York", year: "numeric", month: "2-digit", day: "2-digit",
});

function formatAtlantaMatchDate(dateISO) {
  const parts = atlantaDate.formatToParts(new Date(dateISO));
  const get = (type) => parts.find((part) => part.type === type)?.value;
  return `${get("year")}-${get("month")}-${get("day")}`;
}

function parseFixture(event) {
  const competitors = getCompetitors(event);
  const atl = competitors.find(isAtlantaCompetitor);
  if (!atl) return null;

  const opp = competitors.find((c) => c !== atl);
  if (!opp) return null;

  const dateISO = event?.date;
  const parsed = Date.parse(dateISO ?? "");
  if (!Number.isFinite(parsed)) return null;

  const atlScore = parseScore(atl?.score);
  const oppScore = parseScore(opp?.score);
  const hasScore = Number.isFinite(atlScore) && Number.isFinite(oppScore);
  const status = event.status?.type ?? event.competitions?.[0]?.status?.type;
  const statusState = String(status?.state ?? "").toLowerCase();
  const isPostState = statusState === "post" || statusState === "final";


  const completed = hasScore && (status?.completed === true || isPostState);
  let outcome = null;
  if (hasScore && completed) {
    if (atlScore > oppScore) outcome = "Win";
    if (atlScore === oppScore) outcome = "Draw";
    if (atlScore < oppScore) outcome = "Loss";
  }

  const competition = event?.league?.name || event?.competitions?.[0]?.type?.text || "MLS";
  const broadcasts = event?.competitions?.[0]?.broadcasts ?? [];
  const broadcast = broadcasts
    .flatMap((b) => b?.names ?? [])
    .filter(Boolean)
    .join(", ");
  const attendanceRaw = event?.competitions?.[0]?.attendance;
  const attendance = Number.isFinite(Number(attendanceRaw)) ? Number(attendanceRaw) : null;

  return {
    eventId: event.id,
    dateISO,
    date: formatAtlantaMatchDate(dateISO),
    opponent: opp?.team?.displayName || "Unknown",
    venue: atl?.homeAway === "home" ? "Home" : "Away",
    venueFull: event?.competitions?.[0]?.venue?.fullName || (atl?.homeAway === "home" ? "Home" : "Away"),
    competition,
    broadcast: broadcast || "Apple TV",
    completed,
    outcome,
    atlScore,
    oppScore,
    score: hasScore ? `${atlScore}-${oppScore}` : "-",
    attendance,
  };
}

function dedupeFixtures(fixtures) {
  const map = new Map();
  for (const fixture of fixtures) {
    const key = matchKey(fixture);
    const existing = map.get(key);
    if (!existing || isBetterFixture(fixture, existing)) {
      map.set(key, fixture);
    }
  }
  return [...map.values()].sort((a, b) => Date.parse(a.dateISO) - Date.parse(b.dateISO));
}

function restoreHistoricalScores(fixtures, historicalSeason) {
  const saved = Array.isArray(historicalSeason?.fullSchedule) ? historicalSeason.fullSchedule : [];
  return fixtures.map((fixture) => {
    if (fixture.completed && fixture.outcome) return fixture;
    const fixtureDay = Date.parse(fixture.date);
    const match = saved.find((row) => {
      const savedDay = Date.parse(row?.date);
      return row?.opponent === fixture.opponent && row?.venue === fixture.venue &&
        Number.isFinite(savedDay) && Math.abs(savedDay - fixtureDay) <= 2 * 86400000 &&
        /^\d+-\d+ \((Win|Draw|Loss)\)$/.test(row?.result ?? "");
    });
    if (!match) return fixture;
    const [, atlScore, oppScore, outcome] = match.result.match(/^(\d+)-(\d+) \((Win|Draw|Loss)\)$/);
    return { ...fixture, source: match.source, completed: true, outcome, atlScore: Number(atlScore),
      oppScore: Number(oppScore), score: `${atlScore}-${oppScore}` };
  });
}

function fixtureQuality(fixture) {
  const hasScore = Number.isFinite(fixture?.atlScore) && Number.isFinite(fixture?.oppScore);
  let score = 0;
  if (fixture?.completed) score += 50;
  if (hasScore) score += 30;
  if (fixture?.outcome) score += 20;
  if (Number.isFinite(fixture?.attendance)) score += 5;
  if (fixture?.broadcast && fixture.broadcast !== "Apple TV") score += 2;
  if (fixture?.venueFull && !/^(Home|Away)$/i.test(fixture.venueFull)) score += 2;
  if (fixture?.competition && fixture.competition !== "MLS") score += 1;
  return score;
}

function isBetterFixture(candidate, existing) {
  const candidateQuality = fixtureQuality(candidate);
  const existingQuality = fixtureQuality(existing);
  if (candidateQuality !== existingQuality) return candidateQuality > existingQuality;

  const candidateDate = Date.parse(candidate?.dateISO ?? "");
  const existingDate = Date.parse(existing?.dateISO ?? "");
  if (Number.isFinite(candidateDate) && Number.isFinite(existingDate) && candidateDate !== existingDate) {
    return candidateDate > existingDate;
  }

  return false;
}

function isUpcomingFixture(fixture, nowMs = Date.now()) {
  const kickoffMs = Date.parse(fixture?.dateISO ?? "");
  if (!Number.isFinite(kickoffMs)) return false;
  if (fixture?.completed) return false;
  if (kickoffMs < nowMs - UPCOMING_GRACE_MS) return false;
  return kickoffMs >= nowMs - UPCOMING_GRACE_MS;
}

function getSeasonDefinitionForDate(dateValue) {
  const date = new Date(dateValue);
  if (!Number.isFinite(date.getTime())) return null;
  const year = date.getUTCFullYear();
  const month = date.getUTCMonth();

  if (year < 2027) {
    return {
      id: String(year),
      archiveYear: year,
      queryYear: year,
      label: `${year} MLS Regular Season`,
      expectedRegularSeasonMatches: 34,
      playoffLineRank: 9,
      sortValue: Date.UTC(year, 0, 1),
    };
  }

  if (year === 2027 && month < 6) {
    return {
      id: "2027-sprint",
      archiveYear: 2027,
      queryYear: 2027,
      label: "2027 MLS Sprint Season",
      expectedRegularSeasonMatches: 14,
      playoffLineRank: 8,
      sortValue: Date.UTC(2027, 1, 1),
    };
  }

  const startYear = month >= 6 ? year : year - 1;
  const endYear = startYear + 1;
  return {
    id: `${startYear}-${String(endYear).slice(-2)}`,
    archiveYear: endYear,
    queryYear: startYear,
    label: `${startYear}-${String(endYear).slice(-2)} MLS Regular Season`,
    expectedRegularSeasonMatches: 34,
    playoffLineRank: null,
    sortValue: Date.UTC(startYear, 6, 1),
  };
}

function validateSeasonRouting() {
  const scoredFixture = parseFixture({
    date: "2026-09-20T00:00:00Z",
    status: { type: { completed: true } },
    competitions: [{ competitors: [
      { id: TEAM_ID, homeAway: "away", team: { displayName: TEAM_NAME }, score: { value: 1, displayValue: "1" } },
      { id: "9723", homeAway: "home", team: { displayName: "Portland Timbers" }, score: { displayValue: "0" } },
    ] }],
  });
  if (!scoredFixture?.completed || scoredFixture.score !== "1-0" || scoredFixture.outcome !== "Win" || scoredFixture.date !== "2026-09-19") {
    throw new Error(`Object score parsing check failed: ${JSON.stringify(scoredFixture)}`);
  }
  const restored = restoreHistoricalScores(
    [{ ...scoredFixture, date: "2026-09-20", completed: false, outcome: null, score: "-" }],
    { fullSchedule: [{ date: "2026-09-19", opponent: "Portland Timbers", venue: "Away", result: "1-0 (Win)" }] },
  )[0];
  if (!restored.completed || restored.score !== "1-0" || restored.outcome !== "Win") {
    throw new Error(`Saved result recovery check failed: ${JSON.stringify(restored)}`);
  }

  const cases = [
    ["2026-10-01T00:00:00Z", "2026", 2026, 34, 9],
    ["2027-03-01T00:00:00Z", "2027-sprint", 2027, 14, 8],
    ["2027-07-15T00:00:00Z", "2027-28", 2028, 34, null],
    ["2028-03-01T00:00:00Z", "2027-28", 2028, 34, null],
    ["2028-08-01T00:00:00Z", "2028-29", 2029, 34, null],
  ];

  for (const [date, id, archiveYear, matches, playoffLine] of cases) {
    const actual = getSeasonDefinitionForDate(date);
    if (
      actual?.id !== id ||
      actual?.archiveYear !== archiveYear ||
      actual?.expectedRegularSeasonMatches !== matches ||
      actual?.playoffLineRank !== playoffLine
    ) {
      throw new Error(`Season routing check failed for ${date}: ${JSON.stringify(actual)}`);
    }
  }

  const fakeFixture = (date, completed) => ({ date, dateISO: `${date}T23:30:00Z`, completed });
  const crossYear = pickActiveSeason([
    ...Array.from({ length: 14 }, (_, index) => fakeFixture(`2027-04-${String(index + 1).padStart(2, "0")}`, true)),
    fakeFixture("2027-07-24", true),
    fakeFixture("2028-02-05", false),
  ]);
  if (crossYear.id !== "2027-28" || crossYear.archiveYear !== 2028 || crossYear.fixtures.length !== 2) {
    throw new Error(`Cross-year grouping check failed: ${JSON.stringify(crossYear)}`);
  }

  const sprint = Array.from({ length: 14 }, (_, i) => ({
    ...scoredFixture, ...fakeFixture(`2027-04-${String(i + 1).padStart(2, "0")}`, true),
  }));
  const previous = {
    season: 2027, seasonId: "2027-sprint", seasonPulse: {}, seasonLongStats: {},
    fullSchedule: sprint.map((f, i) => ({ ...f, result: i === 13 ? "-" : "1-0 (Win)" })),
  };
  if (syncPreviousSeason([previous], crossYear, sprint.slice(1)) ||
      !syncPreviousSeason([previous], crossYear, sprint) ||
      previous.seasonPulse.points !== 42 || previous.fullSchedule.at(-1).result !== "1-0 (Win)" ||
      syncPreviousSeason([previous], crossYear, sprint)) {
    throw new Error("Final result rollover check failed");
  }
  console.log(`Season routing checks passed (${cases.length} calendar cases + cross-year grouping + finale rollover).`);
}

async function loadSeasonFixtures(seasonYear, daily = false) {
  const urls = [
    `${ESPN_API_BASE}/teams/${TEAM_ID}/schedule?season=${seasonYear}`,
    `${ESPN_API_BASE}/teams/${TEAM_ID}/schedule?season=${seasonYear}&seasontype=2`,
    `${ESPN_API_BASE}/teams/${TEAM_ID}/schedule?season=${seasonYear}&seasontype=1`,
    `https://site.web.api.espn.com/apis/v2/sports/soccer/${LEAGUE}/teams/${TEAM_ID}/schedule?season=${seasonYear}`,
    `https://site.web.api.espn.com/apis/v2/sports/soccer/${LEAGUE}/teams/${TEAM_ID}/schedule?season=${seasonYear}&seasontype=2`,
  ];

  const all = [];
  for (const url of daily ? urls.slice(0, 2) : urls) {
    try {
      const payload = await fetchJson(url);
      all.push(...extractFixturesFromPayload(payload));
      if (daily && all.length) break;
    } catch {
      // keep going; some variants may not exist for this sport/season
    }
  }

  return dedupeFixtures(all);
}

async function loadSeasonFixturesHistorical(seasonYear) {
  const [seasonFixtures, rangeFixtures] = await Promise.all([
    loadSeasonFixtures(seasonYear),
    loadLeagueFixturesRange(
      new Date(Date.UTC(seasonYear, 0, 1)),
      new Date(Date.UTC(seasonYear, 11, 31)),
    ),
  ]);

  return dedupeFixtures([...seasonFixtures, ...rangeFixtures]);
}

function formatDateYYYYMMDD(date) {
  const y = date.getUTCFullYear();
  const m = String(date.getUTCMonth() + 1).padStart(2, "0");
  const d = String(date.getUTCDate()).padStart(2, "0");
  return `${y}${m}${d}`;
}

async function loadLeagueFixturesRange(fromDate, toDate) {
  const all = [];
  const startMs = Date.UTC(fromDate.getUTCFullYear(), fromDate.getUTCMonth(), fromDate.getUTCDate());
  const endMs = Date.UTC(toDate.getUTCFullYear(), toDate.getUTCMonth(), toDate.getUTCDate());
  const dayMs = 24 * 60 * 60 * 1000;
  const windowDays = 21;
  const urls = [];

  for (let cursor = startMs; cursor <= endMs; cursor += windowDays * dayMs) {
    const windowStart = new Date(cursor);
    const windowEnd = new Date(Math.min(endMs, cursor + (windowDays - 1) * dayMs));
    const from = formatDateYYYYMMDD(windowStart);
    const to = formatDateYYYYMMDD(windowEnd);
    const url = `${ESPN_API_BASE}/scoreboard?dates=${from}-${to}&limit=1000`;
    urls.push(url);
  }

  for (let i = 0; i < urls.length; i += 3) {
    const pages = await Promise.all(urls.slice(i, i + 3).map(url => fetchJsonSafe(url, {})));
    for (const page of pages) all.push(...(page.events ?? []).map(parseFixture).filter(Boolean));
  }

  return dedupeFixtures(all);
}

function pickActiveSeason(fixtures) {
  if (fixtures.length === 0) {
    throw new Error("No fixtures returned by ESPN endpoints.");
  }

  const bySeason = new Map();
  for (const fixture of fixtures) {
    const definition = getSeasonDefinitionForDate(fixture.dateISO ?? fixture.date);
    if (!definition) continue;
    if (!bySeason.has(definition.id)) bySeason.set(definition.id, { definition, fixtures: [] });
    bySeason.get(definition.id).fixtures.push(fixture);
  }

  const now = Date.now();
  const upcoming = fixtures
    .filter((f) => isUpcomingFixture(f, now))
    .sort((a, b) => Date.parse(a.dateISO) - Date.parse(b.dateISO));

  if (upcoming.length > 0) {
    const definition = getSeasonDefinitionForDate(upcoming[0].dateISO ?? upcoming[0].date);
    const seasonFixtures = bySeason.get(definition?.id)?.fixtures ?? [];
    return {
      ...definition,
      year: definition.archiveYear,
      label: `${definition.label}${seasonFixtures.some((f) => f.completed) ? "" : " (Upcoming)"}`,
      fixtures: seasonFixtures,
    };
  }

  const currentDefinition = getSeasonDefinitionForDate(new Date(now));
  const current = bySeason.get(currentDefinition?.id)?.fixtures ?? [];
  if (current.length > 0 && currentDefinition) {
    return {
      ...currentDefinition,
      year: currentDefinition.archiveYear,
      label: currentDefinition.label,
      fixtures: current,
    };
  }

  const latest = [...bySeason.values()].sort((a, b) => b.definition.sortValue - a.definition.sortValue)[0];
  return {
    ...latest.definition,
    year: latest.definition.archiveYear,
    label: `${latest.definition.label} (Latest Completed)`,
    fixtures: latest.fixtures,
  };
}

function deriveSeasonSnapshot(fixtures) {
  const completed = fixtures.filter((f) => f.completed && f.outcome);

  let wins = 0;
  let draws = 0;
  let losses = 0;
  let goalsFor = 0;
  let goalsAgainst = 0;
  let cleanSheets = 0;
  let homeWins = 0;
  let homeDraws = 0;
  let homeLosses = 0;
  let awayWins = 0;
  let awayDraws = 0;
  let awayLosses = 0;
  let homeAttendanceTotal = 0;
  let homeAttendanceMatches = 0;

  for (const match of completed) {
    if (match.outcome === "Win") wins += 1;
    if (match.outcome === "Draw") draws += 1;
    if (match.outcome === "Loss") losses += 1;

    goalsFor += match.atlScore ?? 0;
    goalsAgainst += match.oppScore ?? 0;
    if ((match.oppScore ?? 1) === 0) cleanSheets += 1;

    if (match.venue === "Home") {
      if (match.outcome === "Win") homeWins += 1;
      if (match.outcome === "Draw") homeDraws += 1;
      if (match.outcome === "Loss") homeLosses += 1;
      if (Number.isFinite(match.attendance) && match.attendance > 0) {
        homeAttendanceTotal += match.attendance;
        homeAttendanceMatches += 1;
      }
    } else {
      if (match.outcome === "Win") awayWins += 1;
      if (match.outcome === "Draw") awayDraws += 1;
      if (match.outcome === "Loss") awayLosses += 1;
    }
  }

  return {
    record: { wins, draws, losses },
    stats: {
      points: wins * 3 + draws,
      goalsFor,
      goalsAgainst,
      homeRecord: `${homeWins}-${homeDraws}-${homeLosses}`,
      awayRecord: `${awayWins}-${awayDraws}-${awayLosses}`,
      cleanSheets,
      avgAttendance: homeAttendanceMatches > 0 && homeAttendanceMatches === homeWins + homeDraws + homeLosses
        ? Math.round(homeAttendanceTotal / homeAttendanceMatches) : null,
    },
    formLastFive: completed
      .slice(-5)
      .reverse()
      .map((m) => m.outcome.charAt(0).toUpperCase()),
    results: completed
      .slice()
      .reverse()
      .map((m) => ({
        date: m.date,
        eventId: m.eventId,
        source: m.source,
        opponent: m.opponent,
        venue: m.venue,
        score: m.score,
        outcome: m.outcome,
      })),
  };
}

function buildSeasonProgress(fixtures, matchLimit = null) {
  let points = 0;
  let match = 0;

  const completed = fixtures
    .filter((fixture) => fixture.completed && fixture.outcome)
    .sort((a, b) => Date.parse(a.dateISO ?? a.date) - Date.parse(b.dateISO ?? b.date));
  const regularSeason = Number.isFinite(Number(matchLimit)) ? completed.slice(0, Number(matchLimit)) : completed;

  return regularSeason
    .map((fixture) => {
      match += 1;
      points += fixture.outcome === "Win" ? 3 : fixture.outcome === "Draw" ? 1 : 0;
      return {
        match,
        date: fixture.date,
        opponent: fixture.opponent,
        result: fixture.score ? `${fixture.score} (${fixture.outcome})` : fixture.outcome,
        points,
      };
    });
}

function pickNextMatch(fixtures) {
  const now = Date.now();
  const upcoming = fixtures
    .filter((f) => isUpcomingFixture(f, now))
    .sort((a, b) => Date.parse(a.dateISO) - Date.parse(b.dateISO));

  if (upcoming.length === 0) return null;
  const next = upcoming[0];

  return {
    opponent: next.opponent,
    dateISO: next.dateISO,
    competition: next.competition,
    venue: next.venue,
    stadium: next.venueFull !== next.venue ? next.venueFull : null,
    broadcast: next.broadcast,
  };
}

function parseStatValue(raw) {
  if (raw == null) return null;
  if (typeof raw === "number") {
    return Number.isFinite(raw) ? raw : null;
  }
  const str = String(raw).trim();
  if (!str) return null;
  if (/^(-|--|n\/a|null|undefined)$/i.test(str)) return null;

  const compact = str.replace(/,/g, "");
  const asNumber = Number(compact);
  if (Number.isFinite(asNumber)) return asNumber;

  const numericMatch = compact.match(/-?\d+(?:\.\d+)?/);
  if (numericMatch) {
    const extracted = Number(numericMatch[0]);
    if (Number.isFinite(extracted)) return extracted;
  }

  return null;
}

function toNumber(value) {
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

function sortConferenceRows(rows) {
  const sorted = rows
    .slice()
    .sort((a, b) => {
      const pointsDiff = (toNumber(b?.points) ?? -9999) - (toNumber(a?.points) ?? -9999);
      if (pointsDiff !== 0) return pointsDiff;

      const winsDiff = (toNumber(b?.wins) ?? -9999) - (toNumber(a?.wins) ?? -9999);
      if (winsDiff !== 0) return winsDiff;

      const gdDiff = (toNumber(b?.goalDiff) ?? -9999) - (toNumber(a?.goalDiff) ?? -9999);
      if (gdDiff !== 0) return gdDiff;

      const playedDiff = (toNumber(a?.played) ?? 9999) - (toNumber(b?.played) ?? 9999);
      if (playedDiff !== 0) return playedDiff;

      return String(a?.team ?? "").localeCompare(String(b?.team ?? ""));
    });

  return sorted.map((row, idx) => ({ ...row, rank: idx + 1 }));
}

function parseStandingsRows(rows, conferenceName) {
  const parsed = rows.map((row) => {
    const team = row?.team ?? {};
    const stats = row?.stats ?? [];

    const findStat = (...keys) => {
      const hit = stats.find((s) => keys.includes(s?.name) || keys.includes(s?.abbreviation));
      return hit ? parseStatValue(hit.displayValue ?? hit.value) : null;
    };

    const wins = findStat("wins", "W");
    const draws = findStat("ties", "draws", "D");
    const losses = findStat("losses", "L");
    const points = findStat("points", "P", "PTS");
    const gamesPlayed = findStat("gamesPlayed", "GP");
    const goalDiff = findStat("pointDifferential", "GD", "DIFF");

    return {
      rank: findStat("rank"),
      teamId: String(team?.id ?? ""),
      team: team?.displayName || team?.shortDisplayName || "Unknown",
      played: gamesPlayed,
      wins,
      draws,
      losses,
      points,
      goalDiff,
      conference: conferenceName,
      isAtlanta: String(team?.id ?? "") === TEAM_ID,
    };
  });

  // Preserve league tiebreaks and seasons ranked by points per game.
  if (parsed.every(r => Number.isInteger(r.rank) && r.rank > 0 && r.rank <= parsed.length) &&
      new Set(parsed.map(r => r.rank)).size === parsed.length) return parsed.sort((a,b) => a.rank - b.rank);
  return sortConferenceRows(parsed);
}

function flattenStandingsGroups(standingsPayload) {
  const normalized = [];

  function visit(node, fallbackName = "Conference") {
    if (!node || typeof node !== "object") return;

    const name = node?.name || node?.abbreviation || fallbackName;
    const entries = node?.standings?.entries ?? node?.entries ?? [];
    if (Array.isArray(entries) && entries.length > 0) {
      normalized.push({
        conference: name,
        rows: parseStandingsRows(entries, name),
      });
    }

    const children = [
      ...(Array.isArray(node?.children) ? node.children : []),
      ...(Array.isArray(node?.groups) ? node.groups : []),
      ...(Array.isArray(node?.standings?.groups) ? node.standings.groups : []),
    ];

    for (const child of children) {
      visit(child, name);
    }
  }

  visit(standingsPayload, "League");

  const byName = new Map();
  for (const item of normalized) {
    const key = item.conference.toLowerCase();
    const existing = byName.get(key);
    if (!existing || item.rows.length > existing.rows.length) {
      byName.set(key, item);
    }
  }

  return [...byName.values()];
}

async function loadStandingsSnapshot(primarySeasonYear, fallbackSeasonYear, record, previous) {
  const seasonYears = [...new Set([primarySeasonYear, fallbackSeasonYear].map(Number).filter(Number.isFinite))];
  const urls = [
    ...seasonYears.map(year => `https://site.api.espn.com/apis/v2/sports/soccer/${LEAGUE}/standings?season=${year}`),
    `${ESPN_API_BASE}/standings`,
    `https://site.web.api.espn.com/apis/v2/sports/soccer/${LEAGUE}/standings`,
    ...seasonYears.flatMap((seasonYear) => [
      `${ESPN_API_BASE}/standings?season=${seasonYear}`,
      `${ESPN_API_BASE}/standings?season=${seasonYear}&seasontype=2`,
      `https://site.web.api.espn.com/apis/v2/sports/soccer/${LEAGUE}/standings?season=${seasonYear}`,
      `https://site.web.api.espn.com/apis/v2/sports/soccer/${LEAGUE}/standings?season=${seasonYear}&seasontype=2`,
    ]),
  ];

  for (const url of urls) {
    const payload = await fetchJsonSafe(url, null);
    if (!payload) continue;
    const conferences = flattenStandingsGroups(payload);
    const east = conferences.find((c) => /east/i.test(c.conference));
    const west = conferences.find((c) => /west/i.test(c.conference));
    const atlantaRow = [...(east?.rows ?? []), ...(west?.rows ?? [])].find((r) => r.isAtlanta) ?? null;

    if (validTable({ east: east?.rows, west: west?.rows, atlanta: atlantaRow }, record, previous)) {
      return {
        east: east?.rows ?? [],
        west: west?.rows ?? [],
        atlanta: atlantaRow,
        generatedAt: new Date().toISOString(),
      };
    }
  }

  return {
    east: [],
    west: [],
    atlanta: null,
    generatedAt: new Date().toISOString(),
  };
}

async function loadStandingsSnapshotForSeason(seasonYear) {
  const urls = [
    `https://site.api.espn.com/apis/v2/sports/soccer/${LEAGUE}/standings?season=${seasonYear}`,
    `${ESPN_API_BASE}/standings?season=${seasonYear}`,
    `${ESPN_API_BASE}/standings?season=${seasonYear}&seasontype=2`,
    `https://site.web.api.espn.com/apis/v2/sports/soccer/${LEAGUE}/standings?season=${seasonYear}`,
    `https://site.web.api.espn.com/apis/v2/sports/soccer/${LEAGUE}/standings?season=${seasonYear}&seasontype=2`,
  ];

  for (const url of urls) {
    const payload = await fetchJsonSafe(url, null);
    if (!payload) continue;

    const conferences = flattenStandingsGroups(payload);
    const east = conferences.find((c) => /east/i.test(c.conference));
    const west = conferences.find((c) => /west/i.test(c.conference));
    const atlantaRow = [...(east?.rows ?? []), ...(west?.rows ?? [])].find((r) => r.isAtlanta) ?? null;

    if (east?.rows?.length && west?.rows?.length && atlantaRow) {
      return {
        east: east?.rows ?? [],
        west: west?.rows ?? [],
        atlanta: atlantaRow,
        generatedAt: new Date().toISOString(),
      };
    }
  }

  return {
    east: [],
    west: [],
    atlanta: null,
    generatedAt: new Date().toISOString(),
  };
}

function buildQuickSnapshot(seasonFixtures, allFixtures, standings, playoffLineRank = 9) {
  const completed = seasonFixtures.filter((m) => m.completed && m.outcome);
  const last5 = completed.slice(-5);
  const gamesSampled = last5.length;
  const pointsLast5 = last5.reduce((sum, m) => sum + (m.outcome === "Win" ? 3 : m.outcome === "Draw" ? 1 : 0), 0);
  const formMaxPoints = gamesSampled > 0 ? gamesSampled * 3 : null;
  const goalDiffLast5 = last5.reduce((sum, m) => sum + ((m.atlScore ?? 0) - (m.oppScore ?? 0)), 0);
  const cleanSheetsLastN = last5.reduce((sum, m) => sum + ((m.oppScore ?? 1) === 0 ? 1 : 0), 0);
  const wdlLast5 = last5.reduce(
    (acc, m) => {
      if (m.outcome === "Win") acc.wins += 1;
      if (m.outcome === "Draw") acc.draws += 1;
      if (m.outcome === "Loss") acc.losses += 1;
      return acc;
    },
    { wins: 0, draws: 0, losses: 0 },
  );

  const now = Date.now();
  const seasonUpcoming = seasonFixtures
    .filter((f) => isUpcomingFixture(f, now))
    .sort((a, b) => Date.parse(a.dateISO) - Date.parse(b.dateISO));
  const allUpcoming = allFixtures
    .filter((f) => isUpcomingFixture(f, now))
    .sort((a, b) => Date.parse(a.dateISO) - Date.parse(b.dateISO));
  const upcoming = dedupeFixtures([...seasonUpcoming, ...allUpcoming])
    .slice(0, 3)
    .map((m) => ({
      opponent: m.opponent,
      dateISO: m.dateISO,
      venue: m.venue,
      competition: m.competition,
    }));

  const eastRows = standings?.east ?? [];
  const atlanta = standings?.atlanta;
  const hasKnownPlayoffLine = Number.isFinite(playoffLineRank);
  const playoffLineTeam = hasKnownPlayoffLine
    ? eastRows.find((r) => Number(r.rank) === Number(playoffLineRank)) ?? null
    : null;
  const atlPoints = toNumber(atlanta?.points);
  const linePoints = toNumber(playoffLineTeam?.points);
  const atlPlayed = toNumber(atlanta?.played);
  const linePlayed = toNumber(playoffLineTeam?.played);

  const playoffSnapshot =
    hasKnownPlayoffLine && atlanta && /east/i.test(atlanta.conference || "")
      ? {
          conference: "East",
          rank: toNumber(atlanta.rank),
          points: atlPoints,
          lineRank: playoffLineRank,
          linePoints,
          pointsFromLine:
            atlPoints != null && linePoints != null ? atlPoints - linePoints : null,
          gamesInHand:
            atlPlayed != null && linePlayed != null ? linePlayed - atlPlayed : null,
        }
      : null;

  return {
    formTrend: {
      pointsLast5,
      goalDiffLast5,
      formRatingOutOf5: formMaxPoints ? Number(((pointsLast5 / formMaxPoints) * 5).toFixed(1)) : null,
      goalDiffPerMatch: gamesSampled > 0 ? Number((goalDiffLast5 / gamesSampled).toFixed(2)) : null,
      pointsPerMatchLastN: gamesSampled > 0 ? Number((pointsLast5 / gamesSampled).toFixed(2)) : null,
      gamesSampled,
      cleanSheetsLastN,
      wdlLast5,
    },
    nextThree: upcoming,
    playoffLine: playoffSnapshot,
  };
}

function flattenRosterGroups(payload) {
  const all = [];
  const seen = new Set();

  function walk(node) {
    if (!node || typeof node !== "object") return;
    if (seen.has(node)) return;
    seen.add(node);

    if (Array.isArray(node)) {
      for (const item of node) walk(item);
      return;
    }

    const looksLikeAthlete =
      node?.id != null &&
      (node?.displayName || node?.shortName || node?.fullName) &&
      (node?.position || node?.jersey != null || node?.headshot || node?.links);
    if (looksLikeAthlete) {
      all.push(node);
    }

    const collections = [
      ...(Array.isArray(node?.athletes) ? [node.athletes] : []),
      ...(Array.isArray(node?.items) ? [node.items] : []),
      ...(Array.isArray(node?.roster) ? [node.roster] : []),
      ...(Array.isArray(node?.players) ? [node.players] : []),
    ];
    for (const list of collections) walk(list);

    for (const value of Object.values(node)) {
      if (value && typeof value === "object") walk(value);
    }
  }

  walk(payload);
  return all;
}

function collectAthleteStats(node, map) {
  if (!node || typeof node !== "object") return;

  if (Array.isArray(node)) {
    for (const item of node) collectAthleteStats(item, map);
    return;
  }

  const athlete =
    node?.athlete ??
    node?.player ??
    (node?.id != null && (node?.displayName || node?.shortName || node?.fullName) ? node : null);
  const id = String(athlete?.id ?? "");
  if (id) {
    const curr = map.get(id) ?? {};

    const applyStat = (rawKey, rawValue) => {
      const key = String(rawKey ?? "")
        .toLowerCase()
        .replace(/[^a-z]/g, "");
      const val = parseStatValue(rawValue);
      if (!key || val == null) return;
      if (/(^appearances$|^gamesplayed$|^matches$|^apps$|^gp$|^mp$)/.test(key)) {
        curr.appearances = pickBetterNumericStat(curr.appearances, val);
      }
      if (/(^starts$|^gamesstarted$|^startsplayed$|^gs$)/.test(key)) {
        curr.starts = pickBetterNumericStat(curr.starts, val);
      }
      if (/(^goals$|^goalsscored$|^g$)/.test(key)) {
        curr.goals = pickBetterNumericStat(curr.goals, val);
      }
      if (/^assists$/.test(key)) {
        curr.assists = pickBetterNumericStat(curr.assists, val);
      }
      if (/(^minutes$|^mins$|^timeplayed$|^min$|^minutesplayed$|^totalminutes$)/.test(key)) {
        curr.minutes = pickBetterNumericStat(curr.minutes, val);
      }
    };

    const consumeStatsSource = (source) => {
      if (!source) return;
      if (Array.isArray(source)) {
        for (const item of source) {
          if (!item || typeof item !== "object") continue;
          const key = item?.name ?? item?.abbreviation ?? item?.key;
          const value = item?.value ?? item?.displayValue ?? item?.stat ?? item?.total;
          if (key != null || value != null) {
            applyStat(key, value);
          } else {
            for (const [k, v] of Object.entries(item)) applyStat(k, v);
          }
        }
        return;
      }
      if (typeof source === "object") {
        for (const [k, v] of Object.entries(source)) applyStat(k, v);
      }
    };

    consumeStatsSource(node?.stats);
    consumeStatsSource(node?.statistics);
    if (Array.isArray(node?.categories)) {
      for (const category of node.categories) consumeStatsSource(category?.stats);
    }
    if (Array.isArray(node?.splits)) {
      for (const split of node.splits) consumeStatsSource(split?.stats);
    }

    map.set(id, curr);
  }

  for (const value of Object.values(node)) {
    if (value && typeof value === "object") collectAthleteStats(value, map);
  }
}

function collectAthleteProfiles(node, map) {
  if (!node || typeof node !== "object") return;
  if (Array.isArray(node)) {
    for (const item of node) collectAthleteProfiles(item, map);
    return;
  }

  const athlete = node?.athlete ?? node?.player ?? null;
  if (athlete) {
    const id = String(athlete?.id ?? "");
    if (id) {
      const current = map.get(id) ?? {};
      map.set(id, {
        ...current,
        id,
        name: athlete?.displayName || athlete?.shortName || current.name || "Unknown",
        position:
          athlete?.position?.abbreviation || athlete?.position?.name || current.position || "-",
        number: athlete?.jersey || current.number || "",
      });
    }
  }

  for (const value of Object.values(node)) {
    if (value && typeof value === "object") collectAthleteProfiles(value, map);
  }
}

function normalizeNameKey(raw) {
  return String(raw ?? "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9\s'-]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function getNameParts(name) {
  const parts = normalizeNameKey(name)
    .split(" ")
    .map((p) => p.trim())
    .filter(Boolean);
  if (parts.length === 0) return { first: "", last: "" };
  return {
    first: parts[0] ?? "",
    last: parts[parts.length - 1] ?? "",
  };
}

function areLikelySamePlayerByRosterAlias(a, b) {
  if (!a || !b) return false;
  const numberA = String(a?.number ?? "").trim();
  const numberB = String(b?.number ?? "").trim();
  if (!numberA || !numberB || numberA !== numberB) return false;

  const posA = String(a?.position ?? "").trim().toUpperCase();
  const posB = String(b?.position ?? "").trim().toUpperCase();
  if (posA && posB && posA !== posB) return false;

  const partsA = getNameParts(a?.name);
  const partsB = getNameParts(b?.name);
  if (!partsA.last || !partsB.last || partsA.last !== partsB.last) return false;
  if (!partsA.first || !partsB.first) return false;
  return partsA.first.charAt(0) === partsB.first.charAt(0);
}

function mergeLikelyRosterAliases(rows) {
  const grouped = new Map();
  for (const row of rows) {
    const number = String(row?.number ?? "").trim();
    const position = String(row?.position ?? "").trim().toUpperCase();
    const key = `${number}|${position}`;
    const bucket = grouped.get(key) ?? [];
    bucket.push(row);
    grouped.set(key, bucket);
  }

  const merged = [];
  for (const bucket of grouped.values()) {
    const used = new Set();
    for (let i = 0; i < bucket.length; i += 1) {
      if (used.has(i)) continue;
      let base = bucket[i];
      for (let j = i + 1; j < bucket.length; j += 1) {
        if (used.has(j)) continue;
        if (!areLikelySamePlayerByRosterAlias(base, bucket[j])) continue;
        base = mergeRosterRow(base, bucket[j]);
        used.add(j);
      }
      merged.push(base);
    }
  }
  return merged;
}

function dedupeRosterStats(rows) {
  const map = new Map();
  for (const row of rows) {
    const nameKey = normalizeNameKey(row?.name);
    const key = nameKey || row?.id || `${row?.number ?? ""}|${row?.position ?? ""}`;
    if (!key) continue;
    const existing = map.get(key);
    if (!existing) {
      map.set(key, row);
      continue;
    }
    map.set(key, mergeRosterRow(existing, row));
  }
  return mergeLikelyRosterAliases([...map.values()]).sort((a, b) => String(a.name).localeCompare(String(b.name)));
}

function mergeRosterRow(a, b) {
  const chooseText = (x, y) => {
    const sx = String(x ?? "").trim();
    const sy = String(y ?? "").trim();
    if (!sx) return sy || "";
    if (!sy) return sx;
    return sy.length > sx.length ? sy : sx;
  };

  return {
    id: chooseText(a?.id, b?.id),
    name: chooseText(a?.name, b?.name),
    number: chooseText(a?.number, b?.number),
    position: chooseText(a?.position, b?.position),
    appearances: pickBetterNumericStat(a?.appearances, b?.appearances),
    starts: pickBetterNumericStat(a?.starts, b?.starts),
    goals: pickBetterNumericStat(a?.goals, b?.goals),
    assists: pickBetterNumericStat(a?.assists, b?.assists),
    minutes: pickBetterNumericStat(a?.minutes, b?.minutes),
  };
}

function hasUsableRosterStats(rows) {
  return rows.some((row) =>
    [row?.appearances, row?.starts, row?.goals, row?.assists, row?.minutes].some((value) => {
      if (value == null) return false;
      const n = Number(value);
      return Number.isFinite(n);
    }),
  );
}

function hasMeaningfulRosterStats(rows) {
  return rows.some((row) =>
    [row?.appearances, row?.starts, row?.goals, row?.assists, row?.minutes].some((value) => {
      const n = toNumber(value);
      return n != null && n > 0;
    }),
  );
}

function pickBetterNumericStat(current, incoming) {
  const curr = toNumber(current);
  const next = toNumber(incoming);
  if (next == null) return curr;
  if (curr == null) return next;
  return Math.max(curr, next);
}

function mergeRosterStats(primaryRows, fallbackRows) {
  const fallbackById = new Map();
  const fallbackByName = new Map();
  for (const row of fallbackRows) {
    if (row?.id) fallbackById.set(String(row.id), row);
    const nameKey = normalizeNameKey(row?.name);
    if (nameKey) fallbackByName.set(nameKey, row);
  }

  const mergedPrimary = primaryRows.map((row) => {
    const byId = row?.id ? fallbackById.get(String(row.id)) : null;
    const byName = fallbackByName.get(normalizeNameKey(row?.name));
    const fallback = byId ?? byName ?? null;
    if (!fallback) return row;
    return {
      ...row,
      appearances: row?.appearances ?? fallback?.appearances ?? null,
      starts: row?.starts ?? fallback?.starts ?? null,
      goals: row?.goals ?? fallback?.goals ?? null,
      assists: row?.assists ?? fallback?.assists ?? null,
      minutes: row?.minutes ?? fallback?.minutes ?? null,
    };
  });

  return dedupeRosterStats([...mergedPrimary, ...fallbackRows]);
}

function parseFbrefStandardRows(html, seasonYear) {
  if (!html) return [];
  const tableMatch =
    html.match(/<table[^>]*id=["']stats_standard[^"']*["'][\s\S]*?<\/table>/i) ||
    html.match(/<!--[\s\S]*?(<table[^>]*id=["']stats_standard[^"']*["'][\s\S]*?<\/table>)[\s\S]*?-->/i);
  if (!tableMatch) return [];

  const tableHtml = tableMatch[1] ?? tableMatch[0];
  const rowMatches = tableHtml.match(/<tr[\s\S]*?<\/tr>/gi) ?? [];
  const rows = [];

  for (const rowHtml of rowMatches) {
    if (/class=["'][^"']*thead/.test(rowHtml)) continue;
    const cellRegex = /<(td|th)[^>]*data-stat=["']([^"']+)["'][^>]*>([\s\S]*?)<\/\1>/gi;
    const cells = {};
    let cellMatch;
    while ((cellMatch = cellRegex.exec(rowHtml)) !== null) {
      cells[cellMatch[2]] = stripHtml(cellMatch[3]);
    }

    const name = cells.player;
    if (!name || /^squad total$/i.test(name)) continue;

    const appearances = Number(cells.games);
    const starts = Number(cells.games_starts);
    const minutes = Number(String(cells.minutes ?? "").replace(/,/g, ""));
    const goals = Number(cells.goals);
    const assists = Number(cells.assists);

    rows.push({
      id: `fbref-${seasonYear}-${name.toLowerCase().replace(/[^a-z0-9]+/g, "-")}`,
      name,
      number: "",
      position: cells.position || "-",
      appearances: Number.isFinite(appearances) ? appearances : Number.isFinite(starts) ? starts : null,
      starts: Number.isFinite(starts) ? starts : null,
      goals: Number.isFinite(goals) ? goals : null,
      assists: Number.isFinite(assists) ? assists : null,
      minutes: Number.isFinite(minutes) ? minutes : null,
    });
  }

  return dedupeRosterStats(rows);
}

async function loadRosterStatsFromFbref(seasonYear) {
  const urls = [
    `https://fbref.com/en/squads/1ebc1a5b/${seasonYear}/Atlanta-United-Stats`,
    `https://fbref.com/en/squads/1ebc1a5b/Atlanta-United-Stats`,
  ];

  for (const url of urls) {
    const html = await fetchTextSafe(url, "");
    const parsed = parseFbrefStandardRows(html, seasonYear);
    if (parsed.length > 0) return parsed;
  }
  return [];
}

function normalizeMlsPosition(raw) {
  const pos = String(raw ?? "").trim().toLowerCase();
  if (!pos) return "-";
  if (pos.includes("goal")) return "GK";
  if (pos.includes("def")) return "D";
  if (pos.includes("mid")) return "M";
  if (pos.includes("forw") || pos.includes("strik") || pos.includes("wing")) return "F";
  return pos.slice(0, 3).toUpperCase();
}

function firstNumericValue(obj, keys) {
  for (const key of keys) {
    const value = toNumber(obj?.[key]);
    if (value != null) return value;
  }
  return null;
}

async function resolveMlsSeasonId(seasonYear) {
  const payload = await fetchJsonSafe(`${MLS_STATS_API_BASE}/competitions/${MLS_COMPETITION_ID}/seasons`, null);
  const seasons = Array.isArray(payload?.seasons) ? payload.seasons : [];
  const match = seasons.find((s) => Number(s?.season) === Number(seasonYear));
  return match?.season_id ? String(match.season_id) : null;
}

async function loadRosterStatsFromMlsStatsApi(seasonYear, preseason = false) {
  const seasonId = await resolveMlsSeasonId(seasonYear);
  if (!seasonId) return [];

  const [metaPayload, statsPayload] = await Promise.all([
    fetchJsonSafe(
      `${MLS_STATS_API_BASE}/players/seasons/${seasonId}/clubs/${MLS_ATLANTA_CLUB_ID}?per_page=1000&page=1`,
      {},
    ),
    preseason ? {} : fetchJsonSafe(
      `${MLS_STATS_API_BASE}/statistics/players/competitions/${MLS_COMPETITION_ID}/seasons/${seasonId}?club_id=${MLS_ATLANTA_CLUB_ID}&per_page=1000&page=1`,
      {},
    ),
  ]);

  const players = Array.isArray(metaPayload?.players) ? metaPayload.players : [];
  const byPlayerId = new Map();
  for (const p of players) {
    const id = String(p?.player_id ?? "").trim();
    if (!id) continue;
    byPlayerId.set(id, {
      name: String(p?.name ?? "").trim(),
      number: p?.shirt_number != null ? String(p.shirt_number) : "",
      position: normalizeMlsPosition(p?.playing_position_english),
    });
  }

  if (preseason) return [...byPlayerId].filter(([,p]) => p.name).map(([id,p]) => ({
    ...p, id: "mls-" + seasonYear + "-" + id, appearances: 0, starts: 0, goals: 0, assists: 0, minutes: 0,
  }));
  const rows = Array.isArray(statsPayload?.player_statistics) ? statsPayload.player_statistics : [];
  const mapped = rows
    .map((row) => {
      const playerId = String(row?.player_id ?? "").trim();
      const meta = playerId ? byPlayerId.get(playerId) : null;
      const name =
        String(meta?.name ?? "").trim() ||
        `${String(row?.player_first_name ?? "").trim()} ${String(row?.player_last_name ?? "").trim()}`.trim();
      if (!name) return null;

      return {
        id: playerId ? `mls-${seasonYear}-${playerId}` : `mls-${seasonYear}-${name.toLowerCase().replace(/[^a-z0-9]+/g, "-")}`,
        name,
        number: meta?.number ?? (row?.jersey_number != null ? String(row.jersey_number) : ""),
        position: meta?.position ?? normalizeMlsPosition(row?.position),
        appearances:
          firstNumericValue(row, [
            "matches_played",
            "matches_played_tracking",
            "games_played",
            "games",
            "appearances",
            "apps",
          ]) ??
          (firstNumericValue(row, [
            "starts",
            "games_started",
            "matches_started",
            "games_starts",
            "starts_played",
            "normalized_player_minutes",
            "minutes_played",
            "minutes",
          ]) != null
            ? 0
            : null),
        starts: firstNumericValue(row, [
          "starts",
          "games_started",
          "matches_started",
          "games_starts",
          "starts_played",
        ]),
        goals: firstNumericValue(row, ["goals", "goal", "goals_scored"]),
        assists: firstNumericValue(row, ["assists", "assist"]),
        minutes: firstNumericValue(row, [
          "normalized_player_minutes",
          "minutes_played",
          "minutes",
          "mins",
          "time_played",
        ]),
      };
    })
    .filter(Boolean);

  return dedupeRosterStats(mapped);
}

function buildRosterStatsFromPayloads(rosterPayload, teamPayload, statsPayload) {
  const rosterAthletes = flattenRosterGroups(rosterPayload);
  const statsMap = new Map();
  const profileMap = new Map();
  collectAthleteStats(rosterPayload, statsMap);
  collectAthleteStats(teamPayload, statsMap);
  collectAthleteStats(statsPayload, statsMap);
  collectAthleteProfiles(rosterPayload, profileMap);
  collectAthleteProfiles(teamPayload, profileMap);
  collectAthleteProfiles(statsPayload, profileMap);

  const rosterById = new Map();
  for (const athlete of rosterAthletes) {
    const id = String(athlete?.id ?? "");
    if (id) rosterById.set(id, athlete);
  }

  const ids = new Set([...rosterById.keys(), ...statsMap.keys(), ...profileMap.keys()]);

  const mergedRows = [...ids]
    .map((id) => {
      const athlete = rosterById.get(id) ?? profileMap.get(id) ?? {};
      const merged = statsMap.get(id) ?? {};
      return {
        id,
        name: athlete?.displayName || athlete?.shortName || profileMap.get(id)?.name || "Unknown",
        number: athlete?.jersey || profileMap.get(id)?.number || "",
        position:
          athlete?.position?.abbreviation ||
          athlete?.position?.name ||
          profileMap.get(id)?.position ||
          "-",
        appearances: merged.appearances ?? null,
        starts: merged.starts ?? null,
        goals: merged.goals ?? null,
        assists: merged.assists ?? null,
        minutes: merged.minutes ?? null,
      };
    })
    .filter((row) => row.name && row.name !== "Unknown");

  return dedupeRosterStats(mergedRows);
}

function usableRoster(rows, games, saved) {
  if (rows.length < 11 || rows.some(row => !row.name)) return false;
  if (!games) return rows.length >= saved.length && !hasMeaningfulRosterStats(rows);
  const total = (list, key) => list.reduce((n, r) => n + (Number(r[key]) || 0), 0);
  return saved.filter(p => p.appearances > 0).every(p =>
    rows.some(row => row.id === p.id || normalizeNameKey(row.name) === normalizeNameKey(p.name))) &&
    rows.every(p => !(p.appearances > games || p.starts > games)) &&
    total(rows, "appearances") >= 11 * games &&
    ["appearances", "minutes", "starts", "goals", "assists"].every(key => total(rows,key) >= total(saved,key)) &&
    total(rows, "minutes") > 0;
}

async function loadPlayerStatsSnapshot(year, games, saved) {
  const base = ESPN_API_BASE + "/teams/" + TEAM_ID;
  const query = "?season=" + year;
  const [roster, team, stats] = await Promise.all([
    fetchJsonSafe(base + "/roster" + query),
    games ? fetchJsonSafe(base + query) : {},
    games ? fetchJsonSafe(base + "/statistics" + query) : {},
  ]);
  const rows = dedupeRosterStats(buildRosterStatsFromPayloads(roster, team, stats));
  if (usableRoster(rows, games, saved)) {
    if (!games) return rows.map(row => ({ ...row, appearances: 0, starts: 0, minutes: 0, goals: 0, assists: 0 }));
    return rows;
  }
  const official = await loadRosterStatsFromMlsStatsApi(year, !games);
  // The MLS statistics feed can omit starts and squad metadata.
  for (const player of official) {
    const matches = candidate => normalizeNameKey(candidate.name) === normalizeNameKey(player.name);
    const old = saved.find(matches);
    const espn = rows.find(matches);
    player.espnId = espn?.id ?? old?.espnId ?? (/^\d+$/.test(old?.id) ? old.id : undefined);
    if (!player.number) player.number = espn?.number || old?.number || "";
    if (!player.position || player.position === "-") player.position = espn?.position || old?.position || "-";
    player.starts ??= espn?.starts ?? old?.starts ?? null;
  }
  if (usableRoster(official, games, saved)) {
    console.warn("Using official MLS roster for " + year);
    return official;
  }
  console.warn("Roster incomplete. Keeping saved players for " + year);
  return saved;
}

async function loadRosterStatsForSeason(seasonYear) {
  const urlSets = [
    [
      `${ESPN_API_BASE}/teams/${TEAM_ID}/roster?season=${seasonYear}`,
      `${ESPN_API_BASE}/teams/${TEAM_ID}?season=${seasonYear}`,
      `${ESPN_API_BASE}/teams/${TEAM_ID}/statistics?season=${seasonYear}`,
    ],
    [
      `${ESPN_API_BASE}/teams/${TEAM_ID}/roster?season=${seasonYear}&seasontype=2`,
      `${ESPN_API_BASE}/teams/${TEAM_ID}?season=${seasonYear}&seasontype=2`,
      `${ESPN_API_BASE}/teams/${TEAM_ID}/statistics?season=${seasonYear}&seasontype=2`,
    ],
    [
      `https://site.web.api.espn.com/apis/v2/sports/soccer/${LEAGUE}/teams/${TEAM_ID}/roster?season=${seasonYear}`,
      `https://site.web.api.espn.com/apis/v2/sports/soccer/${LEAGUE}/teams/${TEAM_ID}?season=${seasonYear}`,
      `https://site.web.api.espn.com/apis/v2/sports/soccer/${LEAGUE}/teams/${TEAM_ID}/statistics?season=${seasonYear}`,
    ],
    [
      `https://site.web.api.espn.com/apis/v2/sports/soccer/${LEAGUE}/teams/${TEAM_ID}/roster?season=${seasonYear}&seasontype=2`,
      `https://site.web.api.espn.com/apis/v2/sports/soccer/${LEAGUE}/teams/${TEAM_ID}?season=${seasonYear}&seasontype=2`,
      `https://site.web.api.espn.com/apis/v2/sports/soccer/${LEAGUE}/teams/${TEAM_ID}/statistics?season=${seasonYear}&seasontype=2`,
    ],
  ];

  const merged = [];
  for (const [rosterUrl, teamUrl, statsUrl] of urlSets) {
    const [rosterPayload, teamPayload, statsPayload] = await Promise.all([
      fetchJsonSafe(rosterUrl, {}),
      fetchJsonSafe(teamUrl, {}),
      fetchJsonSafe(statsUrl, {}),
    ]);
    merged.push(...buildRosterStatsFromPayloads(rosterPayload, teamPayload, statsPayload));
  }

  const espnMerged = dedupeRosterStats(merged);
  if (espnMerged.length >= 8 && hasUsableRosterStats(espnMerged) && hasMeaningfulRosterStats(espnMerged)) {
    return { rows: espnMerged, source: "ESPN" };
  }

  const mlsRows = await loadRosterStatsFromMlsStatsApi(seasonYear);
  if (mlsRows.length > 0 && hasUsableRosterStats(mlsRows) && hasMeaningfulRosterStats(mlsRows)) {
    return {
      rows: espnMerged.length > 0 ? mergeRosterStats(espnMerged, mlsRows) : mlsRows,
      source: espnMerged.length > 0 ? "ESPN+MLSStatsAPI" : "MLSStatsAPI",
    };
  }

  const fbrefRows = await loadRosterStatsFromFbref(seasonYear);
  if (fbrefRows.length === 0) {
    return { rows: espnMerged, source: espnMerged.length > 0 ? "ESPN-partial" : "none" };
  }

  return {
    rows: mergeRosterStats(espnMerged, fbrefRows),
    source: espnMerged.length > 0 ? "ESPN+FBref" : "FBref",
  };
}

async function fetchHistoricalSeasonsFromNetwork() {
  const historicalYears = [...new Set(STATIC_SEASON_HISTORY.map((row) => Number(row.season)).filter(Number.isFinite))];
  const historicalBundles = await Promise.all(
    historicalYears.map(async (seasonYear) => {
      const [fixtures, seasonStandings, rosterBundle] = await Promise.all([
        loadSeasonFixturesHistorical(seasonYear),
        loadStandingsSnapshotForSeason(seasonYear),
        loadRosterStatsForSeason(seasonYear),
      ]);
      const rosterStats = rosterBundle?.rows ?? [];
      const rosterSource = rosterBundle?.source ?? "none";
      console.log(`Historical ${seasonYear}: fixtures=${fixtures.length}, tableRows=${(seasonStandings?.east?.length ?? 0) + (seasonStandings?.west?.length ?? 0)}, rosterRows=${rosterStats.length} (${rosterSource})`);
      return { seasonYear, fixtures, seasonStandings, rosterStats };
    }),
  );

  const fixturesBySeason = new Map();
  const standingsBySeason = new Map();
  const rosterBySeason = new Map();
  for (const bundle of historicalBundles) {
    fixturesBySeason.set(bundle.seasonYear, dedupeFixtures(bundle.fixtures));
    standingsBySeason.set(bundle.seasonYear, bundle.seasonStandings);
    rosterBySeason.set(bundle.seasonYear, bundle.rosterStats ?? []);
  }

  return buildHistoricalSeasons(STATIC_SEASON_HISTORY, fixturesBySeason, standingsBySeason, rosterBySeason);
}

// A newly published opener can switch the active season before the finale is saved.
function syncPreviousSeason(seasons, selected, fixtures) {
  const previous = seasons.find(row => row.season < selected.archiveYear);
  if (!previous?.fullSchedule?.some(match => match.result === "-")) return false;
  const definition = getSeasonDefinitionForDate(previous.fullSchedule[0].date);
  if (!definition || definition.id !== String(previous.seasonId ?? previous.season)) return false;
  const matches = restoreHistoricalScores(fixtures.filter(match =>
    getSeasonDefinitionForDate(match.date)?.id === definition.id), previous);
  const regular = matches.slice(0, definition.expectedRegularSeasonMatches);
  if (regular.length !== definition.expectedRegularSeasonMatches ||
      matches.length < previous.fullSchedule.length || !matches.every(m => m.completed && m.outcome)) return false;

  const { record, stats } = deriveSeasonSnapshot(regular);
  const standing = previous.tableSnapshot?.find(row => row.isAtlanta);
  const finalRank = standing?.played === regular.length && standing.points === stats.points ? standing.rank : null;
  Object.assign(previous.seasonPulse, record, { points: stats.points });
  if (definition.playoffLineRank != null && finalRank > definition.playoffLineRank) {
    previous.seasonPulse.finish = `${finalRank}th East`;
    previous.seasonPulse.playoffs = "Did Not Qualify";
  }
  previous.seasonLongStats = { ...stats, avgAttendance: stats.avgAttendance ?? previous.seasonLongStats.avgAttendance };
  previous.fullSchedule = matches.map(({ date, opponent, venue, competition, ...match }) =>
    ({ date, opponent, venue, competition, eventId: match.eventId, source: match.source, result: formatHistoricalResult(match) }));
  previous.notes = "Completed MLS schedule.";
  return true;
}

async function loadBackup(definition) {
  const api = "https://app.americansocceranalysis.com/api/v1/mls/";
  const years = [...new Set([definition.queryYear, definition.archiveYear])];
  const pages = await Promise.all(years.map(year => fetchJsonSafe(api + "games?season_name=" + year, [])));
  const games = pages.filter(Array.isArray).flat();
  if (!games.length) return { fixtures: [] };
  const teams = await fetchJsonSafe(api + "teams", []);
  return fromASA(Array.isArray(teams) ? teams : [], games,
    date => getSeasonDefinitionForDate(date)?.id === definition.id, formatAtlantaMatchDate);
}

async function savedHome() {
  const raw = await readFile(new URL("../data.js", import.meta.url), "utf8");
  return JSON.parse(raw.replace(/^window\.ATL_DATA = /, "").trim().replace(/;$/, ""));
}

async function buildLiveData() {
  const nowYear = new Date().getUTCFullYear();
  const historicalSeasons = await loadHistoricalDataFromFile();
  const cached = historicalSeasons[0];
  const prior = await savedHome();
  const saved = cached.fullSchedule ?? [];
  const definition = getSeasonDefinitionForDate(saved[0]?.date ?? new Date());
  const years = new Set([nowYear, nowYear + 1, definition.queryYear]);
  if (historicalSeasons[1]?.fullSchedule?.some(m => m.result === "-")) years.add(nowYear - 1);
  const schedules = await Promise.all([...years].map(year => loadSeasonFixtures(year, true)));
  let allFixtures = dedupeFixtures(schedules.flat());
  const overdue = m => Date.parse(m.dateISO ?? m.date) < Date.now() - UPCOMING_GRACE_MS;
  const missing = () => saved.some(m => overdue(m) && !allFixtures.some(f => matchKey(f) === matchKey(m) && f.outcome));
  if (!allFixtures.length || missing() || !allFixtures.some(m => !m.completed)) {
    const base = ESPN_API_BASE + "/teams/" + TEAM_ID;
    const extra = await Promise.all([
      fetchJsonSafe(base + "/schedule").then(extractFixturesFromPayload),
      fetchJsonSafe(base).then(extractFixturesFromPayload),
      missing() ? loadLeagueFixturesRange(new Date(Date.now() - 6 * 86400000), new Date()) : []]);
    allFixtures = dedupeFixtures([...allFixtures, ...extra.flat()]);
  }
  const active = allFixtures.filter(f => getSeasonDefinitionForDate(f.dateISO)?.id === definition.id);
  if (!active.length || missing() || active.some(m => overdue(m) && !m.outcome) ||
      active.length < definition.expectedRegularSeasonMatches && active.some(overdue)) {
    const backup = await loadBackup(definition);
    let recovered = 0;
    for (const match of backup.fixtures) {
      const live = active.find(m => matchKey(m) === matchKey(match));
      if (live?.outcome) continue;
      if (live) Object.assign(live, match);
      else allFixtures.push(match);
      recovered++;
    }
    if (recovered) console.warn("Recovered " + recovered + " results from American Soccer Analysis.");
    if (!active.length && !backup.fixtures.length && !allFixtures.some(m =>
      getSeasonDefinitionForDate(m.dateISO)?.sortValue > definition.sortValue)) {
      throw new Error("No current fixtures from ESPN or ASA. Keeping saved files.");
    }
  }
  for (const match of saved) {
    const live = allFixtures.find(m => matchKey(m) === matchKey(match));
    if (live) {
      live.eventId ??= match.eventId;
      if (!(live.attendance > 0)) live.attendance = match.attendance;
      continue;
    }
    if (match.result === "-" && active.some(m => m.venue === match.venue && m.opponent === match.opponent &&
        (match.eventId ? m.eventId === match.eventId : !m.completed || Math.abs(Date.parse(m.date) - Date.parse(match.date)) < 7 * 86400000))) continue;
    allFixtures.push({ ...match, dateISO: match.dateISO ?? match.date + "T16:00Z",
      completed: false, venueFull: match.venue, broadcast: "Apple TV" });
  }
  allFixtures = restoreHistoricalScores(dedupeFixtures(allFixtures), cached);
  const selected = pickActiveSeason(allFixtures);
  if (selected.archiveYear < cached?.season && cached.fullSchedule?.length) {
    throw new Error("Feed regressed to a prior season. Keeping the latest snapshot.");
  }

  const selectedSeasonKey = String(selected.id ?? selected.year);
  const existingActiveSeason = historicalSeasons.find(
    (row) => String(row?.seasonId ?? row?.season) === selectedSeasonKey,
  );
  const seasonFixtures = restoreHistoricalScores(dedupeFixtures(selected.fixtures), existingActiveSeason);
  const savedCompletedCount = (existingActiveSeason?.fullSchedule ?? []).filter((row) =>
    /^\d+-\d+ \((Win|Draw|Loss)\)$/.test(row?.result ?? ""),
  ).length;
  const completedCount = seasonFixtures.filter((fixture) => fixture.completed && fixture.outcome).length;
  if (completedCount < savedCompletedCount) {
    throw new Error(`Only ${completedCount} completed scores for ${selected.id}, down from ${savedCompletedCount}; keeping existing data files.`);
  }
  const pastFixtures = seasonFixtures.filter((fixture) => Date.parse(fixture.dateISO) < Date.now() - UPCOMING_GRACE_MS);
  if (pastFixtures.length >= 3 && completedCount === 0) {
    throw new Error(`No completed scores for ${selected.id} despite ${pastFixtures.length} past fixtures; keeping existing data files.`);
  }
  if (pastFixtures.some(f => !f.outcome)) console.warn("Waiting for overdue match results.");
  const regularSeasonFixtures = seasonFixtures.slice(0, selected.expectedRegularSeasonMatches);
  const snapshot = deriveSeasonSnapshot(regularSeasonFixtures);
  snapshot.stats.avgAttendance ??= existingActiveSeason?.seasonLongStats?.avgAttendance ?? null;
  const previous = prior.seasonId === selected.id && prior.standings?.east?.length
    ? prior.standings : existingActiveSeason?.tableSnapshot?.length ? {
      east: existingActiveSeason.tableSnapshot.filter(row => /east/i.test(row.conference)),
      west: existingActiveSeason.tableSnapshot.filter(row => /west/i.test(row.conference)),
      generatedAt: null,
      atlanta: existingActiveSeason.tableSnapshot.find(row => row.isAtlanta), source: existingActiveSeason.tableSource,
    } : null;
  const savedRoster = dedupeRosterStats(existingActiveSeason?.rosterStats ?? []);
  const [primary, resolvedPlayerStats] = await Promise.all([
    completedCount ? loadStandingsSnapshot(selected.queryYear, selected.archiveYear, snapshot.record, previous) : null,
    loadPlayerStatsSnapshot(selected.queryYear, snapshot.results.length, savedRoster),
  ]);
  let standings = primary;
  if (completedCount && !primary?.atlanta) {
    const backup = await loadBackup(selected);
    if (validTable(backup.standings, snapshot.record, previous)) {
      standings = backup.standings;
      console.warn("Estimated standings from American Soccer Analysis.");
    } else {
      console.warn("Incomplete standings. Keeping saved table.");
      standings = previous;
    }
  }
  standings ??= { east: [], west: [], atlanta: null, generatedAt: completedCount ? null : new Date().toISOString() };
  const nextMatch = pickNextMatch(allFixtures);
  const quickSnapshot = buildQuickSnapshot(
    regularSeasonFixtures,
    allFixtures,
    standings,
    selected.playoffLineRank,
  );
  const atlantaStanding = standings?.atlanta ?? null;
  const position =
    atlantaStanding && Number.isFinite(Number(atlantaStanding.rank))
      ? { rank: Number(atlantaStanding.rank), conference: atlantaStanding.conference ?? "Conference" }
      : null;

  const inSeasonHistorical = buildInSeasonHistoricalEntry({
    definition: selected,
    fixtures: seasonFixtures,
    regularSeasonFixtures,
    standings,
    rosterStats: resolvedPlayerStats,
    existingSeason: existingActiveSeason,
  });
  const previousChanged = syncPreviousSeason(historicalSeasons, selected, allFixtures);
  const historicalUpsert = upsertSeasonIfChanged(historicalSeasons, inSeasonHistorical);
  const historyPageSeasons = historicalUpsert.seasons.filter(
    (row) => String(row?.seasonId ?? row?.season) !== selectedSeasonKey,
  );

  return {
    lineupFixtures: allFixtures,
    liveData: {
      season: selected.label,
      seasonArchiveYear: selected.archiveYear,
      seasonId: selected.id,
      expectedRegularSeasonMatches: selected.expectedRegularSeasonMatches,
      clubName: TEAM_NAME,
      record: snapshot.record,
      stats: snapshot.stats,
      position,
      formLastFive: snapshot.formLastFive,
      nextMatch,
      results: snapshot.results,
      seasonProgress: buildSeasonProgress(regularSeasonFixtures, selected.expectedRegularSeasonMatches),
      quickSnapshot,
      playerStats: resolvedPlayerStats,
      historicalSeasons: historyPageSeasons,
      standings,
      seasonHistory: STATIC_SEASON_HISTORY,
    },
    historicalSync: {
      season: selected.year,
      changed: previousChanged || historicalUpsert.changed,
      action: historicalUpsert.action,
      seasons: historicalUpsert.seasons,
    },
  };
}

const clubAliases = {
  "New York Red Bulls": "Red Bull New York",
  "Portland Timbers FC": "Portland Timbers",
  "Los Angeles FC": "LAFC",
  "Vancouver Whitecaps FC": "Vancouver Whitecaps",
  "St. Louis City SC": "St. Louis CITY SC",
};

async function writeDataFile(data) {
  const { historicalSeasons, ...home } = data;
  const activeLineups = await readLineups(home.seasonId);
  const clubs = new Map();
  const players = new Map();
  function rememberPlayer(name, id) {
    if (!name || !/^\d+$/.test(id)) return;
    const key = normalizeNameKey(name);
    // Ambiguous names stay unlinked when the feed has no player ID.
    players.set(key, players.has(key) && players.get(key) !== id ? undefined : id);
  }
  function addMatchIds(schedule, games) {
    const ids = new Map(games.filter(g => g.league === "usa.1").map(g => [matchKey(g), g.id]));
    for (const match of schedule) match.eventId ??= ids.get(matchKey(match));
    for (const game of games) {
      for (const player of game.players ?? []) rememberPlayer(player.name, player.id);
    }
  }
  addMatchIds(home.results, activeLineups);
  for (const season of historicalSeasons) {
    addMatchIds(season.fullSchedule, await readLineups(season.seasonId ?? season.season));
    for (const p of season.rosterStats ?? []) rememberPlayer(p.name, p.espnId ?? p.id);
    for (const row of season.tableSnapshot ?? []) {
      if (/^\d+$/.test(row.teamId)) clubs.set(row.team, row.teamId);
    }
  }
  function linkProfiles(roster, table) {
    for (const p of roster) {
      if (!/^\d+$/.test(p.id)) p.espnId ??= players.get(normalizeNameKey(p.name));
    }
    for (const row of table) {
      if (row.teamId?.startsWith("asa-")) row.espnId = clubs.get(clubAliases[row.team] ?? row.team);
    }
  }
  linkProfiles(home.playerStats, [...home.standings.east, ...home.standings.west]);
  // Keep provider metadata and unused statistics in the source archive only.
  const history = { historicalSeasons: historicalSeasons.map(season => {
    const { notes, rosterStats = [], fullSchedule, tableSnapshot = [], ...summary } = season;
    linkProfiles(rosterStats, tableSnapshot);
    return {
      ...summary,
      fullSchedule: fullSchedule.map(({date, opponent, venue, result, eventId, source}) =>
        ({date, opponent, venue, result, eventId, source})),
      tableSnapshot,
      rosterStats: rosterStats.map(({id, espnId, name, number, position, appearances, goals, assists, minutes}) =>
        ({espnId: espnId ?? (/^\d+$/.test(id) ? id : undefined), name, number, position, appearances, goals, assists, minutes})),
    };
  }) };
  home.lineupSeasonId = activeLineups.length || home.results.length
    ? home.seasonId : String(historicalSeasons[0]?.seasonId ?? historicalSeasons[0]?.season ?? home.seasonId);
  // Home needs schedules for comparisons and anniversaries, plus one season for the preview mode.
  home.historicalSeasons = history.historicalSeasons.map((season, index) => {
    const { seasonLabel, seasonPulse, fullSchedule } = season;
    return index === 0 ? season : { season: season.season, seasonLabel, seasonPulse, fullSchedule };
  });
  const save = (name, payload) => saveFile(new URL(name, import.meta.url),
    `window.ATL_DATA = ${JSON.stringify(payload)};\n`);
  await Promise.all([save("../data.js", home), save("../history-data.js", history)]);
}

async function main() {
  try {
    if (process.argv.includes("--rebuild-pages")) {
      const home = await savedHome();
      const archive = await loadHistoricalDataFromFile();
      home.historicalSeasons = archive.filter(s => String(s.seasonId ?? s.season) !== home.seasonId);
      return await writeDataFile(home);
    }
    if (process.argv.includes("--validate-season-routing")) {
      validateSeasonRouting();
      return;
    }

    if (process.argv.includes("--backfill-history")) {
      const archive = await loadHistoricalDataFromFile();
      const updates = await fetchHistoricalSeasonsFromNetwork();
      for (const season of updates) {
        const index = archive.findIndex(row => String(row.seasonId ?? row.season) === String(season.season));
        const saved = archive[index];
        if (!season.fullSchedule.length || !season.tableSnapshot.length || !season.rosterStats.length ||
            season.fullSchedule.some(m => m.result === "-") ||
            (saved && ["fullSchedule", "tableSnapshot", "rosterStats"].some(k => season[k].length < saved[k].length))) {
          throw new Error("Incomplete historical backfill for " + season.season);
        }
        if (saved) {
          for (const player of season.rosterStats) {
            const old = saved.rosterStats.find(p => normalizeNameKey(p.name) === normalizeNameKey(player.name));
            if (!/^\d+$/.test(player.id)) player.espnId ??= old?.espnId;
          }
          archive[index] = season;
        } else archive.push(season);
      }
      const historicalSeasons = archive.sort((a,b) => b.season - a.season);
      await writeHistoricalDataFile(historicalSeasons);
      console.log(`Backfilled historical-data.json with ${historicalSeasons.length} seasons.`);
      return;
    }

    const year = new Date().getUTCFullYear();
    const backfill = process.argv.includes("--backfill-lineups");
    const years = backfill ? Array.from({ length: year - 2016 }, (_, i) => i + 2017) : [year - 1, year];
    const updateLineups = (fixtures = []) => syncLineups({
      years, fixtures, localDate: formatAtlantaMatchDate, seasonForDate: getSeasonDefinitionForDate, get: fetchJsonSafe,
    });
    if (backfill) {
      await updateLineups();
      return;
    }

    const { liveData, historicalSync, lineupFixtures } = await buildLiveData();
    await updateLineups(lineupFixtures);
    if (historicalSync.changed) {
      await writeHistoricalDataFile(historicalSync.seasons);
      console.log(`Historical sync ${historicalSync.action} season ${historicalSync.season} in historical-data.json.`);
    } else {
      console.log(`Historical sync unchanged for season ${historicalSync.season}; no write to historical-data.json.`);
    }
    await writeDataFile(liveData);
    console.log("Updated home and history snapshots.");
  } catch (error) {
    console.error(`Live update failed: ${error.message}`);
    process.exitCode = 1;
  }
}

await main();
