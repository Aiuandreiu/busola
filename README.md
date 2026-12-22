# Busola

A map app: places, directions by car, bike, foot and public transport, GPS navigation, Bucharest transit with moving
vehicles, and petrol prices, on a custom OpenStreetMap base map. Static files only. No build step, no API keys.

## Put it on GitHub Pages
1. Create an empty GitHub repository and push the contents of this folder to its `main` branch.
2. In the repository, open Settings > Pages and set Source to "GitHub Actions".
3. Run the "Deploy to GitHub Pages" workflow from the Actions tab (later pushes deploy on their own).

Every Monday the workflow also refreshes the petrol stations and the transit timetable.

## Run locally
`python tools/serve.py 8140`, then open http://localhost:8140. This server also relays the live vehicle feed.

## Live buses and trams
Positions come from the feed behind TPBI's own map, `https://maps.mo-bi.ro/api/busData`. It allows other websites to read
it, so nothing needs setting up. It is undocumented and may change. It is read at most every 20 seconds, and only while a
line, stop, vehicle or transit route is open. Before promoting the site widely, ask TPBI whether they are happy with this.

If it stops working, the app falls back to the official GTFS-Realtime feed (which covers far fewer vehicles), and then to
the timetable. On the hosted site that official backup needs a relay:
1. In a free Cloudflare account, create a Worker and paste in `tools/live-relay/worker.js`.
2. Put the Worker's address in `js/config.js` as `LIVE_URL`.

The metro publishes no live data, so it is always estimated.

## Public transport
- `js/timetable.js` works out where every vehicle is: a live position is pinned to its trip and moved on at timetable speed
  until the next report, adjusted by the pace it has really been making; everything else comes from the timetable, delayed
  by what other vehicles on the same line and direction report when at least two agree. A dashed plate means "estimated".
- Vehicles are drawn only for the open line, stop, vehicle or journey.
- `js/ride.js` guides a journey step by step. Buses and trams are followed by GPS; the metro by the timetable, as there is
  no signal underground. A missed bus triggers a new plan.
- `js/planner.js` finds the best route in the browser (RAPTOR over the whole timetable, up to five vehicles). It ranks by
  arrival time, then penalises changes and walking.
- Both need `data/transit/all.json`, about 600 KB compressed, loaded only when transit is opened.

## Navigation
`js/navigate.js` follows the GPS, speaks the turns, keeps the screen on and finds a new route after a wrong turn. It needs
HTTPS (GitHub Pages has it) and the page must stay open in front: browsers stop web pages in the background. Voices come
from the device, so Romanian needs a Romanian voice installed. The view is flat from above; the 3D button tilts it and switches on the detailed scene.

**Detailed roads.** `js/scene.js` draws lanes, bridges, underpasses, tram and rail tracks and trees inside the map (plain WebGL), everywhere from
zoom 15.4, with or without a route. In 3D navigation it adds the route ribbon, and buildings between the camera and the road ahead sink
into the ground until they no longer hide it. `js/roadworker.js`
builds the shapes in the background for the few zoom-14 tiles in view, so no road data is stored in this repository and
it works in any country. Three sources, all handled in `js/roaddata.js`:
1. The same OpenStreetMap tiles as the map: always there. Until source 2 answers, lane counts are typical for the road type; bridge heights and underpass depths are estimated.
2. [Valhalla](https://valhalla1.openstreetmap.de), the free FOSSGIS router: real lane counts of tertiary and larger roads, looked up every 45 m, at most one request a
   second and kept for 30 days (about 140 KB for a tile in central Bucharest). Painted arrows on the route come from the directions themselves.
3. [Overpass](https://overpass-api.de): crossings, all painted arrows and mapped trees. One small request at a time,
   kept in the browser for 30 days. These are free shared servers and often full; the scene then stays with the other two.
   For heavy public use, run your own Overpass server and put its address in `HOSTS` in `js/roadworker.js`.

**Merges and splits.** `js/junctions.js` lines up lanes where larger roads merge, split or change width, as city-building games do: the roads on
each side are sorted from left to right, each gets its own lanes of the shared cross-section, and its end is bent smoothly into them.
Ordinary crossings are left alone. Roads are cut exactly at tile borders, so no stretch is drawn or matched twice.

**Speed limits.** `js/limits.js` reads them along the route, or from the last few positions without one, from the free
[Valhalla](https://valhalla1.openstreetmap.de) router run by FOSSGIS: at most one request a second, about one per 12 km. Above the limit by more than
5 km/h the app beeps, speaks and turns the speed red. Roads with no limit in OpenStreetMap show no sign.
"Preview" simulates the trip, at three times the speed for roads and twelve times for transit.

## Petrol stations load by area
Nothing loads below zoom 11 (`FUEL_ZOOM` in `js/style.js`). From there, only the 0.5 degree squares under the visible map
are fetched. Stations per desktop-sized view, measured over the Romanian data:

| Zoom | Median | Most |
|---|---|---|
| 9 | 100 | 471 |
| 10 | 37 | 345 |
| **11** | **14** | **262** |
| 12 | 7 | 124 |

## Where the data comes from
| What | Source | Notes |
|---|---|---|
| Base map, places, stations far from Romania | [OpenFreeMap](https://openfreemap.org) tiles of OpenStreetMap | ODbL |
| Stations in and around Romania | `data/fuel/`, built by `node tools/update-stations.mjs` | OpenStreetMap, ODbL |
| Petrol prices | [Monitorul Prețurilor](https://monitorulpreturilor.info), Consiliul Concurenței | Undocumented service, may change |
| Lines, stops, timetables | `data/transit/`, built by `node tools/build-transit.mjs` from [TPBI's GTFS feed](https://gtfs.tpbi.ro) | Must show "Data source: TPBI (Transport Public București-Ilfov)" |
| Search / directions | [Photon](https://photon.komoot.io) / [routing.openstreetmap.de](https://routing.openstreetmap.de) | Free, for light use; the router allows about one request a second, so `js/router.js` queues them |

The price service answers one fuel within 5 km and at most 50 stations per request. The app only asks for the area on
screen (up to 6 requests per view, reused for 30 minutes). Please keep it that way.
Seven networks report prices: Petrom, OMV, Rompetrol, Lukoil, MOL, SOCAR, Gazprom.

## Known limits
- No live road traffic: there is no free open source for it, so driving times ignore congestion.
- There is no free, keyless street traffic feed for Bucharest (TomTom and HERE need an account key; the traffic on maps.mo-bi.ro looks like Waze data, so reusing it needs permission), so traffic is only seen
  through the live buses and trams.
- No speed limits, police or accident reports. Public transport covers Bucharest and Ilfov only, and tickets are not considered.
- The timetable feed may not reflect public holidays.

## Add or change a petrol company
Add a line in `js/brands.js` and put its logo at `logos/<slug>.png` (about 180 x 110 px, transparent). Companies listed
in `NO_LOGO` get a coloured name plate; remove them from that list once a logo file exists.

Logos are trademarks of their owners and are used only to identify stations. Libraries: MapLibre GL JS (BSD), Barlow (OFL).
