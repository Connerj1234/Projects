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
          script.remove();
          const rows = window.ATL_LINEUPS[key];
          if (rows?.length) resolve(rows);
          else reject(new Error("No games"));
        };
        script.onerror = error => { script.remove(); reject(error); };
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
    pitch.setAttribute("role", "group");
    pitch.setAttribute("aria-label", "Formation");
    pitch.innerHTML = `<div class="pitch-half-line"></div><div class="pitch-center-circle"></div>
      <div class="pitch-box pitch-box-top"></div><div class="pitch-box pitch-box-bottom"></div>
      <div class="pitch-goal pitch-goal-top"></div><div class="pitch-goal pitch-goal-bottom"></div>`;
    for (const line of lines.reverse()) {
      const row = element("div", "xi-line");
      for (const player of line) {
        const slot = window.ATLPlayerLink(player);
        slot.classList.add("formation-slot");
        slot.tabIndex = -1;
        slot.replaceChildren();
        slot.append(element("b", "formation-dot", player.number || player.position),
          element("span", "formation-player", player.name.split(" ").at(-1)));
        row.append(slot);
      }
      pitch.append(row);
    }
    return pitch;
  }

  function render(container, match, caption = `${dateLabel(match)} · ${opponent(match)}`) {
    container.removeAttribute("aria-busy");
    container.replaceChildren();
    const meta = element("div", "xi-meta");
    meta.append(element("strong", "", caption),
      element("span", "", [match.competition, match.formation].filter(Boolean).join(" · ")));
    container.append(meta);
    if (match.players?.length === 11) {
      const body = element("div", "xi-body");
      const pitch = pitchFor(match);
      if (pitch) body.append(pitch);
      const list = element("ul", "xi-list");
      for (const player of match.players) {
        const item = element("li", "");
        item.append(element("b", "", player.number), window.ATLPlayerLink(player),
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
    const trophies = document.querySelectorAll(".honors button");
    async function showNotable() {
      const id = notable.value;
      for (const button of trophies) button.setAttribute("aria-pressed", String(button.dataset.match === id));
      panel.setAttribute("aria-busy", "true");
      if (!panel.childElementCount) panel.textContent = "Loading starters…";
      try {
        const matches = await loadSeason(notable.selectedOptions[0].dataset.season);
        if (notable.value === id) render(panel, matches.find(match => match.id === id));
      } catch {
        if (notable.value !== id) return;
        panel.removeAttribute("aria-busy");
        const retry = element("button", "history-toggle-btn", "Retry");
        retry.addEventListener("click", showNotable);
        panel.replaceChildren("Lineup unavailable. ", retry);
      }
    }
    notable.addEventListener("change", showNotable);
    trophies.forEach(button => {
      button.addEventListener("click", () => {
        if (notable.value === button.dataset.match) return;
        notable.value = button.dataset.match;
        showNotable();
      });
    });
    showNotable();
    return;
  }

  const section = document.getElementById("lineups");
  if (!section) return;
  const season = document.getElementById("historySeasonSelect");
  const tools = section.querySelector(".xi-tools");
  const select = document.getElementById("xiMatch");
  const competition = document.getElementById("xiCompetition");
  const panel = document.getElementById("xiSheet");
  const first = document.getElementById("xiFirst");
  const last = document.getElementById("xiLast");
  let games = [];
  let filtered = [];
  let request = 0;

  function show(index) {
    select.selectedIndex = index;
    render(panel, filtered[index], `Match ${index + 1} of ${filtered.length}`);
  }

  function filter() {
    filtered = games.filter(m => competition.value === "all" || m.league === "usa.1");
    select.replaceChildren(...filtered.map(m => new Option(`${dateLabel(m)} · ${opponent(m)}`, m.id)));
    first.hidden = last.hidden = filtered.length < 2;
    show(filtered.length - 1);
  }

  async function showSeason() {
    const key = season ? season.value : window.ATL_DATA.lineupSeasonId;
    const current = ++request;
    section.hidden = !key;
    if (!key) return;
    document.getElementById("xiTitle").textContent = `${key.replace("-sprint", " Sprint")} Starting XIs`;
    tools.hidden = competition.hidden = true;
    panel.setAttribute("aria-busy", "true");
    panel.textContent = "Loading starters…";
    try {
      const rows = await loadSeason(key);
      if (current !== request) return;
      games = rows;
      competition.hidden = !games.some(m => m.league === "usa.1") || games.every(m => m.league === "usa.1");
      if (competition.hidden) competition.value = "all";
      tools.hidden = false;
      filter();
    } catch {
      if (current !== request) return;
      panel.removeAttribute("aria-busy");
      const retry = element("button", "history-toggle-btn", "Retry");
      retry.addEventListener("click", showSeason);
      panel.replaceChildren("Lineups unavailable for this season. ", retry);
    }
  }

  competition.addEventListener("change", filter);
  select.addEventListener("change", () => show(select.selectedIndex));
  first.addEventListener("click", () => show(0));
  last.addEventListener("click", () => show(filtered.length - 1));

  // Keep the initial page light. Read the latest year selection when the section comes into view.
  function start() {
    season?.addEventListener("change", showSeason);
    showSeason();
  }
  if ("IntersectionObserver" in window) {
    const observer = new IntersectionObserver(entries => {
      if (!entries.some(entry => entry.isIntersecting)) return;
      observer.disconnect();
      start();
    }, { rootMargin: "350px" });
    observer.observe(section);
  } else {
    start();
  }
})();
