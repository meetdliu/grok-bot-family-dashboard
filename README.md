# Family travel dashboard

An always-on kitchen page for an old Android tablet. A Grok Bot routine keeps one JSON file current. GitHub Pages serves it. The tablet opens a web page and nothing else.

The Hale family in this repo is fictional. It is a template you can fork, point at your own home weather grid, and hand to a bot. The layout is measured for a Lenovo Tab M8 in landscape (8-inch, 1280×800, 2 GB of RAM).

[![Validate data.json](https://github.com/meetdliu/grok-bot-family-dashboard/actions/workflows/validate.yml/badge.svg)](https://github.com/meetdliu/grok-bot-family-dashboard/actions/workflows/validate.yml)

The demo is published at <https://meetdliu.github.io/grok-bot-family-dashboard/> after one repo setting is changed. GitHub does not let the workflow switch this itself:

**Settings → Pages → Build and deployment → Source → GitHub Actions.**

Then run the **Deploy GitHub Pages** workflow, or push to `main`. Until that source is selected, the URL will not serve this page.

![Hale family dashboard on a 1280 by 800 screen. Morgan is in Los Angeles, Denver is light snow, dinner is a baked potato bar, and the week’s events are listed.](docs/kiosk-1280x800.png)

The screenshot is the page rendered headlessly at 1280×800 with the committed `data.json`. Trip buttons at the lower right are a local preview. They do not change the file.

## What the tablet shows

- Which city the traveling parent is in, and when they are home next
- A short note from that parent
- Weather at home
- Tonight’s dinner
- The next few family events

The page reads `data.json` from the same folder, refreshes that file every 10 minutes, and also reloads the whole document every 10 minutes. The reload is deliberate: a 2 GB tablet that stays open for months should not have to keep a growing page in memory.

## Why it is built this way

A family dashboard is a small agent loop with a hard audience. A child reads it from across the room. The device should stay on, stay cool, and survive a bad bot write.

- The bot writes one JSON file. The page does not call a calendar, a mailbox, or the weather service. Accounts stay off the tablet, and a slow API cannot blank the screen.
- `scripts/validate-data.js` checks `data.json` on every push. The Pages workflow runs the same check before it deploys. A typo, an extra field, an email address, or a low temperature higher than the high fails the check instead of shipping.
- Home is a latitude, longitude, and National Weather Service grid in `data.json`. The sample point is downtown Denver (`BOU` grid `63,62`). Nothing in the page hardcodes a city.
- There is no framework, no web-font download, and no animation. The script is written so an older Android WebView can run it. The type is sized for 1280×800 with Android display size and font size left at Default.

## How an update reaches the tablet

```mermaid
flowchart LR
  sources["Calendars, bookings, and the meal plan"]
  nws["National Weather Service"]
  bot["Grok Bot routine"]
  data["data.json"]
  check["Validator"]
  git["Commit on main"]
  pages["GitHub Pages"]
  tablet["Tab M8 in Fully Kiosk"]

  sources --> bot
  nws --> bot
  bot --> data
  data --> check
  check --> git
  git --> pages
  pages -->|"refresh every 10 minutes"| tablet
```

## Run it on a computer

From this folder:

```bash
python3 -m http.server 8080
```

Open <http://127.0.0.1:8080/> and size the window to 1280×800. Opening `index.html` as a file will not load `data.json`. The buttons labeled Home, Los Angeles, and New York only change what this browser is showing.

Check the file the bot will write:

```bash
node scripts/validate-data.js
```

That needs Node.js 20 or newer. It prints `valid: ...` and exits 0, or lists each problem and exits 1.

## Fork and configure

1. Fork the repo and clone it.
2. In `data.json`, set `family.displayName`, `family.timezone`, and `family.timezoneLabel`.
3. Set `home.city`, `home.region`, `home.latitude`, and `home.longitude` to a **city-center** point, not a house. The coordinates are published with the page.
4. Look up the weather grid. The National Weather Service asks for a User-Agent and returns the office and grid you store in `home`:

   ```bash
   curl -sS -A "grok-bot-family-dashboard/1.0 (your-contact)" \
     -H "Accept: application/geo+json" \
     "https://api.weather.gov/points/LAT,LON"
   ```

   Copy `gridId`, `gridX`, and `gridY` into `nwsOffice`, `nwsGridX`, and `nwsGridY`. Copy `timeZone` into `family.timezone` when it is the zone you want on the clock. The sample values are downtown Denver: `39.7392`, `-104.9903`, office `BOU`, grid `63`, `62`, zone `America/Denver`.
5. Replace the traveler, the note, dinner, and events. First names, city names, and generic places.
6. On a real tablet, set `demo.showSwitcher` to `false` so the trip buttons and the “Fictional demo” line disappear. You can leave `demo.scenarios` in place or use an empty array and an empty `activeId`.
7. Run `node scripts/validate-data.js`, commit, and push to `main`.
8. In the fork: **Settings → Pages → Build and deployment → Source → GitHub Actions**.
9. Point the tablet at `https://YOUR_USER.github.io/grok-bot-family-dashboard/`.

`api.weather.gov` covers the United States and does not need a key. `scripts/fetch-nws-weather.js` reads the home point from `data.json`, follows the forecast URL the points API returns, and rewrites only the weather block, `updatedAt`, and the grid fields. It refuses to replace `data.json` if the result fails validation.

```bash
node scripts/fetch-nws-weather.js --dry-run
node scripts/fetch-nws-weather.js
```

## data.json

The contract is [`schema/dashboard.schema.json`](schema/dashboard.schema.json). Unknown keys are rejected. Strings are one line, with no email addresses and no web links. Weekday abbreviations must match the date. `todayLowF` cannot be higher than `todayHighF`. While `demo.showSwitcher` is true, the scenario named by `demo.activeId` must copy the traveler’s city, status, label, countdown, return date, and note, so the highlighted button matches the saved status.

| Field | Role |
| --- | --- |
| `updatedAt` | When the bot last wrote the file, ISO-8601 with a numeric offset. |
| `family` | Header name, IANA timezone, and the short label printed on the clock (`MT`, `PT`, `CT`, `ET`). |
| `home` | City shown on the weather card, plus the coordinates and NWS grid the bot uses. Coordinates are not shown. |
| `traveler` | Hero: first name, city, whether they are home tonight, the big line, the countdown, and the note. |
| `weather` | Condition, temperature, feels-like, humidity, wind, precip chance, a short tonight line, and up to eight forecast days. The page shows four. `source` is `sample` or `nws`. |
| `dinner` | Meal name (`null` if unknown), one line of detail, and `planned`, `ready`, or `unknown`. |
| `events` | Soonest first. The page keeps events dated today or later, in the family timezone, and shows five. `kind` is `family`, `school`, `trip`, or `other`. `place` is a generic spot. |
| `demo` | Trip switcher for this public demo. Turn it off on a real tablet. |

Times on events should read the way the kitchen clock reads, including the timezone label: `6:40–7:30 PM MT`.

## Tablet setup

Target hardware: Lenovo Tab M8, model TB-8505F, 8-inch, 1280×800, 2 GB of RAM, typically Android 9. Do the software updates before you lock the device down. Kiosk mode can hide Settings.

1. Update Android, then update **Android System WebView** and Chrome from the Play Store.
2. Factory-reset the tablet so it does not carry an old account, old photos, or old apps. Join Wi-Fi.
3. Set **Display size** and **Font size** to Default, turn off auto-rotate, and set the orientation to landscape. A zoomed display is no longer 1280×800 CSS pixels, and this layout will clip.
4. Install [Fully Kiosk Browser](https://www.fully-kiosk.com/). You can sideload the APK with `adb install` and skip putting a personal Google account on the tablet. Fully’s trial includes every feature; the Plus license is a one-time purchase per device (about $11) after the trial. Motion detection and kiosk lockdown are Plus features. Keep Screen On and Launch on Boot are in Device Management and are not marked Plus.
5. In Fully Kiosk:
   - **Web Content Settings → Start URL:** your Pages URL, with a trailing slash.
   - **Device Management → Keep Screen On.**
   - **Device Management → Launch on Boot.**
   - **Kiosk Mode (Plus) → Enable Kiosk Mode** once you are sure you can still get out with the configured gesture and PIN.
   - Brightness around the middle. A panel at full brightness, in a case, runs hot.
6. Motion wake is **Motion Detection (Plus)**. Turn on **Turn Screen On on Motion**, and set **Device Management → Screen Off Timer (Plus)** to how long the screen should stay lit after the room goes quiet.
   - Prefer **acoustic** motion detection (the microphone) on this tablet. Visual detection keeps the front camera running, which warms a 2 GB device and uses the battery even when the screen is off. It also needs light, so a dark kitchen will not wake.
   - Detector docs suggest a sensitivity around 90–95 if you do use the camera. Confirm the preview, then turn the preview off.
7. The page already reloads itself. You do not need a second aggressive reload timer. If an old `data.json` sticks, clear Fully’s web cache once. The page requests `data.json?t=...` so a normal reload should see the new file within 10 minutes of a push. Pages itself usually updates within a minute of the deploy.

### Disable extra apps over adb, carefully

A factory reset leaves little to remove. Disable only apps you can see and do not need. `pm disable-user` is reversible. Leave system packages installed.

```bash
adb devices
adb shell pm list packages -3
adb shell pm disable-user --user 0 PACKAGE
adb shell pm enable PACKAGE
```

Leave these alone: Android System WebView (`com.google.android.webview` or `com.android.webview`), System UI, Settings, the package installer, and whatever provides Wi-Fi. If the tablet starts rebooting or drops Wi-Fi, re-enable the last package you changed. Keep the normal launcher until Fully Kiosk has successfully started on a reboot.

### Battery

The TB-8505F has no charge-limit switch. If a later model shows a battery-protection or optimized-charging setting, turn that on. Otherwise use a smart plug as the limit.

An always-lit screen and a battery held at 100% fight each other. Heat plus a full charge is what ages the cell, and camera motion detection adds heat. A practical compromise:

- Keep the tablet out of a sunny window, and out of a case that traps heat.
- Let the screen sleep at night (Screen Off Timer). Do not let it run the backlight until it deep-discharges.
- Put the charger on a smart plug that is on during the hours you actually read the dashboard, and off overnight, so the pack is not floated at 100% for days.
- If you want it lit all day, it has to be plugged in while the screen is on. A Tab M8 battery will not cover a full day of backlight. Glance at the level once a week and shorten the plug’s on-window if it never leaves 100%, or lengthen it if the tablet is reaching the low 20s.
- A basic 5V charger is enough. A fast charger only adds heat.

## Grok Bot routine

Create a routine that runs each morning in the family’s timezone, and another that runs when a flight, hotel, or calendar change comes in for the traveling parent. Point both at this repo and use the prompt below. The bot’s only write is `data.json`.

```text
You maintain the family travel dashboard in this repo. Each morning, and again when travel changes, update data.json and push it to main.

Rules:
- Edit only data.json. Do not change index.html, the schema, or the scripts unless asked.
- Read home from data.json on every run. That latitude, longitude, and NWS grid are the weather point. Do not hardcode a city, and do not replace the point with a house, a rooftop, or a street address. A city center or the weather grid for the neighborhood is the right pin, because this file is public.
- Refresh weather with: node scripts/fetch-nws-weather.js
  If that command fails, leave the previous weather in place and say so. Do not invent temperatures.
- Set traveler from the calendar and the travel bookings for the parent named in traveler.name.
  - atHome is true only when they will sleep at home tonight.
  - city is a city name only. No airport codes, flight numbers, confirmation codes, or street addresses.
  - label is one short line a child can read from across the kitchen.
  - countdown says when they are home next, in plain words ("Home tonight", "Home Wednesday evening").
  - note is one or two warm sentences. First names only. No school names, no links, no email addresses.
- Replace events with the next family dates, soonest first. kind is family, school, trip, or other. place is a generic spot ("School auditorium", "Public library", "Airport"), not a street address. Write times the way the kitchen clock reads, including family.timezoneLabel. Set weekday to the English abbreviation that matches date (Sun–Sat).
- Set dinner from the meal plan. If you cannot find one, set name to null, status to "unknown", and explain that in note.
- Set updatedAt to the current time in family.timezone, as ISO-8601 with a numeric offset.
- If demo.showSwitcher is true, copy the traveler fields onto the scenario whose id is demo.activeId. If this tablet is real, set demo.showSwitcher to false instead.
- Run node scripts/validate-data.js. If it fails, fix data.json and run it again. Do not push an invalid file.
- Commit only data.json, with the message "Update family dashboard for YYYY-MM-DD", and push to main.
  GitHub Pages publishes it when the repo’s Pages source is GitHub Actions.
  The tablet picks the file up on its next 10-minute refresh.
```

## Privacy

Anyone with the Pages URL can read the page and `data.json`. Treat both as public.

Use first names. Skip street addresses, school names, confirmation codes, email addresses, and links. The validator rejects `@` and web addresses so a slip fails CI. Coordinates are still public: a rooftop latitude is an address, so keep `home` on a city center or a weather grid. The Hale family, Denver, Los Angeles, and New York in this repo are sample data for the template.

A private GitHub repo does not automatically make Pages private. Private Pages depends on the account’s plan. This template assumes the page is public and the words on it are safe to be public.

## Files

| Path | Purpose |
| --- | --- |
| `index.html` | The kiosk page. |
| `data.json` | The file the bot updates. |
| `schema/dashboard.schema.json` | JSON Schema for that file. |
| `scripts/validate-data.js` | Dependency-free check used locally and in CI. |
| `scripts/fetch-nws-weather.js` | Fills the weather block from the National Weather Service. |
| `.github/workflows/validate.yml` | Runs the check on push and on pull requests. |
| `.github/workflows/pages.yml` | Validates, then deploys `index.html` and `data.json` to GitHub Pages. |
| `docs/kiosk-1280x800.png` | Screenshot of the demo at the tablet’s resolution. |
| `LICENSE` | MIT. |

## License

MIT. See [LICENSE](LICENSE).
