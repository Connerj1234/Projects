import { saveFile } from "./feeds.mjs";
import { mkdir, readFile } from "node:fs/promises";

const base = "https://site.api.espn.com/apis/site/v2/sports/soccer";
const teamId = "18418";
const directory = new URL("../lineups/", import.meta.url);
const prefix = key => `window.ATL_LINEUPS["${key}"] = `;

export async function readLineups(key, dir = directory) {
  try {
    const raw = await readFile(new URL(`${key}.js`, dir), "utf8");
    if (!raw.startsWith(prefix(key))) throw new Error(`Invalid lineup file for ${key}`);
    return JSON.parse(raw.slice(prefix(key).length).trim().replace(/;$/, ""));
  } catch (error) {
    if (error.code === "ENOENT") return [];
    throw error;
  }
}

export function parseStarters(summary, id) {
  if (String(summary?.header?.id) !== id) return null;
  const team = summary.rosters?.find(row => String(row.team?.id) === teamId);
  if (!team?.roster) return null;
  // Some 2018 playoff sheets list the same goalkeeper twice.
  const players = new Map();
  for (const row of team.roster) {
    const athlete = row.athlete;
    if (row.starter !== true || !athlete?.id || !athlete.displayName) continue;
    const playerId = String(athlete.id);
    if (!players.has(playerId)) players.set(playerId, {
      id: playerId, name: athlete.displayName, number: row.jersey ?? "",
      position: row.position?.abbreviation ?? "",
    });
  }
  return players.size === 11 ? { formation: team.formation || null, players: [...players.values()] } : null;
}

function fixture(event, date) {
  const game = event.competitions?.[0];
  const league = event.league?.slug;
  if (!game?.status?.type?.completed || !league || /friendly|all.star/i.test(league)) return null;
  const atl = game.competitors?.find(c => String(c.team?.id) === teamId);
  const opponent = game.competitors?.find(c => c !== atl);
  if (!atl || !opponent?.team?.displayName || !/^\d+$/.test(event.id)) return null;
  const competition = league === "usa.1"
    ? (/regular season/i.test(event.seasonType?.name) ? "MLS" : "MLS playoffs")
    : event.league.name;
  return { id: String(event.id), date, league, competition, opponent: opponent.team.displayName,
    venue: atl.homeAway === "home" ? "Home" : "Away" };
}

// A missing feed must never remove an archived game. Only request sheets still missing an XI.
export async function syncLineups({ years, fixtures = [], seasonForDate, localDate, get, dir = directory }) {
  const bySeason = new Map();
  function add(match) {
    const key = seasonForDate(match.date).id;
    if (!bySeason.has(key)) bySeason.set(key, new Map());
    bySeason.get(key).set(match.id, match);
  }
  // The main updater already has MLS events. Keep these even if the all-competition feed is incomplete.
  for (const game of fixtures) {
    if (!game.completed || !/^\d+$/.test(game.eventId)) continue;
    add({ id: String(game.eventId), date: game.date, league: "usa.1", competition: "MLS",
      opponent: game.opponent, venue: game.venue });
  }
  const schedules = await Promise.all(years.map(year =>
    get(`${base}/all/teams/${teamId}/schedule?season=${year}`, null)));
  for (const schedule of schedules) {
    if (!schedule?.events) {
      console.warn("Lineup schedule unavailable. Keeping saved lineups.");
      continue;
    }
    for (const event of schedule.events) {
      if (!Number.isFinite(Date.parse(event.date))) continue;
      const date = localDate(event.date);
      const match = fixture(event, date);
      if (!match) continue;
      add(match);
    }
  }
  await mkdir(dir, { recursive: true });
  for (const [key, games] of bySeason) {
    const existing = await readLineups(key, dir);
    for (const row of existing) {
      if (!games.has(row.id) || row.players) games.set(row.id, row);
    }
    const rows = [...games.values()].sort((a, b) => a.date.localeCompare(b.date));
    const pending = rows.filter(row => !row.players);
    for (let i = 0; i < pending.length; i += 3) {
      await Promise.all(pending.slice(i, i + 3).map(async row => {
        const sheet = await get(`${base}/${row.league}/summary?event=${row.id}`, null);
        const xi = parseStarters(sheet, row.id);
        if (xi) Object.assign(row, xi);
        else console.warn(`Waiting for 11 starters: ${row.date} ${row.opponent} (${row.id})`);
      }));
    }
    if (JSON.stringify(rows) === JSON.stringify(existing)) continue;
    const output = rows.map(row => JSON.stringify(row)).join(",\n");
    await saveFile(new URL(`${key}.js`, dir), `${prefix(key)}[\n${output}\n];\n`);
    console.log(`Saved ${rows.filter(row => row.players).length}/${rows.length} starting XIs for ${key}.`);
  }
}
