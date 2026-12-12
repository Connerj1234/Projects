import { writeFile, rename } from "node:fs/promises";

export async function saveFile(file, content) {
  const tmp = new URL(file.href + "." + process.pid + ".tmp");
  await writeFile(tmp, content, "utf8");
  await rename(tmp, file);
}

export function createReader(request = fetch, timeout = 10000) {
  const stopped = new Set();
  const failures = new Map();
  const cache = new Map();
  async function load(url, type) {
    const host = new URL(url).hostname.replace(/^.*\.espn\.com$/, "espn.com");
    if (stopped.has(host)) throw new Error("Paused " + host);
    try {
      const response = await request(url, { signal: AbortSignal.timeout(timeout),
        headers: { accept: type === "json" ? "application/json" : "text/html" } });
      if (!response.ok) {
        if ([403, 429].includes(response.status) && !stopped.has(host)) {
          stopped.add(host);
          console.warn(host + " returned " + response.status + ". Paused until next update.");
        }
        if (response.status < 500) return Promise.reject(new Error("HTTP " + response.status));
        throw new Error("HTTP " + response.status);
      }
      const result = await response[type]();
      failures.delete(host);
      return result;
    } catch (error) {
      const n = (failures.get(host) || 0) + 1;
      failures.set(host, n);
      if (n >= 3 && !stopped.has(host)) {
        stopped.add(host);
        console.warn(host + " paused after repeated failures: " + error.message);
      }
      throw error;
    }
  }
  return (url, type = "json") => {
    const key = type + url;
    if (!cache.has(key)) cache.set(key, load(url, type));
    return cache.get(key);
  };
}

const east = new Set("ATL CLT CHI CIN CLB DCU MIA MTL NSH NER NYC NYRB ORL PHI TOR".split(" "));
const west = new Set("ATX COL FCD HOU LAG LAFC MIN POR RSL SD SJE SEA SKC STL VAN".split(" "));
export function matchKey(m) {
  const name = String(m.opponent).replace("New York Red Bulls", "Red Bull New York").replace("Portland Timbers FC", "Portland Timbers");
  return [m.date, m.venue, name].join("|");
}

// American Soccer Analysis games are regular-season inputs only. Never infer starters or ESPN IDs.
export function fromASA(teams, games, inSeason, localDate) {
  const rows = new Map();
  const fixtures = [];
  const seen = new Set();
  for (const t of teams) {
    const code = t.team_abbreviation;
    if (!t.team_id || !t.team_name || (!east.has(code) && !west.has(code))) continue;
    rows.set(t.team_id, { teamId: "asa-" + t.team_id, team: t.team_name,
      conference: east.has(code) ? "Eastern Conference" : "Western Conference", isAtlanta: code === "ATL",
      wins: 0, losses: 0, draws: 0, goalDiff: 0, goalsFor: 0, points: 0, played: 0 });
  }
  let valid = true;
  for (const g of games) {
    if (g.knockout_game !== false || g.status !== "FullTime" || seen.has(g.game_id)) continue;
    const time = Date.parse(String(g.date_time_utc).replace(" UTC", "Z").replace(" ", "T"));
    if (!Number.isFinite(time)) { valid = false; continue; }
    if (time > Date.now() || !inSeason(new Date(time))) continue;
    const home = rows.get(g.home_team_id), away = rows.get(g.away_team_id);
    if (!g.game_id || !home || !away || home === away ||
        ![g.home_score, g.away_score].every(n => Number.isInteger(n) && n >= 0)) {
      valid = false;
      continue;
    }
    seen.add(g.game_id);
    for (const [team, other, gf, ga] of [[home, away, g.home_score, g.away_score], [away, home, g.away_score, g.home_score]]) {
      team.played++;
      team.goalsFor += gf;
      team.goalDiff += gf - ga;
      team.points += gf > ga ? 3 : gf === ga ? 1 : 0;
      team[gf > ga ? "wins" : gf === ga ? "draws" : "losses"]++;
      if (team.isAtlanta) {
        const dateISO = new Date(time).toISOString();
        fixtures.push({ dateISO, date: localDate(dateISO), opponent: other.team,
          venue: team === home ? "Home" : "Away", competition: "MLS", completed: true,
          outcome: gf > ga ? "Win" : gf === ga ? "Draw" : "Loss", score: gf + "-" + ga,
          atlScore: gf, oppScore: ga, attendance: g.attendance, source: "ASA" });
      }
    }
  }
  function conference(side) {
    return [...rows.values()].filter(r => r.conference.startsWith(side))
      .sort((a,b) => b.points-a.points || b.wins-a.wins || b.goalDiff-a.goalDiff || b.goalsFor-a.goalsFor)
      .map((row,i) => ({ ...row, rank: i+1 }));
  }
  const eastern = conference("East");
  return { fixtures, standings: valid && fixtures.length ? { east: eastern, west: conference("West"),
    atlanta: eastern.find(r => r.isAtlanta), generatedAt: new Date().toISOString(), source: "ASA" } : null };
}

export function validTable(table, record, previous) {
  if (!table?.atlanta || !["east","west"].every(side => {
    const rows = table[side] ?? [];
    return rows.length >= Math.max(15, previous?.[side]?.length ?? 0) &&
      new Set(rows.map(r => r.team)).size === rows.length && rows.every(r =>
        r.team && [r.played,r.wins,r.losses,r.draws,r.points,r.goalDiff].every(Number.isFinite) &&
        r.played === r.wins+r.draws+r.losses && r.points === 3*r.wins+r.draws &&
        r.played >= (previous?.[side]?.find(p => p.team === r.team)?.played ?? 0));
  })) return false;
  const teams = [...table.east, ...table.west];
  if (new Set(teams.map(r => r.team)).size !== teams.length ||
      teams.reduce((sum,r) => sum + r.goalDiff, 0) !== 0 ||
      teams.reduce((sum,r) => sum + r.wins - r.losses, 0) !== 0) return false;
  const atl = table.east.find(r => r.isAtlanta);
  return !!atl && ["wins","losses","draws"].every(k => atl[k] === record[k]);
}
