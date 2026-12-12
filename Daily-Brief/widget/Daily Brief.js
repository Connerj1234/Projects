// Variables used by Scriptable.
// icon-color: deep-green; icon-glyph: newspaper;
// Large Home Screen widget. Set the widget parameter to "light" for paper mode.
const light = (args.widgetParameter || "").trim().toLowerCase() === "light"
const large = config.runsInApp || config.widgetFamily === "large"
const [ink, muted, green, red, dim] = light
  ? ["#17201d", "#58635e", "#1c5b47", "#a13f37", "#c4c4ba"]
  : ["#f5f5f6", "#b3b3bb", "#94debf", "#ff948c", "#525258"]
const home = "https://dailybrief.connerjamison.com/"
let edition = home
const widget = new ListWidget()
widget.url = home
const background = new LinearGradient()
background.colors = (light ? ["#fffdf8", "#f3f0e8"] : ["#242426", "#101012"]).map(c => new Color(c))
background.locations = [0, 1]
widget.backgroundGradient = background
if (large) widget.setPadding(18, 19, 17, 19)
else widget.setPadding(10, 15, 10, 15)
const now = new Date()
const fm = FileManager.local()
const cache = fm.joinPath(fm.documentsDirectory(), "dailybrief-latest.json")

function eastern(date, options) {
  return date.toLocaleString("en-US", { timeZone: "America/New_York", ...options })
}
const day = date => eastern(date, { month: "short", day: "numeric", year: "numeric" })
const time = date => eastern(date, { hour: "numeric", minute: "2-digit" })

const navigation = fm.joinPath(fm.documentsDirectory(), "dailybrief-position.json")
const action = args.widgetAction?.id
async function load() {
  // A tap should work immediately, even offline.
  if (action && fm.fileExists(cache)) {
    try { return {data: JSON.parse(fm.readString(cache)), cached: true} }
    catch (_) { /* Fetch a fresh copy if the cache is damaged. */ }
  }
  try {
    const request = new Request(home + "latest.json")
    request.timeoutInterval = 10
    const data = await request.loadJSON()
    if (!data?.date || !Number.isFinite(parseStamp(data.generated_at).getTime())) throw Error("Invalid brief")
    try { fm.writeString(cache, JSON.stringify(data)) } catch (e) { console.log(String(e)) }
    return { data, cached: false }
  } catch (e) {
    console.log(String(e))
    try { return { data: JSON.parse(fm.readString(cache)), cached: true } }
    catch (_) { return { data: null, cached: false } }
  }
}

function row() {
  const stack = widget.addStack()
  stack.centerAlignContent()
  return stack
}
function label(parent, value, font, color = ink, lines = 1) {
  const item = parent.addText(value)
  item.font = font
  item.textColor = new Color(color)
  item.lineLimit = lines
  item.minimumScaleFactor = 0.85
}

function parseStamp(value) {
  return new Date(String(value).replace(/(\.\d{3})\d+/, "$1"))
}

function stories(items) {
  const seen = new Set()
  const result = []
  for (const item of items || []) {
    if (!item.title || item.error || /add us on google|add as a preferred source/i.test(item.title)) continue
    const google = item.source?.includes("Google News")
    const split = google ? item.title.lastIndexOf(" - ") : -1
    const title = split < 0 ? item.title : item.title.slice(0, split)
    if (seen.has(title)) continue
    seen.add(title)
    const source = split < 0 ? item.source : item.title.slice(split + 3)
    result.push({ title, target:item.target, caption: source?.replace(/^NPR Topics:.*/, "NPR") || "News" })
  }
  return result
}

function sports(data, generated) {
  const games = [...(data.sports?.followed_teams || []), ...(data.sports?.major_events || [])]
    .filter(g => g.event && Number.isFinite(Date.parse(g.starts_at)))
  const rank = g => day(new Date(g.starts_at)) === day(generated) ? 0 : g.completed ? 1 : 2
  games.sort((a,b) => rank(a) - rank(b) ||
    (Date.parse(a.starts_at) - Date.parse(b.starts_at)) * (a.completed ? -1 : 1))
  return games.map(g => {
    const start = new Date(g.starts_at)
    const date = eastern(start, {weekday:"short", month:"short", day:"numeric"})
    const scores = g.teams?.filter(t => t.abbreviation && t.score != null) || []
    if (g.completed && scores.length === 2) {
      return {caption: date + " · Final", title: scores.map(t => t.abbreviation + " " + t.score).join("  –  ")}
    }
    const status = g.status_state === "pre" && g.status === "Scheduled" ? time(start) + " ET" : g.status
    return {caption: [date, status, g.broadcasts?.[0]].filter(Boolean).join(" · "), title: g.event}
  })
}

function renderItems(items, lap) {
  const count = Math.min(items.length, large ? 3 : 1)
  for (let i = 0; i < count; i++) {
    const item = items[(lap * count + i) % items.length]
    widget.addSpacer()
    const card = widget.addStack()
    card.layoutVertically()
    card.url = item.target ? edition + "#" + item.target : widget.url
    label(card, item.caption, Font.semiboldSystemFont(12), muted)
    card.addSpacer(3)
    label(card, item.title, Font.mediumSystemFont(large ? 16 : 14), ink, 2)
  }
}

