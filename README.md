# Frontline

**A free, live map of the world's armed conflicts, with a daily briefing at 5 PM Eastern time.**

Frontline pulls in news from trusted outlets, uses AI to work out *where* each story happened and what kind of event it was, and puts it on a world map next to military aircraft, ships and market moves. It runs entirely on free services (Firebase's free plan, GitHub Actions on a public repo, and a free Cloudflare Worker that starts the jobs on time), so it costs nothing to run.

> **Live app:** https://frontline-world.web.app (sign in with Google)

## What you can do

- **Live conflict map.** Events from the last few days, refreshed about every 5 minutes, a heatmap, shaded activity zones, and a tap-through panel for each event with a link to the original story. A strike that happened shows a clean explosion symbol; a story only about a strike (reactions, talks, plans, protests) shows a missile symbol and never freezes a Cuba strike or sends an alert.
- **Tap a country** to see everything reported there. Tap an aircraft or a warship to see its photo and a short Wikipedia description.
- **Military aircraft and vessels** shown live where public tracking data exists.
- **Daily briefing.** A neutral summary of the day's developments, ready at **5 PM Eastern time**, with the last 7 days to browse.
- **Home feed** of the most active conflicts and the latest headlines.
- **Markets.** Defense stocks, oil, gas, gold and key currencies, plus the words that keep showing up in the news.
- **World tension index** along the bottom of the map: 0 means world peace and 100 means an all-out world war. Each conflict active in the last 24 hours counts once, however many reports it gets: minor reports add a little, major escalation adds more. It comes with a 48-hour trend line. A rough estimate, not a scientific measure.
- **Live replay.** Press play to fly through the newest events one by one, with pause and a 0.25x to 2x speed slider.
- **Phone notifications** (Settings → Notifications): new strikes on the US and Cuba, new strikes in the rest of the world, and a ground invasion of Cuba or the USA. They are sent by the server, so they arrive when Frontline is closed. Each new strike story sends one notification, even if several outlets report it. Before any strike alert rings, reaction and statement headlines are blocked first, then a quick AI check (6 seconds at most, run in the same pass as the nuclear check) must confirm the report says a real strike happened; diplomacy, threats, plans, protests, reactions and opinion do not ring. If the AI check fails or times out, no alert is sent. Alerts only go out for fresh reports (20 minutes old at most). Tap a notification to open Frontline on the map at that report's place. Add Frontline to your Home Screen first; on iPhone notifications work only in the Home Screen app.
- **Nuclear alert.** If a report says a nuclear weapon was launched or hit somewhere, a quick AI check (usually a few seconds, 6 seconds at most) must first confirm it reports a real nuclear attack. Policy, threats, drills or leaders talking about nuclear weapons do not ring. A confirmed alert sends 3 notifications in a row to every device with notifications, then 1 every 30 seconds until someone presses **OK** in the app. Only nuclear alerts send 3 in a row; other alerts send one. The map shows a real 3D mushroom cloud that rises out of the globe at the place the report said it hit; drag the cloud to turn the view around it. The admin can run an example from Settings → Admin on that device only. While the app is open it starts 20 seconds after the button; if the app is closed, the server starts it at its next check (it checks every few seconds for about four minutes of each five-minute cycle, so it can be a minute or two late).
- **US–Cuba ground invasion risk card**, checked every 2 hours.
- **Search the globe** for a place, a conflict, an aircraft callsign or a ship name.
- **English-language reports only.** Other-language headlines are filtered out before they reach the map.
- **Light and dark themes**, automatic by default.

## How it works

```
GitHub Actions, started on time by a free Cloudflare Worker
  every 5 min: news RSS + Google News + GDELT + Bluesky, ACLED every 6h
        -> Gemini: is it a conflict event? where?
  every 15 min: AISStream ships, adsb.lol aircraft, Yahoo market quotes
  daily at 5 PM Eastern: Gemini summary + trending words
        -> Firestore database (free plan)  --------->  Your browser (React + MapLibre)
                                                       live listeners, map, feeds, daily summary
                                                       Wikipedia for plane / ship / country cards
                                                       Google sign-in (Firebase Auth)
```

There is no server to run. GitHub jobs, started on time by the free Cloudflare Worker, collect and classify the data and write it to Firestore, and the web app just reads it.

## Where the data comes from

| What | Source |
|---|---|
| Headlines | RSS from BBC, Al Jazeera, The New York Times, The Guardian, DW, France 24, NPR, UN News, Sky News, CBS News, NBC News and ABC News, plus [Google News](https://news.google.com) search results for fast coverage of breaking strikes. Only headlines and short summaries are used, and every item links back to the original. |
| Trusted accounts | Public posts from news organisations on [Bluesky](https://bsky.app) (AP, Reuters, Al Jazeera, NYT, Guardian, Washington Post, Bellingcat, NPR, France 24, CBS News, NBC News, CNN, USA Today). |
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
- **Notifications come from those AI-classified headlines**, not from official warning systems. A nuclear alarm and a strike alert also need a quick AI confirmation from the report text, so either can still be wrong or miss a real event if the report is unclear or the AI check fails. A nuclear alert is a report in the news, not a government warning; in a real emergency, follow official instructions.
- **"Real time" means roughly every 5 to 15 minutes.** News is checked about every 5 minutes; ships, aircraft and markets every 15 minutes. GitHub's own timer can run hours late, so a free Cloudflare Worker starts the jobs on time. If that Worker stops, the backup schedule on GitHub can be hours late.
- **Aircraft and ships are partial.** Aircraft come from volunteer receivers and only those flagged military appear. Warships often switch their tracking off, so many never show up.
- **Activity zones** are shaded areas where recent reports cluster. They show where news is happening, **not who controls the ground.**
- **ACLED data lags** by about a week, and market quotes are delayed and may occasionally break.
- It is built for a small audience on free quotas, not thousands of simultaneous users.
- Frontline is independent. It is not affiliated with, or endorsed by, any of the outlets, data providers or services listed above.

## Privacy

You sign in with Google through Firebase Authentication. Frontline keeps your theme choice in your own browser only. If you turn on notifications, your browser's push address and your three alert switches are stored in Firestore so the news jobs can send alerts; turn notifications off to delete them. It does not show ads or sell data. The map loads tiles from CARTO, borders from jsDelivr and descriptions from Wikipedia, and place search uses OpenStreetMap's Nominatim, so those services see your IP address like any website you visit.

## Project layout

```
src/            React app: map, home feed, daily summary, markets, settings
scripts/        the jobs (news every 5 min, tracking every 15 min, summary daily at 5 PM Eastern, power monthly)
scheduler/      free Cloudflare Worker that starts the jobs on time
test/           unit tests for parsing, zones and time logic (npm test)
.github/        GitHub Actions workflows and slow backup schedules
firestore.rules who may read and write data
```

## Contributing

Bug reports and ideas are welcome: open an issue. Before sending a change, run `npm test` and `npm run typecheck`.
