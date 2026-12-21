// Optional Cloudflare Worker (free plan is enough). The Bucharest live feed cannot be read by a web page directly:
// it sends no cross-origin header, and TPBI's terms ask apps to buffer the data instead of loading their server.
// This relay does both: visitors share one copy that is refreshed at most every 15 seconds.
const FEEDS = {
  '/vehicles': 'https://gtfs.tpbi.ro/api/gtfs-rt/vehiclePositions',
  '/trips': 'https://gtfs.tpbi.ro/api/gtfs-rt/tripUpdates',
};
export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url), feed = FEEDS[url.pathname];
    if (!feed || request.method !== 'GET') return new Response('Not found', { status: 404 });
    const key = new Request(url.origin + url.pathname), hit = await caches.default.match(key);
    if (hit) return hit;
    const upstream = await fetch(feed);
    if (!upstream.ok) return new Response('Feed unavailable', { status: 502, headers: { 'Access-Control-Allow-Origin': '*' } });
    const answer = new Response(upstream.body, { headers: {
      'Content-Type': 'application/octet-stream', 'Access-Control-Allow-Origin': '*', 'Cache-Control': 'public, max-age=15' } });
    ctx.waitUntil(caches.default.put(key, answer.clone()));
    return answer;
  },
};