function renderMarkets(quotes, news, lap) {
  if (!quotes.length) return renderItems(news, lap)
  const count = large ? 8 : 2
  const compact = large && quotes.length > 6
  for (const q of quotes.slice(0, count)) {
    widget.addSpacer()
    const line = row()
    label(line, q.symbol, Font.semiboldSystemFont(compact ? 13 : 15))
    line.addSpacer()
    if (Number.isFinite(q.price)) label(line, q.price.toFixed(2) + "     ", Font.systemFont(compact ? 13 : 14), muted)
    const pct = q.change_percent
    if (!Number.isFinite(pct)) {
      label(line, "Unavailable", Font.systemFont(13), muted)
      continue
    }
    label(line, (pct > 0 ? "+" : "") + pct.toFixed(2) + "%", Font.boldSystemFont(compact ? 13 : 15), pct < 0 ? red : green)
  }
  if (large && quotes.length <= 4 && news.length) renderItems([news[lap % news.length]], 0)
}

const interval = 45 * 60000
function render(data, cached) {
  const generated = parseStamp(data.generated_at)
  const stale = day(generated) !== day(now)
  const elapsed = Math.max(0, now - generated)
  const slot = Math.floor(elapsed / interval)
  const quotes = (data.market_watchlist || []).filter(q => q.symbol && !q.error)
  const highlights = stories(data.highlights)
  const sections = [
    {name:"Highlights", items:highlights},
    {name:"Atlanta", items:stories(data.local_news)},
    {name:"Sports", items:sports(data, generated)},
    {name:"Markets", items:stories(data.market_news), quotes},
    {name:"Headlines", items:stories(data.general_news)},
    {name:"Tech & AI", items:stories(data.tech_ai)}
  ].filter(s => s.items.length || s.quotes?.length)
  if (!sections.length) throw Error("Empty brief")
  // Keep the selected category until the next scheduled rotation.
  let index = slot % sections.length
  try {
    if (fm.fileExists(navigation)) {
      const last = JSON.parse(fm.readString(navigation))
      if (last.stamp === data.generated_at && last.count === sections.length) {
        const step = action === "next" ? 1 : action === "previous" ? -1 : slot - last.slot
        index = (last.index + step + sections.length) % sections.length
      }
    }
    fm.writeString(navigation, JSON.stringify({stamp:data.generated_at, slot, index, count:sections.length}))
  } catch (e) { console.log(String(e)) }
  const lap = Math.floor(slot / sections.length)
  const section = sections[index]
  edition = home + data.date + ".html"
  widget.url = edition + "#" + (section.quotes ? "markets" : section.name === "Sports" ? "sports" : section.items[0].target || "lead")
  const header = row()
  header.url = edition
  label(header, "Daily Brief", new Font("Georgia", large ? 26 : 20))
  header.addSpacer()
  const stamp = eastern(generated, {month:"short", day:"numeric"})
  label(header, (cached && !action ? "Saved · " : stale ? "Last brief · " : "") + stamp, Font.mediumSystemFont(12), stale || cached ? red : muted)
  widget.addSpacer(large ? 12 : 4)
  label(widget, section.name.toUpperCase(), Font.boldSystemFont(13), green)
  if (section.quotes) {
    renderMarkets(section.quotes, section.items, lap)
  }
  else if (section.items === highlights) {
    const rest = highlights.slice(1)
    const start = rest.length ? (lap * 2) % rest.length : 0
    renderItems([highlights[0], ...rest.slice(start), ...rest.slice(0, start)], 0)
  } else renderItems(section.items, section.name === "Sports" ? 0 : lap)
  widget.addSpacer()
  const footer = row()
  const buttons = large && sections.length > 1 && typeof footer.addButton === "function"
  if (buttons) {
    footer.addButton("←", {id:"previous"})
    footer.addSpacer(8)
  }
  sections.forEach((_,i) => label(footer, "●  ", Font.systemFont(9), i === index ? green : dim))
  if (buttons) {
    footer.addSpacer(4)
    footer.addButton("→", {id:"next"})
  }
  footer.addSpacer()
  const stampTime = section.quotes && data.markets_updated_at ? parseStamp(data.markets_updated_at) : generated
  label(footer, "Brief as of " + time(stampTime) + " ET", Font.mediumSystemFont(11), muted)
  // Anchor rotation to publication so an iOS delay doesn't accumulate each cycle.
  const next = interval - elapsed % interval
  return cached || stale ? Math.min(next, 15 * 60000) : next
}

let delay = 15 * 60000
try {
  const {data, cached} = await load()
  if (!data) throw Error("No saved brief")
  delay = render(data, cached)
} catch (e) {
  console.log(String(e))
  label(widget, "Daily Brief", new Font("Georgia", 23), green)
  widget.addSpacer(8)
  label(widget, "Couldn’t load the brief. Tap to open the dashboard.", Font.systemFont(14), muted, 2)
}
widget.refreshAfterDate = new Date(now.getTime() + delay)
Script.setWidget(widget)
if (config.runsInApp) await widget.presentLarge()
Script.complete()
