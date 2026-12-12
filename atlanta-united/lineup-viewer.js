(() => {
  if (!window.ATL_DATA) return;
  window.ATL_LINEUPS = {};
  const sheets = new Map();

  // Each file is loaded only when its season is requested, including on local file previews.
  function loadSeason(key) {
    if (!/^\d{4}(-sprint|-\d{2})?$/.test(key)) return Promise.reject(new Error("Unknown season"));
    if (!sheets.has(key)) {
      sheets.set(key, new Promise((resolve, reject) => {
        const script = document.createElement("script");
        script.src = `lineups/${key}.js`;
        script.onload = () => {
          const rows = window.ATL_LINEUPS[key];
          if (rows?.length) resolve(rows);
          else reject(new Error("No games"));
        };
        script.onerror = reject;
        document.head.append(script);
      }).catch(error => {
        sheets.delete(key);
        throw error;
      }));
    }
    return sheets.get(key);
  }

  // ESPN position codes, left to right from Atlanta's perspective. Never force an unknown shape.
  const shapes = {
    "4-2-3-1": "LB CD-L CD-R RB/LM RM/AM-L AM AM-R/F",
    "4-3-3": "LB CD-L CD-R RB/LM CM RM/LF F RF",
    "4-4-2": "LB CD-L CD-R RB/LM CM-L CM-R RM/CF-L CF-R",
    "4-4-1-1": "LB CD-L CD-R RB/LM CM-L CM-R RM/RCF/F",
    "4-1-2-1-2": "LB CD-L CD-R RB/DM/LM RM/AM/CF-L CF-R",
    "4-1-4-1": "LB CD-L CD-R RB/DM/LM CM-L CM-R RM/F",
    "3-4-3": "CD-L CD CD-R/LM CM-L CM-R RM/CF-L F CF-R",
    "3-4-2-1": "CD-L CD CD-R/LM CM-L CM-R RM/CF-L CF-R/F",
    "3-4-1-2": "CD-L CD CD-R/LM CM-L CM-R RM/AM/CF-L CF-R",
    "3-1-4-2": "CD-L CD CD-R/SW/LM CM-L CM-R RM/CF-L CF-R",
    "3-5-2": "CD-L CD CD-R/LM CM-L AM CM-R RM/CF-L CF-R",
    "3-5-1-1": "CD-L CD CD-R/LM CM-L AM CM-R RM/RCF/F",
    "5-3-2": "LB CD-L CD CD-R RB/CM-L CM CM-R/CF-L CF-R",
    "5-4-1": "LB CD-L CD CD-R RB/LM CM-L CM-R RM/F",
  };

  const dateFormat = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", year: "numeric" });
  const dateLabel = match => dateFormat.format(new Date(match.date + "T12:00:00"));
  const opponent = match => `${match.venue === "Home" ? "vs" : "at"} ${match.opponent}`;
  function element(tag, className, text) {
    const el = document.createElement(tag);
    el.className = className;
    if (text != null) el.textContent = text;
    return el;
  }

  function pitchFor({ formation, players }) {
    if (!shapes[formation]) return null;
    const roles = new Map(players.map(p => [p.position, p]));
    const lines = ("G/" + shapes[formation]).split("/").map(line => line.split(" ").map(role => roles.get(role)));
    if (lines.flat().some(p => !p)) return null;
    const pitch = element("div", "formation-pitch");
    pitch.setAttribute("aria-hidden", "true");
    pitch.innerHTML = `<div class="pitch-half-line"></div><div class="pitch-center-circle"></div>
      <div class="pitch-box pitch-box-top"></div><div class="pitch-box pitch-box-bottom"></div>
      <div class="pitch-goal pitch-goal-top"></div><div class="pitch-goal pitch-goal-bottom"></div>`;
    for (const line of lines.reverse()) {
      const row = element("div", "xi-line");
      for (const player of line) {
        const slot = element("div", "formation-slot");
        slot.append(element("b", "formation-dot", player.number || player.position),
          element("span", "formation-player", player.name.split(" ").at(-1)));
        row.append(slot);
      }
      pitch.append(row);
    }
    return pitch;
  }

  function render(container, match) {
    container.replaceChildren();
    const meta = element("div", "xi-meta");
    meta.append(element("strong", "", `${dateLabel(match)} · ${opponent(match)}`),
      element("span", "", [match.competition, match.formation].filter(Boolean).join(" · ")));
    container.append(meta);
    if (match.players?.length === 11) {
      const body = element("div", "xi-body");
      const pitch = pitchFor(match);
      if (pitch) body.append(pitch);
      const list = element("ul", "xi-list");
      for (const player of match.players) {
        const item = element("li", "");
        item.append(element("b", "", player.number), element("span", "", player.name),
          element("small", "", player.position === "G" ? "GK" : player.position));
        list.append(item);
      }
      body.append(list);
      container.append(body);
    } else {
      container.append(element("p", "muted-copy", "The full starting XI hasn’t been reported yet."));
    }
    const link = element("a", "archive-link", "ESPN match sheet ↗");
    link.href = `https://www.espn.com/soccer/lineups/_/gameId/${match.id}`;
    link.target = "_blank";
    link.rel = "noopener noreferrer";
    container.append(link);
  }

  const notable = document.getElementById("notableMatch");
  if (notable) {
    const panel = document.getElementById("notableSheet");
    async function showNotable() {
      const id = notable.value;
      panel.textContent = "Loading starters…";
      try {
        const matches = await loadSeason(notable.selectedOptions[0].dataset.season);
        if (notable.value === id) render(panel, matches.find(match => match.id === id));
      } catch {
        if (notable.value === id) panel.textContent = "This lineup could not load. Select another match or refresh.";
      }
    }
    notable.addEventListener("change", showNotable);
    document.querySelectorAll(".honors button").forEach(button => {
      button.addEventListener("click", () => {
        notable.value = button.dataset.match;
        showNotable();
        notable.focus({ preventScroll: true });
        document.getElementById("lineups").scrollIntoView({ block: "start" });
      });
    });
    showNotable();
    return;
  }

  const dialog = document.createElement("dialog");
  dialog.className = "xi-dialog";
  dialog.setAttribute("aria-labelledby", "xiTitle");
  dialog.innerHTML = `
    <div class="card-head"><h3 id="xiTitle">Starting XIs</h3>
      <form method="dialog"><button class="history-toggle-btn">Close</button></form></div>
    <div class="xi-tools" hidden>
      <select class="formation-select" aria-label="Competition" id="xiCompetition">
        <option value="all">All competitions</option><option value="mls">MLS only</option>
      </select>
      <button type="button" class="history-toggle-btn" id="xiFirst">First match</button>
      <button type="button" class="history-toggle-btn" id="xiLast">Last match</button>
      <select class="formation-select" aria-label="Match" id="xiMatch"></select>
    </div>
    <div id="xiSheet" aria-live="polite"></div>`;
  document.body.append(dialog);
  const tools = dialog.querySelector(".xi-tools");
  const select = dialog.querySelector("#xiMatch");
  const competition = dialog.querySelector("#xiCompetition");
  const panel = dialog.querySelector("#xiSheet");
  let games = [];
  let filtered = [];
  function show(index) {
    select.selectedIndex = index;
    render(panel, filtered[index]);
  }
  function filter() {
    filtered = games.filter(m => competition.value === "all" || m.league === "usa.1");
    select.replaceChildren(...filtered.map(m => new Option(`${dateLabel(m)} · ${opponent(m)}`, m.id)));
    show(filtered.length - 1);
  }
  competition.addEventListener("change", filter);
  select.addEventListener("change", () => show(select.selectedIndex));
  dialog.querySelector("#xiFirst").addEventListener("click", () => show(0));
  dialog.querySelector("#xiLast").addEventListener("click", () => show(filtered.length - 1));

  for (const button of document.querySelectorAll("[data-open-xi]")) {
    button.addEventListener("click", async () => {
      const key = document.getElementById("historySeasonSelect")?.value ?? window.ATL_DATA.lineupSeasonId;
      dialog.querySelector("h3").textContent = `${key.replace("-sprint", " Sprint")} Starting XIs`;
      tools.hidden = true;
      panel.textContent = "Loading starters…";
      dialog.showModal();
      dialog.scrollTop = 0;
      try {
        games = await loadSeason(key);
        competition.value = "all";
        competition.hidden = !games.some(m => m.league === "usa.1") || games.every(m => m.league === "usa.1");
        tools.hidden = false;
        filter();
      } catch {
        panel.textContent = "No lineup is available right now. Close and reopen to retry.";
      }
    });
  }
})();
