# Frontline

**A free, live map of the world's armed conflicts, with a daily briefing at 5 PM your time.**

Frontline pulls in news from trusted outlets, uses AI to work out *where* each story happened and what kind of event it was, and puts it on a world map next to military aircraft, ships and market moves. It runs entirely on free services (Firebase's free plan, GitHub Actions on a public repo, and a free Cloudflare Worker that starts the jobs on time), so it costs nothing to run.

> **Live app:** https://frontline-world.web.app (sign in with Google)

## What you can do

- **Live conflict map.** Events from the last few days, refreshed about every 5 minutes, a heatmap, shaded activity zones, and a tap-through panel for each event with a link to the original story.
- **Tap a country** to see everything reported there. Tap an aircraft or a warship to see its photo and a short Wikipedia description.
- **Military aircraft and vessels** shown live where public tracking data exists.
- **Daily briefing.** A neutral summary of the day's developments, ready at **5 PM in your own time zone**, with the last 7 days to browse.
- **Home feed** of the most active conflicts and the latest headlines.
- **Markets.** Defense stocks, oil, gas, gold and key currencies, plus the words that keep showing up in the news.
- **World tension index** along the bottom of the map: a 0-100 reading of how much conflict was reported in the last 24 hours, with a 48-hour trend line. It is a rough, relative measure, not a scientific one.
- **Live replay.** Press play to fly through the newest events one by one.
- **Search the globe** for a place, a conflict, an aircraft callsign or a ship name.
- **English-language reports only.** Other-language headlines are filtered out before they reach the map.
- **Light and dark themes**, automatic by default.

## How it works

```
GitHub Actions, started on time by a free Cloudflare Worker
  every 5 min: news RSS + GDELT + Bluesky, ACLED every 6h
        -> Gemini: is it a conflict event? where?
  every 15 min: AISStream ships, adsb.lol aircraft, Yahoo market quotes
  hourly: Gemini summary + trending words
        -> Firestore database (free plan)  --------->  Your browser (React + MapLibre)
                                                       live listeners, map, feeds, daily summary
                                                       Wikipedia for plane / ship / country cards
                                                       Google sign-in (Firebase Auth)
```

There is no server to run. GitHub jobs, started on time by the free Cloudflare Worker, collect and classify the data and write it to Firestore, and the web app just reads it.

## Where the data comes from

| What | Source |
|---|---|
| Headlines | RSS from BBC, Al Jazeera, The New York Times, The Guardian, DW, France 24, NPR, UN News and Sky News. Only headlines and short summaries are used, and every item links back to the original. |
| Trusted accounts | Public posts from news organisations on [Bluesky](https://bsky.app) (AP, Reuters, Al Jazeera, NYT, Guardian, Washington Post, Bellingcat, NPR, France 24). |
| Global news index | [GDELT](https://www.gdeltproject.org) |
| Conflict event data (optional) | [ACLED](https://acleddata.com). Check their terms of use before running a public copy. |
| Classification, locations, summaries | Google Gemini (free tier) |
| Military aircraft | [adsb.lol](https://adsb.lol) community ADS-B data |
| Ships | [AISStream](https://aisstream.io) |
| Market quotes | Yahoo Finance (unofficial, delayed) |
| Descriptions and photos | Wikipedia (text is CC BY-SA 4.0; each image has its own licence) |
| Base map | CARTO, with map data (c) OpenStreetMap contributors |
| Country borders | Natural Earth (public domain) |

## Please read: limits and accuracy

Frontline is an informational tool, not a source of record, and **not for safety-critical decisions**.

- **Locations and event types are worked out by AI** from headlines and can be wrong. Always open the source link for anything that matters.
- **"Real time" means roughly every 5 to 15 minutes.** News is checked about every 5 minutes; ships, aircraft and markets every 15 minutes. GitHub's own timer can run hours late, so a free Cloudflare Worker starts the jobs on time. If that Worker stops, the backup schedule on GitHub can be hours late.
- **Aircraft and ships are partial.** Aircraft come from volunteer receivers and only those flagged military appear. Warships often switch their tracking off, so many never show up.
- **Activity zones** are shaded areas where recent reports cluster. They show where news is happening, **not who controls the ground.**
- **ACLED data lags** by about a week, and market quotes are delayed and may occasionally break.
- It is built for a small audience on free quotas, not thousands of simultaneous users.
- Frontline is independent. It is not affiliated with, or endorsed by, any of the outlets, data providers or services listed above.

## Privacy

You sign in with Google through Firebase Authentication. Frontline keeps your theme choice in your own browser only. It does not show ads or sell data. The map loads tiles from CARTO, borders from jsDelivr and descriptions from Wikipedia, and place search uses OpenStreetMap's Nominatim, so those services see your IP address like any website you visit.

## Run your own copy

You need a free Google account, a free GitHub account, and about 20 minutes. Node 22 or newer is required for local work.

**1. Firebase** (console.firebase.google.com, stay on the free Spark plan)
1. Create a project. Build, Authentication: enable the **Google** provider.
2. Build, Firestore Database: create it (production mode).
3. Project settings, Your apps: add a **Web app** and copy its config into `.env.local` (see `.env.example`).
4. Project settings, Service accounts: **Generate new private key**. Keep that file secret and never commit it.
5. Put **your Google email** in `VITE_ADMIN_EMAIL` (in `.env.local`) and in `firestore.rules`. That account gets the Admin panel in Settings.

**2. Free API keys.** Add each as a GitHub secret under Settings, Secrets and variables, Actions.

| Secret | Where to get it | Notes |
|---|---|---|
| `FIREBASE_SERVICE_ACCOUNT` | step 4 above | paste the whole JSON |
| `GEMINI_API_KEY` | aistudio.google.com/apikey | free tier |
| `AISSTREAM_KEY` | aisstream.io | optional; without it there are no ships |
| `ACLED_EMAIL`, `ACLED_PASSWORD` | acleddata.com | optional; the account may need API access approved first |

Google retires Gemini model names from time to time. If the jobs report a "model not found" error, add a repository **variable** (not a secret) named `GEMINI_MODEL` set to a current Flash-Lite model from Google AI Studio.

**3. Push to GitHub and seed the data.** Use a public repo (Actions minutes are unlimited). Commit `package-lock.json`, because the jobs use `npm ci`. Then open the Actions tab and run **ingest**, **tracking** and **summarize** once by hand.

**4. Start the 5-minute timer (free).** GitHub's own schedule can run hours late, so a small Cloudflare Worker starts the jobs on time. The Workers free plan needs no card and allows 100,000 requests a day; this uses about 400.

1. Make a fine-grained GitHub token: GitHub Settings, Developer settings, Personal access tokens, Fine-grained tokens. Give it access to only this repository and the **Actions: Read and write** permission.
2. Deploy the Worker from `scheduler/` (edit `GITHUB_REPO` there first if this is your own fork):
   ```bash
   cd scheduler
   npx wrangler login
   npx wrangler deploy
   npx wrangler secret put GITHUB_TOKEN   # paste the token when asked
   ```
   Or use the Cloudflare dashboard: Workers and Pages, Create, Create Worker, paste `scheduler/src/index.js`, deploy, add a secret named `GITHUB_TOKEN`, add the variable `GITHUB_REPO`, and add a Cron Trigger `*/5 * * * *`.
3. The Worker starts **ingest** every 5 minutes, **tracking** every 15 minutes and **summarize** at the top of every hour. If the token expires, renew it; GitHub's slow backup schedules still run until then.

**5. Build and deploy**

```bash
npm install
npm test
npm run dev        # local app at http://localhost:5173
npm run build
npx firebase-tools login
npx firebase-tools use <your-project-id>
npx firebase-tools deploy --only hosting,firestore:rules
```

If you use a custom domain, add it under Authentication, Settings, Authorized domains. To make the app readable without signing in, change `allow read: if request.auth != null;` to `if true;` in `firestore.rules`.

### Keeping it healthy

- A public repo gets free standard GitHub Actions minutes, so 5-minute news runs do not use paid minutes.
- Firestore's free plan allows 50,000 reads, 20,000 writes and 20,000 deletes a day, plus 10 GiB of outbound traffic a month. The defaults stay inside this: news runs every 5 minutes with at most one Gemini batch, tracking writes three small documents every 15 minutes, and each hourly summary reads up to 250 events. Do not run tracking more often than every 15 minutes or raise the event limits without checking usage in the Firebase console.
- Gemini's free tier allows about 500 requests a day for Flash-Lite. One news batch per 5-minute run, the hourly summary and occasional aircraft type names stay under that.
- Events older than 14 days are deleted automatically, and the app reads only the last 3 days, which keeps it inside Firestore's free quota.
- GitHub pauses scheduled workflows after 60 days without repository activity. The Worker starts runs with `workflow_dispatch`, so it does not depend on those schedules, but they are kept as a backup.
- If Gemini is briefly overloaded, the jobs retry and then try again on the next run.

## Project layout

```
src/            React app: map, home feed, daily summary, markets, settings
scripts/        the jobs (news every 5 min, tracking every 15 min, summary hourly, power monthly)
scheduler/      free Cloudflare Worker that starts the jobs on time
test/           unit tests for parsing, zones and time logic (npm test)
.github/        GitHub Actions workflows and slow backup schedules
firestore.rules who may read and write data
```

## Contributing

Bug reports and ideas are welcome: open an issue. Before sending a change, run `npm test` and `npm run typecheck`.
