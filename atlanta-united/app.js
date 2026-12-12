(function () {
  let data = window.ATL_DATA;
  if (!data) {
    const main = document.querySelector("main");
    main.innerHTML = '<p class="card full" role="alert">Season data could not load. Please refresh the page.</p>';
    return;
  }

  function espnLink(type, id, text, description = text) {
    if (!/^\d+$/.test(id)) {
      const label = document.createElement("span");
      label.textContent = text || "—";
      return label;
    }
    const link = document.createElement("a");
    const path = type === "match" ? "match/_/gameId/" : type + "/_/id/";
    link.href = "https://www.espn.com/soccer/" + path + id;
    link.textContent = text;
    link.className = type === "match" ? "match-link" : "profile-link";
    link.target = "_blank";
    link.rel = "noopener noreferrer";
    link.title = "View " + type + " on ESPN (opens in a new tab)";
    link.setAttribute("aria-label", description + " on ESPN (opens in a new tab)");
    return link;
  }

  function matchOpponent(match) {
    return espnLink("match", match.eventId, match.opponent,
      match.opponent + ", " + formatCompactDate(match.date)).outerHTML;
  }

  function playerLink(player) {
    return espnLink("player", player.espnId ?? player.id, player.name);
  }
  window.ATLPlayerLink = playerLink;

  function parseResult(result) {
    if (typeof result !== "string") return null;
    const m = result.match(/^\s*(\d+)\s*-\s*(\d+)\s*\((Win|Draw|Loss)\)\s*$/i);
    if (!m) return null;
    return {
      goalsFor: Number(m[1]),
      goalsAgainst: Number(m[2]),
      outcome: m[3].charAt(0).toUpperCase() + m[3].slice(1).toLowerCase(),
      score: `${m[1]}-${m[2]}`,
    };
  }

  const compactDate = new Intl.DateTimeFormat(undefined, { month: "numeric", day: "numeric", year: "2-digit" });
  function formatCompactDate(dateValue) {
    const date = new Date(`${dateValue}T12:00:00`);
    if (!Number.isFinite(date.getTime())) return dateValue ?? "-";
    return compactDate.format(date);
  }

  function computeRecordRows(matches) {
    const record = { wins: 0, draws: 0, losses: 0 };
    const home = { wins: 0, draws: 0, losses: 0 };
    const away = { wins: 0, draws: 0, losses: 0 };
    let goalsFor = 0;
    let goalsAgainst = 0;
    let cleanSheets = 0;

    matches.forEach((match) => {
      const parsed = parseResult(match?.result);
      if (!parsed) return;
      goalsFor += parsed.goalsFor;
      goalsAgainst += parsed.goalsAgainst;
      if (parsed.goalsAgainst === 0) cleanSheets += 1;

      if (parsed.outcome === "Win") record.wins += 1;
      if (parsed.outcome === "Draw") record.draws += 1;
      if (parsed.outcome === "Loss") record.losses += 1;

      const bucket = String(match?.venue).toLowerCase() === "home" ? home : away;
      if (parsed.outcome === "Win") bucket.wins += 1;
      if (parsed.outcome === "Draw") bucket.draws += 1;
      if (parsed.outcome === "Loss") bucket.losses += 1;
    });

    return {
      record,
      stats: {
        points: record.wins * 3 + record.draws,
        goalsFor,
        goalsAgainst,
        homeRecord: `${home.wins}-${home.draws}-${home.losses}`,
        awayRecord: `${away.wins}-${away.draws}-${away.losses}`,
        cleanSheets,
      },
      formLastFive: matches
        .map((m) => parseResult(m?.result)?.outcome?.charAt(0))
        .filter(Boolean),
    };
  }

  function buildSimulatedFirstFive(baseData) {
    const latestHistorical = Array.isArray(baseData?.historicalSeasons) ? baseData.historicalSeasons[0] : null;
    const schedule = Array.isArray(latestHistorical?.fullSchedule) ? latestHistorical.fullSchedule : [];
    const finished = schedule.filter((row) => parseResult(row?.result));
    const firstFive = finished.slice(0, 5);
    if (firstFive.length < 5) return baseData;

    const derived = computeRecordRows(firstFive);
    const simulatedResults = firstFive.map((match) => {
      const parsed = parseResult(match.result);
      return {
        date: match.date,
        eventId: match.eventId,
        opponent: match.opponent,
        venue: match.venue,
        score: parsed?.score ?? "-",
        outcome: parsed?.outcome ?? "Draw",
      };
    });

    const allStandings = Array.isArray(latestHistorical?.tableSnapshot) ? latestHistorical.tableSnapshot : [];
    const east = allStandings.filter((row) => /east/i.test(String(row?.conference ?? "")));
    const west = allStandings.filter((row) => /west/i.test(String(row?.conference ?? "")));
    const atlantaRow = east.find((row) => row?.isAtlanta) ?? west.find((row) => row?.isAtlanta) ?? null;
    const nextThree = (baseData?.quickSnapshot?.nextThree ?? []).slice(0, 3);
    const nextMatch = baseData?.nextMatch ?? null;
    const gamesPlayed = firstFive.length;
    const formPoints = derived.record.wins * 3 + derived.record.draws;
    const formMaxPoints = gamesPlayed > 0 ? gamesPlayed * 3 : null;

    return {
      ...baseData,
      season: `${baseData.season} [Simulation: First 5 Played]`,
      record: derived.record,
      stats: {
        ...baseData.stats,
        ...derived.stats,
      },
      position: atlantaRow
        ? {
            rank: atlantaRow.rank,
            conference: /west/i.test(String(atlantaRow.conference ?? "")) ? "Western Conference" : "Eastern Conference",
          }
        : baseData.position,
      formLastFive: derived.formLastFive,
      results: simulatedResults,
      seasonProgress: firstFive.map((match, index) => {
        const parsed = parseResult(match.result);
        const points = firstFive.slice(0, index + 1).reduce((sum, row) => {
          const outcome = parseResult(row.result)?.outcome;
          return sum + (outcome === "Win" ? 3 : outcome === "Draw" ? 1 : 0);
        }, 0);
        return {
          match: index + 1,
          date: match.date,
          opponent: match.opponent,
          result: match.result,
          points,
        };
      }),
      standings: {
        east,
        west,
        generatedAt: new Date().toISOString(),
      },
      playerStats:
        Array.isArray(latestHistorical?.rosterStats) && latestHistorical.rosterStats.length > 0
          ? latestHistorical.rosterStats
          : baseData.playerStats,
      quickSnapshot: {
        ...baseData.quickSnapshot,
        formTrend: {
          pointsLast5: formPoints,
          goalDiffLast5: derived.stats.goalsFor - derived.stats.goalsAgainst,
          formRatingOutOf5:
            formMaxPoints && formMaxPoints > 0 ? Number(((formPoints / formMaxPoints) * 5).toFixed(1)) : null,
          goalDiffPerMatch: Number((((derived.stats.goalsFor - derived.stats.goalsAgainst) / gamesPlayed) || 0).toFixed(2)),
          pointsPerMatchLastN: Number(((formPoints / gamesPlayed) || 0).toFixed(2)),
          gamesSampled: gamesPlayed,
          cleanSheetsLastN: derived.stats.cleanSheets,
          wdlLast5: { ...derived.record },
        },
        nextThree,
        playoffLine: atlantaRow
          ? {
              rank: atlantaRow.rank,
              conference: /west/i.test(String(atlantaRow.conference ?? "")) ? "West" : "East",
              points: derived.stats.points,
              lineRank: 9,
              pointsFromLine: 0,
              gamesInHand: 0,
            }
          : null,
      },
      nextMatch,
    };
  }

  const search = new URLSearchParams(window.location.search);
  const simulateFirstFive = search.get("simulate") === "first5";
  if (simulateFirstFive && data.record) {
    data = buildSimulatedFirstFive(data);
  }

  const seasonLabel = document.getElementById("seasonLabel");
  const recordLine = document.getElementById("recordLine");
  const metaStats = document.getElementById("metaStats");
  const lastFive = document.getElementById("lastFive");
  const recordChart = document.getElementById("recordChart");
  const nextMatch = document.getElementById("nextMatch");
  const countdown = document.getElementById("countdown");
  const resultsBody = document.getElementById("resultsBody");
  const resultsToggle = document.getElementById("resultsToggle");
  const standingsBody = document.getElementById("standingsBody");
  const sidebarLastUpdated = document.getElementById("sidebarLastUpdated");
  const formTrendCard = document.getElementById("formTrendCard");
  const nextThreeCard = document.getElementById("nextThreeCard");
  const playoffCard = document.getElementById("playoffCard");
  const seasonProgressChart = document.getElementById("seasonProgressChart");
  const seasonProgressLegend = document.getElementById("seasonProgressLegend");
  const onThisDayDate = document.getElementById("onThisDayDate");
  const onThisDay = document.getElementById("onThisDay");
  const rosterBody = document.getElementById("rosterBody");
  const rosterTable = document.getElementById("rosterTable");
  const rosterToggle = document.getElementById("rosterToggle");
  const homeRosterMeta = document.getElementById("homeRosterMeta");
  const recordLegend = document.getElementById("recordLegend");
  const timeline = document.getElementById("timeline");
  const historySeasonSelect = document.getElementById("historySeasonSelect");
  const historySeasonPulse = document.getElementById("historySeasonPulse");
  const historyScheduleBody = document.getElementById("historyScheduleBody");
  const historyScheduleToggle = document.getElementById("historyScheduleToggle");
  const historyRosterMeta = document.getElementById("historyRosterMeta");
  const historyRosterBody = document.getElementById("historyRosterBody");
  const historyRosterTable = document.getElementById("historyRosterTable");
  const historyRosterToggle = document.getElementById("historyRosterToggle");
  let homeRosterSort = { key: "goals", dir: "desc", type: "numeric" };
  let historyRosterSort = { key: "goals", dir: "desc", type: "numeric" };
  const expandable = [
    [resultsToggle, resultsBody], [rosterToggle, rosterBody],
    [historyScheduleToggle, historyScheduleBody], [historyRosterToggle, historyRosterBody],
  ];
  for (const [toggle, body] of expandable) {
    if (!toggle || !body) continue;
    toggle.setAttribute("aria-controls", body.id);
    toggle.setAttribute("aria-expanded", "false");
  }
  let homeResultsExpanded = false;
  let homeRosterExpanded = false;

  const HOME_RESULTS_PREVIEW_LIMIT = Math.max(data.standings?.east?.length || 0, data.standings?.west?.length || 0) || 15;
  const HOME_ROSTER_PREVIEW_LIMIT = 10;

  function ordinal(n) {
    const s = ["th", "st", "nd", "rd"];
    const v = n % 100;
    return `${n}${s[(v - 20) % 10] || s[v] || s[0]}`;
  }

  const preseason = Boolean(seasonLabel && !data.results?.length);
  if (seasonLabel) seasonLabel.textContent = data.season.replace(/\s*\(Upcoming\)$/i, "");
  if (preseason) {
    for (const node of [resultsBody, standingsBody, formTrendCard, playoffCard]) {
      node.closest(node.matches("tbody") ? "section" : "article").hidden = true;
    }
    const upcoming = data.quickSnapshot?.nextThree ?? [];
    nextThreeCard.closest("section").hidden = upcoming.length <= 1;
    nextThreeCard.closest("article").classList.add("full");
    nextThreeCard.closest("section").querySelector("h3").textContent = "Upcoming Matches";
    nextThreeCard.previousElementSibling.hidden = true;
    rosterTable.classList.add("preseason-roster");
    rosterTable.closest("section").querySelector("h3").textContent = "Roster";
    homeRosterSort = { key: "name", dir: "asc", type: "text" };
    seasonProgressChart.closest("section").querySelector("h3").textContent = "Previous Seasons";
    const previous = data.historicalSeasons?.[0];
    const pulse = previous?.seasonPulse;
    if (pulse?.points != null) {
      recordLine.closest("section").classList.add("season-recap");
      document.getElementById("pulseHeading").textContent = `${previous.season} Season Recap`;
      document.querySelector(".archive-link").hidden = false;
      recordChart.closest(".record-chart-wrap").hidden = true;
      const finale = previous.fullSchedule?.at(-1);
      const result = parseResult(finale?.result);
      if (result) {
        lastFive.previousElementSibling.textContent = "Final match";
        lastFive.innerHTML = `${result.score} ${result.outcome.toLowerCase()} ${finale.venue === "Home" ? "vs" : "at"} ${matchOpponent(finale)}`;
      } else {
        lastFive.parentElement.hidden = true;
      }
      recordLine.textContent = `${pulse.wins}W · ${pulse.draws}D · ${pulse.losses}L`;
      const stats = previous.seasonLongStats;
      renderStats([["Points", pulse.points], ["Finish", pulse.finish ?? "—"],
        ["Goals for", stats.goalsFor], ["Goals against", stats.goalsAgainst]]);
    } else {
      recordLine.closest("section").hidden = true;
      nextMatch.closest("section").classList.add("full");
    }
  }

  function renderStats(entries) {
    metaStats.innerHTML = entries.map(([label, value]) => `
      <div class="meta-item">
        <div class="meta-label">${label}</div>
        <div class="meta-value">${value}</div>
      </div>`).join("");
  }

  if (recordLine && !preseason) {
    const simulationTag = simulateFirstFive ? " (preview)" : "";
    recordLine.textContent = `${data.clubName}: ${data.record.wins}-${data.record.draws}-${data.record.losses}${simulationTag}`;
  }

  if (metaStats && !preseason) {
    const positionText =
      data.position && Number.isFinite(Number(data.position.rank))
        ? `${ordinal(Number(data.position.rank))}`
        : "-";
    const avgAttendance =
      Number(data.stats.avgAttendance) > 0 ? Number(data.stats.avgAttendance).toLocaleString() : "-";

    const statsEntries = [
      ["Points", data.stats.points],
      ["Goals for", data.stats.goalsFor],
      ["Goals against", data.stats.goalsAgainst],
      ["Position", positionText],
      ["Home", data.stats.homeRecord],
      ["Away", data.stats.awayRecord],
      ["Clean Sheets", data.stats.cleanSheets],
      ["Avg Attendance", avgAttendance],
    ];

    renderStats(statsEntries);
  }

  if (lastFive && !preseason) {
    lastFive.innerHTML = data.formLastFive
      .map((r) => `<div class="form-chip ${r.toLowerCase()}">${r}</div>`)
      .join("");
  }

  if (recordChart) {
    const total = data.record.wins + data.record.draws + data.record.losses;
    if (total > 0) {
      const winPct = (data.record.wins / total) * 100;
      const drawPct = (data.record.draws / total) * 100;
      recordChart.style.background = `conic-gradient(
        #be1622 0 ${winPct}%,
        #c9a34f ${winPct}% ${winPct + drawPct}%,
        #2f3442 ${winPct + drawPct}% 100%
      )`;
    }
  }

  if (recordLegend && !preseason) {
    const total = data.record.wins + data.record.draws + data.record.losses;
    const pct = (value) => (total > 0 ? `${Math.round((value / total) * 100)}%` : "0%");
    recordLegend.innerHTML = `
      <div class="legend-item"><span class="legend-swatch win"></span>Win (${data.record.wins}, ${pct(data.record.wins)})</div>
      <div class="legend-item"><span class="legend-swatch draw"></span>Draw (${data.record.draws}, ${pct(data.record.draws)})</div>
      <div class="legend-item"><span class="legend-swatch loss"></span>Loss (${data.record.losses}, ${pct(data.record.losses)})</div>
    `;
  }

  function upcomingClub(name) {
    const row = data.standings?.east?.find(team => team.team === name)
      ?? data.standings?.west?.find(team => team.team === name)
      ?? data.historicalSeasons?.[0]?.tableSnapshot?.find(team => team.team === name);
    return espnLink("club", row?.espnId ?? row?.teamId, name).outerHTML;
  }

  if (nextMatch) {
    const next = data.nextMatch;
    const nextDate = new Date(next?.dateISO ?? "");
    const hasMatch = next && Number.isFinite(nextDate.getTime());

    if (!hasMatch) {
      nextMatch.innerHTML = `
        <div class="next-opponent">Next Fixture TBD</div>
        <div class="next-meta">The upcoming match has not been posted by the data source yet.</div>
      `;
      if (countdown) countdown.innerHTML = "";
    } else {
      nextMatch.innerHTML = `
        <div class="next-opponent">${next.venue === "Away" ? "at" : "vs"} ${upcomingClub(next.opponent)}</div>
        <div class="next-meta">${next.competition} · ${next.stadium ?? next.venue}</div>
        <div class="next-meta">${nextDate.toLocaleString(undefined, {
          weekday: "short",
          timeZoneName: "short",
          month: "short",
          day: "numeric",
          hour: "numeric",
          minute: "2-digit",
        })}</div>
        <div class="next-meta">Watch: ${next.broadcast}</div>
      `;

      if (countdown) {
        const counters = ["Days", "Hours", "Min", "Sec"].map(label => {
          const item = document.createElement("div");
          item.className = "count-item";
          item.innerHTML = `<strong></strong><span>${label}</span>`;
          countdown.append(item);
          return item.firstElementChild;
        });
        function updateCountdown() {
          const seconds = Math.floor((nextDate.getTime() - Date.now()) / 1000);
          if (seconds <= 0) {
            clearInterval(timer);
            countdown.textContent = "Kickoff time has passed";
            return;
          }
          const values = [Math.floor(seconds / 86400), Math.floor(seconds / 3600) % 24,
            Math.floor(seconds / 60) % 60, seconds % 60];
          values.forEach((value, i) => {
            if (counters[i].textContent !== String(value)) counters[i].textContent = value;
          });
        }
        let timer;
        function syncCountdown() {
          clearInterval(timer);
          if (document.hidden) return;
          timer = setInterval(updateCountdown, 1000);
          updateCountdown();
        }
        document.addEventListener("visibilitychange", syncCountdown);
        syncCountdown();
      }
    }
  }

  if (resultsBody && !preseason) {
    const renderHomeResults = () => {
      const allResults = Array.isArray(data.results) ? data.results : [];
      const visible = homeResultsExpanded ? allResults : allResults.slice(0, HOME_RESULTS_PREVIEW_LIMIT);
      if (allResults.length === 0) {
        resultsBody.innerHTML = `<tr><td colspan="4" class="standings-empty">No recent results available yet.</td></tr>`;
      } else {
        resultsBody.innerHTML = visible
          .map((match) => {
            const resultClass = String(match.outcome ?? "").toLowerCase();
            return `
              <tr>
                <td>${formatCompactDate(match.date)}</td>
                <td>${matchOpponent(match)}</td>
                <td>${match.venue}</td>
                <td>
                  ${match.score}
                  <span class="result-chip ${resultClass}">${match.outcome}</span>
                </td>
              </tr>
            `;
          })
          .join("");
      }

      if (resultsToggle) {
        if (allResults.length <= HOME_RESULTS_PREVIEW_LIMIT) {
          resultsToggle.style.display = "none";
        } else {
          resultsToggle.style.display = "inline-block";
          resultsToggle.setAttribute("aria-expanded", String(homeResultsExpanded));
          resultsToggle.textContent = homeResultsExpanded ? "Show less" : `Show all (${allResults.length})`;
        }
      }
    };

    if (resultsToggle) {
      resultsToggle.addEventListener("click", () => {
        homeResultsExpanded = !homeResultsExpanded;
        renderHomeResults();
      });
    }
    renderHomeResults();
  }

  function valueOrDash(value) {
    return value == null || value === "" ? "-" : value;
  }

  function getSortDirection(nextKey, currentSort, nextType) {
    if (!currentSort || currentSort.key !== nextKey) return nextType === "numeric" ? "desc" : "asc";
    return currentSort.dir === "asc" ? "desc" : "asc";
  }

  function compareRosterValues(a, b, sort) {
    const key = sort?.key;
    const type = sort?.type || "text";
    const dir = sort?.dir === "asc" ? 1 : -1;
    const av = a?.[key];
    const bv = b?.[key];

    if (type === "numeric") {
      const an = Number(av);
      const bn = Number(bv);
      const aValid = Number.isFinite(an);
      const bValid = Number.isFinite(bn);
      if (aValid && bValid) return (an - bn) * dir;
      if (aValid && !bValid) return -1;
      if (!aValid && bValid) return 1;
      return 0;
    }

    const as = String(av ?? "");
    const bs = String(bv ?? "");
    return as.localeCompare(bs, undefined, { sensitivity: "base", numeric: true }) * dir;
  }

  function sortRosterRows(rows, sort) {
    return rows.slice().sort((a, b) => {
      const primary = compareRosterValues(a, b, sort);
      if (primary !== 0) return primary;

      const isDefaultScoringSort = sort?.key === "goals" && sort?.dir === "desc";
      if (isDefaultScoringSort) {
        const assistsDiff = (Number(b?.assists) || 0) - (Number(a?.assists) || 0);
        if (assistsDiff !== 0) return assistsDiff;

        const minutesDiff = (Number(b?.minutes) || 0) - (Number(a?.minutes) || 0);
        if (minutesDiff !== 0) return minutesDiff;

        const appsDiff = (Number(b?.appearances) || 0) - (Number(a?.appearances) || 0);
        if (appsDiff !== 0) return appsDiff;
      }

      return String(a?.name ?? "").localeCompare(String(b?.name ?? ""), undefined, { sensitivity: "base" });
    });
  }

  for (const header of document.querySelectorAll("th[data-sort-key]")) {
    header.tabIndex = 0;
    header.addEventListener("keydown", event => {
      if (event.key === "Enter" || event.key === " ") {
        event.preventDefault();
        header.click();
      }
    });
  }

  function updateSortHeaderIndicators(tableEl, sort) {
    if (!tableEl) return;
    const headers = tableEl.querySelectorAll("th[data-sort-key]");
    headers.forEach((th) => {
      const key = th.getAttribute("data-sort-key");
      const active = key === sort?.key;
      th.setAttribute("data-sort-dir", active ? sort.dir : "none");
      th.setAttribute("aria-sort", active ? (sort.dir === "asc" ? "ascending" : "descending") : "none");
    });
  }

  function renderStandingsRows(rows) {
    if (!rows || rows.length === 0) {
      return `<tr><td colspan="8" class="standings-empty">Standings unavailable right now.</td></tr>`;
    }

    return rows
      .map(
        (row) => `
        <tr class="${row.isAtlanta ? "atlanta-row" : ""}">
          <td>${valueOrDash(row.rank)}</td>
          <td>${espnLink("club", row.espnId ?? row.teamId, row.team).outerHTML}</td>
          <td>${valueOrDash(row.played)}</td>
          <td>${valueOrDash(row.wins)}</td>
          <td>${valueOrDash(row.draws)}</td>
          <td>${valueOrDash(row.losses)}</td>
          <td>${valueOrDash(row.goalDiff)}</td>
          <td>${valueOrDash(row.points)}</td>
        </tr>
      `,
      )
      .join("");
  }

  const conferenceButtons = document.querySelectorAll(".conference-switch button");
  let conference = "east";
  let tables = data.standings;
  function renderConference() {
    for (const button of conferenceButtons) {
      button.setAttribute("aria-pressed", String(button.dataset.side === conference));
    }
    standingsBody.closest("table").setAttribute("aria-label", conference === "east" ? "Eastern Conference" : "Western Conference");
    standingsBody.innerHTML = renderStandingsRows(tables?.[conference]);
  }

  for (const button of conferenceButtons) {
    button.addEventListener("click", () => {
      if (button.dataset.side === conference) return;
      conference = button.dataset.side;
      renderConference();
    });
  }
  if (resultsBody && !preseason) renderConference();

  const credit = document.querySelector(".feed-credit");
  if (credit) credit.hidden = data.standings?.source !== "ASA" && !data.results?.some(m => m.source === "ASA");

  if (sidebarLastUpdated) {
    const generatedAt = data.standings?.generatedAt;
    if (generatedAt) {
      const ts = new Date(generatedAt);
      sidebarLastUpdated.textContent = `Updated ${ts.toLocaleString(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })}`;
    } else {
      sidebarLastUpdated.hidden = true;
    }
  }

  if (formTrendCard && !preseason) {
    const trend = data.quickSnapshot?.formTrend;
    const wdl = trend?.wdlLast5;
    const wdlGames =
      Number.isFinite(Number(wdl?.wins)) && Number.isFinite(Number(wdl?.draws)) && Number.isFinite(Number(wdl?.losses))
        ? Number(wdl.wins) + Number(wdl.draws) + Number(wdl.losses)
        : null;
    const resultsGames = Array.isArray(data.results) ? Math.min(5, data.results.length) : null;
    const formGames = Array.isArray(data.formLastFive) ? Math.min(5, data.formLastFive.length) : null;
    const gamesSampled = Number.isFinite(Number(trend?.gamesSampled))
      ? Number(trend.gamesSampled)
      : Number.isFinite(Number(wdlGames))
        ? Number(wdlGames)
        : Number.isFinite(Number(resultsGames))
          ? Number(resultsGames)
          : Number.isFinite(Number(formGames))
            ? Number(formGames)
            : 0;

    const points5Raw = Number.isFinite(Number(trend?.pointsLast5))
      ? Number(trend.pointsLast5)
      : Number.isFinite(Number(wdl?.wins)) && Number.isFinite(Number(wdl?.draws))
        ? Number(wdl.wins) * 3 + Number(wdl.draws)
        : null;
    const goalDiffLast5 = Number.isFinite(Number(trend?.goalDiffLast5)) ? Number(trend.goalDiffLast5) : null;
    const gdPerMatchRaw =
      goalDiffLast5 != null && gamesSampled > 0
        ? Number((goalDiffLast5 / gamesSampled).toFixed(2))
        : Number.isFinite(Number(trend?.goalDiffPerMatch))
          ? Number(trend.goalDiffPerMatch)
          : null;
    const ppmRaw =
      points5Raw != null && gamesSampled > 0
        ? Number((points5Raw / gamesSampled).toFixed(2))
        : Number.isFinite(Number(trend?.pointsPerMatchLastN))
          ? Number(trend.pointsPerMatchLastN)
          : null;
    const cleanSheetsRaw = Number.isFinite(Number(trend?.cleanSheetsLastN)) ? Number(trend.cleanSheetsLastN) : null;
    const derivedCleanSheets =
      cleanSheetsRaw == null && Array.isArray(data.results)
        ? data.results.slice(0, 5).reduce((sum, row) => {
            const score = String(row?.score ?? "");
            const m = score.match(/^\s*(\d+)\s*-\s*(\d+)\s*$/);
            if (!m) return sum;
            return Number(m[2]) === 0 ? sum + 1 : sum;
          }, 0)
        : null;
    const cleanSheets = cleanSheetsRaw != null ? cleanSheetsRaw : derivedCleanSheets;

    const gdText = gdPerMatchRaw == null ? "-" : gdPerMatchRaw > 0 ? `+${gdPerMatchRaw}` : String(gdPerMatchRaw);
    const ppmText = ppmRaw == null ? "-" : ppmRaw;
    const cleanSheetsText = cleanSheets == null ? "-" : cleanSheets;
    formTrendCard.innerHTML = `
      <div><b>GD / Match:</b> ${gdText}</div>
      <div><b>Pts / Match:</b> ${ppmText}</div>
      <div><b>Clean Sheets:</b> ${cleanSheetsText}</div>
    `;
  }

  if (nextThreeCard) {
    const upcoming = data.quickSnapshot?.nextThree ?? [];
    if (upcoming.length === 0) {
      nextThreeCard.innerHTML = `<div>No upcoming matches available yet.</div>`;
    } else {
      nextThreeCard.innerHTML = upcoming
        .map((m) => {
          const dt = new Date(m.dateISO);
          const when = Number.isFinite(dt.getTime()) ? dt.toLocaleString(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }) : "TBD";
          return `<div><b>${m.venue === "Home" ? "vs" : "at"} ${upcomingClub(m.opponent)}</b> <span class="quick-muted">${when}</span></div>`;
        })
        .join("");
    }
  }

  if (playoffCard && !preseason) {
    const playoff = data.quickSnapshot?.playoffLine;
    if (!playoff) {
      playoffCard.innerHTML = `<div>Playoff line data unavailable right now.</div>`;
    } else {
      const rank = playoff.rank ?? "-";
      const positionText = Number.isFinite(Number(rank)) ? ordinal(Number(rank)) : rank;
      const diff = playoff.pointsFromLine;
      const diffText = diff == null ? "-" : diff >= 0 ? `+${diff}` : `${diff}`;
      const gih = playoff.gamesInHand;
      const gihText = gih == null ? "-" : gih >= 0 ? `+${gih}` : `${gih}`;
      playoffCard.innerHTML = `
        <div><b>Position:</b> ${positionText}</div>
        <div><b>Vs #${playoff.lineRank} Line:</b> ${diffText} pts</div>
        <div><b>Games in Hand:</b> ${gihText}</div>
      `;
    }
  }

  function progressFromSchedule(schedule, matchLimit = null) {
    let points = 0;
    const completed = (Array.isArray(schedule) ? schedule : [])
      .slice()
      .sort((a, b) => String(a?.date ?? "").localeCompare(String(b?.date ?? "")))
      .map((row) => ({ row, parsed: parseResult(row?.result) }))
      .filter((item) => item.parsed);
    const regularSeason = Number.isFinite(Number(matchLimit)) ? completed.slice(0, Number(matchLimit)) : completed;

    return regularSeason
      .map((item, index) => {
        points += item.parsed.outcome === "Win" ? 3 : item.parsed.outcome === "Draw" ? 1 : 0;
        return {
          match: index + 1,
          date: item.row.date,
          opponent: item.row.opponent,
          result: item.row.result,
          points,
        };
      });
  }

  if (seasonProgressChart && seasonProgressLegend) {
    const historical = Array.isArray(data.historicalSeasons) ? data.historicalSeasons : [];
    const currentYear = Number(data.seasonArchiveYear ?? String(data.season ?? "").match(/\b(20\d{2})\b/)?.[1]);
    const currentProgress = Array.isArray(data.seasonProgress) ? data.seasonProgress : [];
    const currentSeasonLength = Number(data.expectedRegularSeasonMatches) || 34;
    const shortSeasonLabel = (label, fallback) =>
      String(label ?? fallback ?? "")
        .replace(/\s+MLS Regular Season.*$/i, "")
        .replace(/\s+MLS Sprint Season.*$/i, " Sprint");
    const officialSeasonRow = (season) =>
      (Array.isArray(data.seasonHistory) ? data.seasonHistory : []).find(
        (row) => Number(row?.season) === Number(season?.season),
      );
    const seasonMatchCount = (season) => {
      const officialRecord = String(officialSeasonRow(season)?.record ?? "").match(/(\d+)-(\d+)-(\d+)/);
      if (officialRecord) return Number(officialRecord[1]) + Number(officialRecord[2]) + Number(officialRecord[3]);
      const pulse = season?.seasonPulse ?? {};
      const values = [pulse.wins, pulse.draws, pulse.losses].map(Number);
      return values.every(Number.isFinite) ? values.reduce((sum, value) => sum + value, 0) : null;
    };
    const seasonPoints = (season) => {
      const officialPoints = Number(officialSeasonRow(season)?.points);
      return Number.isFinite(officialPoints) ? officialPoints : Number(season?.seasonPulse?.points ?? -1);
    };
    const previousSeason = historical
      .filter((season) => Number(season?.season) < currentYear)
      .sort((a, b) => Number(b.season) - Number(a.season))[0];
    const bestSeason = historical
      .slice()
      .sort((a, b) => seasonPoints(b) - seasonPoints(a))[0];

    const series = [
      {
        year: shortSeasonLabel(data.season, Number.isFinite(currentYear) ? currentYear : "Current"),
        label: "Current",
        color: "#be1622",
        className: "current",
        values: currentProgress,
      },
      bestSeason
        ? {
            year: shortSeasonLabel(bestSeason.seasonLabel, bestSeason.season),
            label: "Club-best points season",
            color: "#c9a34f",
            className: "best",
            values: progressFromSchedule(
              bestSeason.fullSchedule,
              Math.min(currentSeasonLength, seasonMatchCount(bestSeason) ?? currentSeasonLength),
            ),
          }
        : null,
      previousSeason && Number(previousSeason.season) !== Number(bestSeason?.season)
        ? {
            year: shortSeasonLabel(previousSeason.seasonLabel, previousSeason.season),
            label: "Previous season",
            color: "#7f8595",
            className: "previous",
            values: progressFromSchedule(
              previousSeason.fullSchedule,
              Math.min(currentSeasonLength, seasonMatchCount(previousSeason) ?? currentSeasonLength),
            ),
          }
        : null,
    ].filter((item) => item && item.values.length > 0);

    if (series.length === 0) {
      seasonProgressChart.innerHTML = `<div class="progress-empty">Season progress will appear after the first completed match.</div>`;
      seasonProgressLegend.innerHTML = "";
    } else {
      const width = 760;
      const height = 300;
      const margin = { top: 18, right: 22, bottom: 38, left: 42 };
      const plotWidth = width - margin.left - margin.right;
      const plotHeight = height - margin.top - margin.bottom;
      const maxMatches = Math.max(currentSeasonLength, ...series.map((item) => item.values.length));
      const maxPointsRaw = Math.max(10, ...series.flatMap((item) => item.values.map((value) => Number(value.points) || 0)));
      const maxPoints = Math.ceil(maxPointsRaw / 10) * 10;
      const x = (match) => margin.left + (Number(match) / maxMatches) * plotWidth;
      const y = (points) => margin.top + plotHeight - (Number(points) / maxPoints) * plotHeight;
      const yTicks = Array.from({ length: maxPoints / 10 + 1 }, (_, index) => index * 10);
      const xTicks = Array.from({ length: Math.floor(maxMatches / 5) + 1 }, (_, index) => index * 5).filter(Boolean);

      const grid = [
        ...yTicks.map(
          (tick) => `
            <line class="progress-grid-line" x1="${margin.left}" y1="${y(tick)}" x2="${width - margin.right}" y2="${y(tick)}"></line>
            <text class="progress-axis-label" x="${margin.left - 10}" y="${y(tick) + 4}" text-anchor="end">${tick}</text>
          `,
        ),
        ...xTicks.map(
          (tick) => `
            <text class="progress-axis-label" x="${x(tick)}" y="${height - 12}" text-anchor="middle">${tick}</text>
          `,
        ),
        `<text class="progress-axis-label" x="${margin.left + plotWidth / 2}" y="${height - 1}" text-anchor="middle">Match</text>`,
      ].join("");

      const lines = series
        .map((item) => {
          const values = [{ match: 0, points: 0 }, ...item.values];
          const polyline = values.map((value) => `${x(value.match)},${y(value.points)}`).join(" ");
          const points = item.values
            .map(
              (value) => `
                <circle cx="${x(value.match)}" cy="${y(value.points)}" r="3" fill="${item.color}" opacity="0.9">
                  <title>${item.year}, match ${value.match}: ${value.points} points${value.opponent ? ` after ${value.opponent}` : ""}</title>
                </circle>
              `,
            )
            .join("");
          const last = item.values[item.values.length - 1];
          return `
            <polyline class="progress-line ${item.className}" points="${polyline}" stroke="${item.color}"></polyline>
            ${points}
            <circle class="progress-endpoint" cx="${x(last.match)}" cy="${y(last.points)}" r="5" fill="${item.color}"></circle>
          `;
        })
        .join("");

      seasonProgressChart.innerHTML = `
        <svg viewBox="0 0 ${width} ${height}" role="img" aria-labelledby="seasonProgressTitle seasonProgressDesc">
          <title id="seasonProgressTitle">Atlanta United cumulative season points comparison</title>
          <desc id="seasonProgressDesc">Points after each completed regular-season match for the current season, the previous season, and the club's best points season.</desc>
          ${grid}
          ${lines}
        </svg>
      `;

      seasonProgressLegend.innerHTML = series
        .map((item) => {
          const last = item.values[item.values.length - 1];
          return `
            <div class="progress-legend-item">
              <span class="progress-legend-swatch" style="background:${item.color}"></span>
              <span><b>${item.year}</b> · ${last.points} pts after ${last.match}${item.label === "Current" ? "" : ` · ${item.label}`}</span>
            </div>
          `;
        })
        .join("");
    }
  }

  function monthDayLabel(monthDay) {
    const [month, day] = String(monthDay).split("-").map(Number);
    return new Date(2000, month - 1, day).toLocaleDateString(undefined, { month: "long", day: "numeric" });
  }

  function archiveDayDistance(left, right) {
    const toDay = (monthDay) => {
      const [month, day] = monthDay.split("-").map(Number);
      return Math.round((Date.UTC(2000, month - 1, day) - Date.UTC(2000, 0, 1)) / 86400000);
    };
    const distance = Math.abs(toDay(left) - toDay(right));
    return Math.min(distance, 366 - distance);
  }

  if (onThisDay) {
    const now = new Date();
    const monthDay = `${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
    if (onThisDayDate) onThisDayDate.textContent = monthDayLabel(monthDay);

    const archiveEvents = (Array.isArray(data.historicalSeasons) ? data.historicalSeasons : [])
      .flatMap((season) =>
        (Array.isArray(season?.fullSchedule) ? season.fullSchedule : [])
          .filter((match) => parseResult(match?.result) && /^\d{4}-\d{2}-\d{2}$/.test(String(match?.date ?? "")))
          .map((match) => ({ ...match, season: season.season, seasonLabel: season.seasonLabel, monthDay: String(match.date).slice(5) })),
      )
      .sort((a, b) => Number(b.season) - Number(a.season));

    const exact = archiveEvents.filter((event) => event.monthDay === monthDay);
    let visible = exact;
    let nearbyLabel = "";
    if (visible.length === 0 && archiveEvents.length > 0) {
      const closestDistance = Math.min(...archiveEvents.map((event) => archiveDayDistance(monthDay, event.monthDay)));
      if (closestDistance <= 4) {
        visible = archiveEvents.filter((event) => archiveDayDistance(monthDay, event.monthDay) === closestDistance);
        nearbyLabel = `Nearby in club history · ${monthDayLabel(visible[0].monthDay)}`;
      }
    }

    const eventCards = visible
      .slice(0, 3)
      .map((event) => {
        const parsed = parseResult(event.result);
        const opponentPrefix = String(event.venue).toLowerCase() === "home" ? "vs" : "at";
        return `
          <article class="otd-event">
            <div class="otd-year">${String(event.seasonLabel ?? event.season).replace(/\s+MLS (Regular|Sprint) Season.*$/i, "")}</div>
            <div class="otd-title">${parsed.score} ${opponentPrefix} ${matchOpponent(event)}</div>
            <div class="otd-meta">${parsed.outcome} · ${event.venue} · MLS</div>
          </article>
        `;
      })
      .join("");

    if (exact.length > 0) {
      onThisDay.innerHTML = eventCards;
    } else if (visible.length > 0) {
      onThisDay.innerHTML = `
        <div class="otd-empty">No archived Atlanta match was played on ${monthDayLabel(monthDay)}.</div>
        <div class="otd-nearby-label">${nearbyLabel}</div>
        ${eventCards}
      `;
    } else {
      onThisDay.innerHTML = `<div class="otd-empty">No archived Atlanta match was played on ${monthDayLabel(monthDay)}.</div>`;
    }
  }

  function renderPlayerRows(players) {
    return players
      .map(
        (p) => `
        <tr>
          <td>${valueOrDash(p.number)}</td>
          <td>${playerLink(p).outerHTML}</td>
          <td>${valueOrDash(p.position)}</td>
          <td>${valueOrDash(p.appearances)}</td>
          <td>${valueOrDash(p.goals)}</td>
          <td>${valueOrDash(p.assists)}</td>
          <td>${valueOrDash(p.minutes)}</td>
        </tr>
      `,
      )
      .join("");
  }

  if (rosterBody) {
    const renderHomeRoster = () => {
      const players = data.playerStats ?? [];
      if (homeRosterMeta) {
        const seasonMatch = String(data.season ?? "").match(/\b(20\d{2})\b/);
        const seasonPrefix = seasonMatch ? `${seasonMatch[1]} ` : "";
        homeRosterMeta.textContent =
          players.length > 0
            ? `${seasonPrefix}· ${players.length} players`
            : "Roster stats unavailable right now.";
      }
      if (players.length === 0) {
        rosterBody.innerHTML = `<tr><td colspan="7" class="standings-empty">Roster stats unavailable right now.</td></tr>`;
      } else {
        const sorted = sortRosterRows(players, homeRosterSort);
        const visible = homeRosterExpanded ? sorted : sorted.slice(0, HOME_ROSTER_PREVIEW_LIMIT);
        rosterBody.innerHTML = renderPlayerRows(visible);
      }
      if (rosterToggle) {
        if (players.length <= HOME_ROSTER_PREVIEW_LIMIT) {
          rosterToggle.style.display = "none";
        } else {
          rosterToggle.style.display = "inline-block";
          rosterToggle.setAttribute("aria-expanded", String(homeRosterExpanded));
          rosterToggle.textContent = homeRosterExpanded ? "Show less" : `Show all (${players.length})`;
        }
      }
      updateSortHeaderIndicators(rosterTable, homeRosterSort);
    };

    if (rosterTable) {
      rosterTable.querySelectorAll("th[data-sort-key]").forEach((th) => {
        th.addEventListener("click", () => {
          const key = th.getAttribute("data-sort-key");
          const type = th.getAttribute("data-sort-type") || "text";
          homeRosterSort = { key, type, dir: getSortDirection(key, homeRosterSort, type) };
          renderHomeRoster();
        });
      });
    }

    if (rosterToggle) {
      rosterToggle.addEventListener("click", () => {
        homeRosterExpanded = !homeRosterExpanded;
        renderHomeRoster();
      });
    }

    renderHomeRoster();
  }

  if (timeline) {
    timeline.closest("section").hidden = !data.timeline?.length;
    timeline.innerHTML = (data.timeline ?? [])
      .map(
        (item) => `
        <div class="timeline-item">
          <b>${item.year}</b> ${item.text}
        </div>
      `,
      )
      .join("");
  }

  if (historySeasonSelect && historySeasonPulse && historyScheduleBody && standingsBody) {
    const ROSTER_PREVIEW_LIMIT = 10;
    let scheduleExpanded = false;
    let rosterExpanded = false;
    let activeHistoricalSeason = null;

    const historicalSeasons = data.historicalSeasons ?? [];
    if (!historicalSeasons.length) {
      historySeasonPulse.textContent = "No archived seasons available.";
      historySeasonSelect.closest("label").hidden = true;
      for (const body of [historyScheduleBody, standingsBody, historyRosterBody]) {
        body.closest("section").hidden = true;
      }
    }
    const historicalSeasonKey = (season) => String(season?.seasonId ?? season?.season ?? "");
    const historicalSeasonOptionLabel = (season) =>
      String(season?.seasonLabel ?? season?.season ?? "")
        .replace(/\s+MLS Regular Season.*$/i, "")
        .replace(/\s+MLS Sprint Season.*$/i, " Sprint");

    if (historyRosterTable) {
      historyRosterTable.querySelectorAll("th[data-sort-key]").forEach((th) => {
        th.addEventListener("click", () => {
          const key = th.getAttribute("data-sort-key");
          const type = th.getAttribute("data-sort-type") || "text";
          historyRosterSort = { key, type, dir: getSortDirection(key, historyRosterSort, type) };
          renderRosterSeason(historySeasonSelect.value);
        });
      });
      updateSortHeaderIndicators(historyRosterTable, historyRosterSort);
    }

    historySeasonSelect.innerHTML = historicalSeasons
      .map((season) => `<option value="${historicalSeasonKey(season)}">${historicalSeasonOptionLabel(season)}</option>`)
      .join("");

    function renderScheduleRows(selected) {
      const schedule = (selected.fullSchedule ?? []).slice().reverse();
      const previewLimit = Math.max(tables.east.length, tables.west.length) || 15;
      const visible = scheduleExpanded ? schedule : schedule.slice(0, previewLimit);

      if (schedule.length === 0) {
        historyScheduleBody.innerHTML = `<tr><td colspan="4" class="standings-empty">No results available for this season.</td></tr>`;
        if (historyScheduleToggle) {
          historyScheduleToggle.style.display = "none";
        }
        return;
      }

      historyScheduleBody.innerHTML = visible
        .map(
          (match) => {
            const parsed = parseResult(match?.result);
            const outcomeClass = String(parsed?.outcome ?? "").toLowerCase();
            const resultCell = parsed
              ? `${parsed.score} <span class="result-chip ${outcomeClass}">${parsed.outcome}</span>`
              : valueOrDash(match.result);
            return `
              <tr>
                <td>${formatCompactDate(match.date)}</td>
                <td>${matchOpponent(match)}</td>
                <td>${valueOrDash(match.venue)}</td>
                <td>${resultCell}</td>
              </tr>
            `;
          },
        )
        .join("");

      if (historyScheduleToggle) {
        if (schedule.length <= previewLimit) {
          historyScheduleToggle.style.display = "none";
        } else {
          historyScheduleToggle.style.display = "inline-block";
          historyScheduleToggle.setAttribute("aria-expanded", String(scheduleExpanded));
          historyScheduleToggle.textContent = scheduleExpanded ? "Show less" : `Show all (${schedule.length})`;
        }
      }
    }

    function renderHistoricalSeason(seasonValue) {
      const selected =
        historicalSeasons.find((season) => historicalSeasonKey(season) === String(seasonValue)) ?? historicalSeasons[0];
      if (!selected) return;
      activeHistoricalSeason = selected;
      if (credit) credit.hidden = selected.tableSource !== "ASA" && !selected.fullSchedule?.some(m => m.source === "ASA");

      const pulse = selected.seasonPulse ?? {};
      const roster = Array.isArray(selected.rosterStats) ? selected.rosterStats : [];
      const goals = Math.max(0, ...roster.map(player => Number(player.goals) || 0));
      const leaders = goals ? roster.filter(player => Number(player.goals) === goals) : [];
      const topScorerText = leaders.map(player => playerLink(player).outerHTML).join(" · ") || "—";
      const attendanceValue = selected.seasonLongStats?.avgAttendance;
      const attendanceText =
        Number.isFinite(Number(attendanceValue)) && Number(attendanceValue) > 0
          ? Number(attendanceValue).toLocaleString()
          : "-";
      const recordText =
        pulse.wins == null || pulse.draws == null || pulse.losses == null ? "-" : `${pulse.wins}-${pulse.draws}-${pulse.losses}`;

      const stats = selected.seasonLongStats ?? {};
      const goalDiff = stats.goalsFor != null && stats.goalsAgainst != null
        ? stats.goalsFor - stats.goalsAgainst : null;
      const summary = [
        ["Record (W-D-L)", recordText],
        ["Points", pulse.points],
        ["Finish", pulse.finish],
        ["Goals for", stats.goalsFor],
        ["Goals against", stats.goalsAgainst],
        ["Goal diff.", goalDiff > 0 ? `+${goalDiff}` : goalDiff],
      ];
      const details = [
        ["Home", stats.homeRecord],
        ["Away", stats.awayRecord],
        ["Avg. attendance", attendanceText],
        ["Playoffs", pulse.playoffs],
        [leaders.length > 1 ? `Top scorers · ${goals} each` : goals ? `Top scorer · ${goals}` : "Top scorer", topScorerText],
      ];
      const metrics = entries => entries.map(([label, value]) =>
        `<div><dt>${label}</dt><dd>${valueOrDash(value)}</dd></div>`).join("");
      historySeasonPulse.innerHTML = `
        <dl class="season-numbers">${metrics(summary)}</dl>
        <dl class="season-details">${metrics(details)}</dl>`;

      const rows = selected.tableSnapshot ?? [];
      tables = {
        east: rows.filter(row => /east/i.test(row.conference)),
        west: rows.filter(row => /west/i.test(row.conference)),
      };
      renderConference();
      renderScheduleRows(selected);
    }

    function selectSeason(key) {
      scheduleExpanded = rosterExpanded = false;
      historySeasonSelect.value = key;
      renderHistoricalSeason(key);
      renderRosterSeason(key);
    }

    if (historyScheduleToggle) {
      historyScheduleToggle.addEventListener("click", () => {
        scheduleExpanded = !scheduleExpanded;
        if (activeHistoricalSeason) renderScheduleRows(activeHistoricalSeason);
      });
    }

    function renderRosterSeason(seasonValue) {
      if (!historyRosterBody) return;
      const selected =
        historicalSeasons.find((season) => historicalSeasonKey(season) === String(seasonValue)) ?? historicalSeasons[0];
      if (!selected) return;
      const roster = Array.isArray(selected.rosterStats) ? selected.rosterStats : [];

      if (historyRosterMeta) {
        historyRosterMeta.textContent =
          roster.length > 0
            ? `${selected.season} · ${roster.length} players`
            : `${selected.season} roster stats unavailable (data source may not expose season-level player stats for this year).`;
      }

      if (roster.length === 0) {
        historyRosterBody.innerHTML = `<tr><td colspan="7" class="standings-empty">Historical roster stats unavailable for this season.</td></tr>`;
        if (historyRosterToggle) historyRosterToggle.style.display = "none";
      } else {
        const sorted = sortRosterRows(roster, historyRosterSort);
        const visible = rosterExpanded ? sorted : sorted.slice(0, ROSTER_PREVIEW_LIMIT);
        historyRosterBody.innerHTML = renderPlayerRows(visible);

        if (historyRosterToggle) {
          if (roster.length <= ROSTER_PREVIEW_LIMIT) {
            historyRosterToggle.style.display = "none";
          } else {
            historyRosterToggle.style.display = "inline-block";
            historyRosterToggle.setAttribute("aria-expanded", String(rosterExpanded));
            historyRosterToggle.textContent = rosterExpanded ? "Show less" : `Show all (${roster.length})`;
          }
        }
      }
      updateSortHeaderIndicators(historyRosterTable, historyRosterSort);
    }

    historySeasonSelect.addEventListener("change", () => selectSeason(historySeasonSelect.value));

    if (historyRosterToggle) {
      historyRosterToggle.addEventListener("click", () => {
        rosterExpanded = !rosterExpanded;
        renderRosterSeason(historySeasonSelect.value);
      });
    }

    if (historicalSeasons.length) selectSeason(historicalSeasonKey(historicalSeasons[0]));
  }
})();
