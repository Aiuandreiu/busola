// The free router (routing.openstreetmap.de) asks for at most one request a second, so requests queue here.
let last = 0;
export async function polite(path, timeout = 20e3) {
  const wait = last + 1100 - Date.now(); last = Math.max(Date.now(), last + 1100);
  if (wait > 0) await new Promise(r => setTimeout(r, wait));
  const r = await fetch(`https://routing.openstreetmap.de/${path}`, { signal: AbortSignal.timeout(timeout) });
  if (r.status >= 429) throw new Error(`router: HTTP ${r.status}`);
  return r.json();
}
