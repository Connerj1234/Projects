# Atlanta United Fan Hub - Implementation Roadmap

## Pages and starting XIs
- Home shows the active season. During the offseason the recap links to the most recent season with match sheets.
- Seasons (`history.html`) holds MLS records, results, standings, player stats and the lineup viewer. The first and last controls follow the selected competition filter. MLS includes playoffs. The default includes competitive cup games and excludes friendlies.
- Club History (`club.html`) holds honors, notable starting XIs and the timeline. Trophy buttons and notable matches use the same ESPN event IDs as the season files.
- The updater fetches ESPN's combined schedule for the current and previous calendar years, using the existing MLS fixtures as a fallback. It groups matches by Atlanta date and season ID, including the 2027 Sprint and summer-to-spring seasons. Missing sheets are retried. Completed sheets are preserved. Only 11 distinct starter IDs are accepted.
- Each `lineups/<season-id>.js` is loaded on demand. A player list is always shown for complete XIs. Pitch diagrams require known positions and a reported formation.
- Run `npm run backfill-lineups` to check all years for missing sheets and `npm run test-lineups` to check coverage and retries. The initial 2017–26 archive contains 347 MLS and 38 other competitive matches.

## Completed
- History page Season Explorer is live:
  - historical season pulse
  - full schedule table
  - table snapshot
- Season Explorer UI updates shipped:
  - removed old Season History card
  - full schedule limited to 15 rows with expand/collapse toggle
  - table snapshot sorted by highest points
  - `#` column now reflects displayed (points-sorted) order
  - season pulse expanded to 10 cards in a 2x5 layout
  - added Top Scorer and Attendance cards
  - cleaned season meta text to remove noisy import suffixes
- Historical data architecture split shipped:
  - `historical-data.json` added as historical cache
  - `npm run backfill-historical` added for one-time/occasional historical refresh
  - `npm run update-data` now uses live feeds for current season and local historical cache for history page
- Historical data quality tooling shipped:
  - `npm run normalize-historical` to normalize cached season pulse/stats from stored schedules
  - `npm run audit-historical` to generate `HISTORICAL_DATA_QUALITY_REPORT.md`
  - current audit reports no blocking issues across 2017-2025 cached seasons
- Club timeline overhaul shipped:
  - season-by-season timeline expanded across club lifecycle
  - includes manager changes, major signings/transfers, and trophy milestones
- Season Explorer note added:
  - explicit callout that domestic/international cup results are excluded from this view
- Historical roster stats shipped and populated:
  - imported/persisted 2017-2025 historical roster stats into `historical-data.json`
  - history roster table has season selector
  - history roster table sorted by clicking column headers
  - history roster limited to 10 rows with expand/collapse toggle
- In-season historical sync workflow shipped:
  - `npm run update-data` now upserts the active season into `historical-data.json`
  - write to `historical-data.json` happens only when active-season data actually changes (insert/update diff check)
  - no-write path is explicit when nothing changed to avoid noisy churn
  - active-season historical row is built from live fixtures/standings/roster snapshots
  - this keeps history current during the season while preserving end-of-season finalize pass
  - history page receives non-current seasons only (active season is excluded from `data.js` history payload)
  - offseason handoff logic promotes home page season to next year once current-season fixtures are fully completed
- Home roster quality-of-life updates shipped:
  - home roster table sorted by clicking column headers
  - status/starts UI columns removed for cleaner presentation

## Recently Completed
- Responsive mobile layout polish shipped:
  - desktop retains the full-height sticky sidebar
  - mobile uses a compact sticky brand/navigation bar without the sidebar footer
  - mobile home-page titling uses a single-row Season Tracker heading with a compact Current pill
  - mobile page gutters are consistent across all cards and Season Pulse uses the full card width
  - Season Pulse uses a condensed side-by-side donut/legend panel on small screens
  - Season Progress removes the mobile-only empty chart space and keeps a compact legend
  - recent-result dates use compact two-digit years and roster tables preserve readable column widths with horizontal scrolling
  - conference-position history tracking and UI were removed
