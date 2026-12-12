# Morning Brief

Python generator for the [dashboard](https://dailybrief.connerjamison.com), email and [Scriptable widget](../README.md#iphone-widget).

The current implementation is intentionally simple to operate:

- Python standard library only.
- Public data sources where possible.
- Deterministic ranking, cross-day deduplication, and static dashboard generation.
- Optional OpenAI Responses API editorial note over only the highest-ranked facts.
- Multipart SMTP email delivery with a styled HTML version and plain-text fallback.
- Cron or systemd timer for daily scheduling.

OpenAI is optional. With `BRIEF_AI_MODE=off`, the complete email and dashboard are generated locally without an API key or API charge. A ChatGPT subscription does not include API usage if the optional editor's note is enabled.

## Quick Start

```bash
cd morning-brief
cp -n .env.example .env
```

Edit `.env` with your email settings. Add an API key only if you want the optional editor's note.

Collect public data with the optional AI note disabled and check the three outputs together.

```bash
BRIEF_OUTPUT_DIR=./out python3 run_brief.py --dry-run --no-ai
python3 -m unittest discover -s tests
node ../widget/test.cjs out/latest.json
```

Compare the complete free brief with the same brief plus its live API-written editor's note (this makes one paid API call by default):

```bash
python3 run_brief.py --dry-run --compare-ai
```

Open `out/index.html` for the dashboard. Keep preview output private. The production publisher writes HTML, the compact widget feed, headers and robots file to `Daily-Brief/site/`. Full facts, comparison pages and email text stay in the ignored `morning-brief/private/` directory. Set `BRIEF_BASE_URL` so the email can link back to it.

Send a real email:

```bash
python3 run_brief.py --send
```

## Server Schedule

The installed cron schedule is 7:30 AM Eastern every day. Its cron entry checks the current time in `America/New_York`, so delivery follows daylight-saving changes even though the server itself uses UTC. The systemd examples in `deploy/systemd` provide an alternative scheduler that also pins the timer to `America/New_York`.

If the server continues to use cron, do not assume its cron implementation supports `CRON_TZ`. A `30 7 * * *` entry interpreted in UTC runs at 3:30 AM Eastern during daylight saving time. This portable cron entry checks Eastern local time every 30 minutes and sends only at 7:30 AM:

```cron
*/30 * * * * cd /home/conner/repos/Projects/Daily-Brief/morning-brief && /usr/bin/env bash -lc 'if [ "$(TZ=America/New_York date +\%H:\%M)" = "07:30" ]; then ./scripts/update-and-push.sh >> logs/cron.log 2>&1; fi'
```

The backslashes before `%` are required in a crontab. Cron treats unescaped percent signs specially before passing the command to the shell.

## Deploying Changes To The Server

The normal workflow is:

1. Make and test changes locally.
2. Commit and push to GitHub from the development device.
3. SSH into the home server.
4. Pull `main` in the server checkout.
5. Update cron only when the schedule command itself changes.

Use the SSH target in the private home server runbook.

Once connected, pull the server checkout:

```bash
cd /home/conner/repos/Projects/Daily-Brief
git pull --ff-only origin main
```

If that directory ever changes, locate the checkout:

```bash
find ~ -maxdepth 5 -type d -name Daily-Brief 2>/dev/null
```

Then `cd` into the path that command prints and pull:

```bash
cd /path/printed/by/find
git pull --ff-only origin main
```

After pulling code changes, run a dry run from the app directory:

```bash
cd morning-brief
BRIEF_OUTPUT_DIR=./out python3 run_brief.py --dry-run --no-ai
```

To inspect or change the live schedule:

```bash
crontab -l
crontab -e
```

For a cron deployment, the active entry should be:

```cron
*/30 * * * * cd /home/conner/repos/Projects/Daily-Brief/morning-brief && /usr/bin/env bash -lc 'if [ "$(TZ=America/New_York date +\%H:\%M)" = "07:30" ]; then ./scripts/update-and-push.sh >> logs/cron.log 2>&1; fi'
```

If the current job uses `30 7 * * *` and the server is set to UTC, that explains a 3:30 AM Eastern delivery during daylight saving time. Replace that job using:

```text
crontab -e
```

Remove the old Daily Brief entry, add the timezone-safe entry above, save, and then run `crontab -l` to verify that only one Daily Brief job remains.

From inside the server's `morning-brief` directory, `pwd` should print `/home/conner/repos/Projects/Daily-Brief/morning-brief`.

On Ubuntu/Debian, make sure Python can verify HTTPS certificates:

```bash
sudo apt update
sudo apt install -y ca-certificates python3
sudo update-ca-certificates
```

If you test this on macOS with a python.org Python and see certificate verification errors, run the bundled `Install Certificates.command` for that Python install.

## Current Sources

| Section | Source |
| --- | --- |
| Weather | weather.gov / National Weather Service |
| Sports | ESPN public scoreboard feeds for Atlanta teams and configured major events |
| Local Atlanta/Georgia news | RSS feeds configured in `config.json` |
| Traffic/commute | RSS feeds configured in `config.json`, plus weather.gov alerts in the weather facts |
| Market watchlist | Yahoo Finance chart endpoint for configured symbols |
| Market news | RSS feeds configured in `config.json` |
| Tech/AI news | RSS feeds configured in `config.json` |
| General news | RSS feeds configured in `config.json` |
| Holidays | Nager.Date public holiday API |

The script fetches, ranks, and renders structured facts locally. If enabled, the model does not browse the web; it receives a compact fact selection and writes only the optional editor's note.

Sports coverage is configured in `config.json`. Followed teams are always checked across the lookahead window. Major events use deterministic active windows so seasonal tournaments such as Champions League, March Madness, The Masters, World Cup, Grand Slams, Formula 1, Super Bowl, NBA Playoffs, MLS Playoffs, and the College Football Playoff are only queried around relevant months.

Holiday coverage uses the configured `BRIEF_LOOKAHEAD_DAYS` window, which defaults to 7 days.

## Environment Variables

Required for OpenAI rendering:

```bash
OPENAI_API_KEY=...
OPENAI_MODEL=gpt-5.4-nano
BRIEF_AI_MODE=off
BRIEF_AI_WEEKDAY=6
BRIEF_COMPARE_MODELS=gpt-5.4-nano
```

Required for email sending:

```bash
SMTP_HOST=smtp.gmail.com
SMTP_PORT=587
SMTP_USERNAME=you@gmail.com
SMTP_PASSWORD=app-password-or-smtp-password
EMAIL_FROM=you@gmail.com
EMAIL_TO=you@gmail.com
```

Optional:

```bash
BRIEF_TIMEZONE=America/New_York
BRIEF_LOOKAHEAD_DAYS=7
BRIEF_OUTPUT_DIR=./out
BRIEF_BASE_URL=https://brief.example.com
```

`BRIEF_AI_MODE` accepts `off`, `daily`, or `weekly`. Weekly mode defaults to Sunday (`6`, using Python's Monday-as-zero weekday numbering). The model never controls factual layout, links, or numeric values; it writes only the optional short editor's note.

`--compare-ai` is intended to answer whether the API adds enough value to keep. To test more than one paid model, set `BRIEF_COMPARE_MODELS` to a comma-separated list such as `gpt-5.4-nano,gpt-5.4-mini`.

For Gmail SMTP, use a Google app password, not your normal account password.

## Possible Later Iterations

Good next additions:

- Google Calendar or iCloud `.ics` events.
- Gmail digest for important unread/action-needed mail.
- Earnings dates for the existing watchlist.
- More major-event sports windows, such as the Olympics and major boxing cards.
- Delivery to Discord or Pushover in addition to email.