- MLS calendar-transition hardening shipped:
  - 2027 Sprint Season routing uses the announced 14-match season and eighth-place playoff line
  - the 2027-28 season is grouped as one archive across both calendar years instead of being split at January 1
  - the 2027-28 playoff-line card stays unavailable until MLS finalizes that still-unannounced playoff format, avoiding a stale hardcoded cutoff
  - subsequent summer-to-spring seasons use the same cross-year season-window model
  - standings and roster requests use the active season's query year through the winter portion of a season
  - normalization and audit tools respect configured season length, including the 14-match Sprint Season
  - `npm run test-season-routing` covers legacy, Sprint, and cross-year calendar cases
- Home-page lightweight history/progress additions shipped:
  - added a cumulative regular-season points chart comparing the current season, previous season, and club-best points season
  - comparison lines use official regular-season record lengths so playoff matches do not inflate the chart
  - added an On This Day archive card using historical match data, with a nearby-date fallback when no exact anniversary exists
  - current-season progress is generated automatically by the existing daily data update flow
- Form + Trend logic and copy cleanup shipped:
  - removed Form Rating from Quick Fan Check card
  - early-season averages now correctly use completed matches in current max-5 window
  - GD/Match and Pts/Match now compute from available completed matches (before hitting 5)
- Quick Fan Check + standings naming cleanup shipped:
  - "Next 3 Fixtures" -> "Next 3 Matches"
  - "Live Standings Snapshot" -> "Live Standings"
  - removed standalone standings updated timestamp from home card (sidebar remains source of truth)
- Playoff Line card simplification shipped:
  - "Rank" replaced with ordinal "Position" (example: 12th)
  - removed conference suffix and points row from that card
- History page wording cleanup shipped:
  - "Table Snapshot" -> "East Standings"
  - season pulse card label "Attendance" -> "Avg Attendance"
  - season meta notes normalize "fixtures/games" wording to "matches"
- Expand/collapse button UX refresh shipped:
  - toggle labels standardized to compact copy (`Show all (N)` / `Show less`)
  - shared toggle styling updated for better fit in top-right card headers
- Production automation hardening shipped:
  - canonical cron updater script tracked in repo at `scripts/update-and-push.sh`
  - server cron flow verified end-to-end with live run logs
  - the publisher stages only site snapshots and season lineup files
  - lock-file guard in updater prevents overlapping runs
- GitHub Actions daily updater removed:
  - `.github/workflows/update-data.yml` deleted to prevent overlap with server cron source-of-truth
- Historical alerting setup used Postfix and a tested cron mail path. On November 24, 2026, Postfix was active and the installed cron redirected both output streams to `/home/conner/atlanta-update.log`. Current failure-email delivery is unverified.

## Now
### 1. Deepen Starting XI Module
- Add lineup metadata chips (formation, competition, date, score).
- Add optional bench/subs section under the pitch. (not likely- comment added by user)

### 2. Expand Player Stats (Current + Historical)
- Target columns to add/standardize across home + history roster tables:
  - `xG`
  - `xA`
  - `Pass%`
  - optional follow-ons after source validation: key passes, progressive passes/carries, duel win%
- Data shape policy:
  - current season (`data.js`) and `historical-data.json` should share the same roster stat keys so table rendering stays schema-compatible
  - missing values should remain `null` (not coerced to `0`) to avoid false precision in early-season snapshots
- Source/merge policy:
  - keep current multi-source ingest order (ESPN -> MLS Stats API -> FBref fallback)
  - map advanced columns by source and merge per-player with de-dupe rules already used for core stats
  - do not treat rows as "usable" when advanced stats are entirely null/empty
- Historical backfill plan:
  1. define per-column source mapping and unit normalization (`Pass%` scale/rounding, `xG/xA` numeric precision)
  2. run one-time backfill for past seasons into `historical-data.json`
  3. normalize + audit, then keep daily in-season upsert for the active season
  4. confirm home/history tables sort correctly for each new numeric column
- Quality gates for rollout:
  - keep last meaningful season snapshot if a new pull is zero-only
  - verify counts with the existing "liveMeaningful/histMeaningful" check after deploy
  - accept partial coverage early season, but block regressions where previously populated players lose stats unexpectedly

### 3. Season Explorer Conference Expansion (Planned, Not Implemented Yet)
- Goal:
  - add Western Conference standings back into Season Explorer (East remains primary/default context for Atlanta)
- Layout options to decide before implementation:
  1. full-width schedule first, then East + West standings split below (mirrors home page pattern)
  2. keep current two-column layout and add an East/West switcher in the standings panel (default East)
- Current lean:
  - prefer option 1 (full-width schedule + East/West below) for clarity and consistency with home page
  - concern to evaluate during build: avoid making the Season Explorer card feel too long/heavy on smaller screens
- Scope note:
  - roadmap/planning item only for now; no implementation in this phase

## Data/Architecture
- Keep versioned model split between `currentSeason` and `historicalSeasons`.
- Add cache strategy for historical pulls.
- Add schema validation for generated `data.js`.
- Season lifecycle policy:
  - In-season: append/merge active season into `historical-data.json` only when changed.
  - End-of-season: run `npm run normalize-historical` then `npm run audit-historical` and lock final season snapshot.
  - Calendar routing: 2027 Sprint is archived separately; seasons beginning July 2027 and later are grouped summer-to-spring using an ending-year archive key.

## Operations Workflow (Long-Term Reference)

Read the private home server runbook at `~/Documents/Codex/HOME-SERVER.md` before changing this setup. Update its inventory and change log when a change affects deployment, scheduling, routing, storage, or shared infrastructure.

### Daily automation (current production flow)

- Ubuntu user `conner` runs `/home/conner/repos/Projects/atlanta-united/scripts/update-and-push.sh` daily at 05:00 UTC.
- Netlify serves the static app at https://atlutd.connerjamison.com/. Daily Brief uses the same `/home/conner/repos/Projects` Git worktree and index. The scripts have separate locks. Avoid overlapping manual runs.
- The script:
  - pulls latest `main`
  - runs `npm run update-data`
  - commits/pushes only when tracked output files changed (`data.js`, `history-data.js`, `historical-data.json`, and `lineups/*.js`)
- `npm run update-data` performs an in-season upsert into `historical-data.json`:
  - active season row is inserted/updated when changed
  - no-write path is used when nothing changed
  - this means current-season fixtures/standings/roster snapshots are continuously persisted and do not need a single big end-of-season re-pull
  - roster stats ingest includes multi-source fallback and quality gates so null/zero-only snapshots do not overwrite meaningful cached data

### Feed recovery and ESPN links
- Both conference tables are saved together in `tableSnapshot`. Keep ESPN’s conference ranks where complete. The 2017–26 archive uses [ESPN season standings](https://site.api.espn.com/apis/v2/sports/soccer/usa.1/standings?season=2026), roster IDs and match sheets. Player `espnId` is separate from the provider’s row ID. The public files only include the fields the site uses.
- Bebas Neue and Source Sans 3 are served locally from `fonts/` with their OFL licenses. The WOFF2 subsets come from `@fontsource/bebas-neue` 5.3.1 and `@fontsource-variable/source-sans-3` 5.3.2.
- Daily updates check ESPN team schedules first. Missing results trigger a short scoreboard lookup and, if needed, a regular-season lookup from [American Soccer Analysis](https://app.americansocceranalysis.com/api/v1/__docs__/) ([CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/)). ASA standings are estimates derived from final scores. Check conference membership in `scripts/feeds.mjs` after expansion or realignment.
- Official MLS player data backs up the ESPN roster. Only ESPN supplies starting XIs. Incomplete sheets retry on later runs. Match links use ESPN event IDs from schedules or saved MLS sheets matched by date, opponent and venue. Unmatched results remain plain text.
- Requests time out after 10 seconds. A 403, 429 or three consecutive server/network errors pause that provider for the run. The cron wrapper logs failures and degraded runs to syslog under `atlanta-united`. Set `ATLANTA_ALERT_EMAIL` in the server environment for optional sendmail alerts.
- Run `npm run test-backups` for offline checks. Run `node scripts/update-data.mjs --rebuild-pages` to regenerate links from saved data without fetching feeds.

### Server automation notes
- Production updater location: `/home/conner/repos/Projects/atlanta-united/scripts/update-and-push.sh`
- Git auth on server uses SSH aliases (including `github-main`) tied to the Connerj1234 account.
- Operational expectation:
  - daily cron run should keep current-season `data.js` fresh
  - active-season history upsert should keep `historical-data.json` in sync as part of each update run
  - after stat column expansions, ensure automation includes commit detection for any newly changed tracked data files

### Cron safety checklist (always apply during local changes)
- Server cron is the production data pipeline source-of-truth; treat `/home/conner/repos/Projects/atlanta-united/scripts/update-and-push.sh` as critical infrastructure.
- Any local change that affects data generation, npm scripts, file paths, git workflow, or script behavior must be validated against server automation assumptions before/after merge.
- Required checks after relevant merges:
  1. Confirm `conner`'s cron still points to the correct script and schedule.
  2. Check the next scheduled run in `/home/conner/atlanta-update.log` and review the resulting app-scoped Git history. If a manual publishing run is needed, keep it separate from Daily Brief and avoid overlapping cron.
  3. Confirm published data reflects the run and check that the updater still commits `data.js`, `history-data.js`, `historical-data.json`, and `lineups/*.js` when they change.
- Rule for future work:
  - when modifying anything related to update flow, include a short note in PR/commit context: "cron impact reviewed" and what was validated.

### Logs and failure notifications

- Inspect `/home/conner/atlanta-update.log` for run output and failures. Live failure-email delivery was unverified on November 24, 2026.

### End-of-season behavior (as of now)
- Home page season selection is fixture-driven (active season is inferred from upcoming/current fixtures).
- Offseason handoff:
  - when a fixture from the next season is published, the home page advances automatically according to its season window
  - the 2027 Sprint Season and 2027-28 season remain separate even though both begin in calendar year 2027
  - winter-break fixtures remain attached to the same summer-to-spring season after January 1
  - the updater fills missing results in the prior season when it receives a complete schedule, then leaves completed seasons alone
  - Home loads `data.js` and Seasons loads `history-data.js`. Both are generated by `npm run update-data` from the feeds and `historical-data.json`.
  - The [2027 Sprint schedule](https://www.atlutd.com/news/atlanta-united-reveals-14-match-2027-mls-sprint-season-schedule) seeds the cache. Live kickoff times take priority.
  - [Atlanta’s 2026 finale](https://www.atlutd.com/news/match-recap-atlanta-united-falls-final-match-season-red-bull-new-york-november-2026) completed a 9-6-19 season (W-D-L). [Home attendance](https://www--worldfootball--net.c.hs-data.com/competition/co73/usa-major-league-soccer/se112297/2026/attendance/) averaged 38,305 across 17 matches.
- Recommended year-end/manual sanity pass:
  1. Run `npm run update-data`
  2. Run `npm run normalize-historical`
  3. Run `npm run audit-historical`
  4. Inspect `historical-data.json` for expected completed season row counts and final record

### Playoff handling
- The live fixture ingestion aggregates multiple sources (team schedule endpoints, team overview, and league scoreboard windows).
- Because the ingest is date-range + event based (not hardcoded to a fixed regular-season game count), postseason matches can flow in when they appear in the upstream feed.
- Current UI labels still say "MLS Regular Season"; postseason fixtures may still be included in aggregate results if present in the feed.
- If league calendar format changes (future MLS schedule shift), daily upsert should continue working as long as fixture feeds publish events; keep the year-end sanity pass above as guardrail.

### Recovery / re-sync procedures
- If active season data looks stale or malformed:
  1. Run `npm run update-data` once manually
  2. Verify `data.js` and active season entry in `historical-data.json`
  3. If historical cache drifted, run `npm run backfill-historical` then `npm run normalize-historical` and `npm run audit-historical`

## Testing
- Regression checks for:
  - season label correctness
  - next match detection
  - next 3 matches generation
  - standings fallback behavior
- Snapshot shape test for generated `data.js` including `historicalSeasons`.
