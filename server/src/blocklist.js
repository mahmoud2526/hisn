// Blocklist sync. The phone keeps the list (privacy: lookups never leave the device)
// and asks only for what changed since its version.
//   KV binding BLOCKLIST:
//     bl:version        -> latest version number
//     bl:delta:<v>      -> {"add":[domains], "remove":[domains]} that turned version v-1 into v
//   env.BLOCKLIST_SNAPSHOT_URL -> full list file (CDN) for phones too far behind.
const MAX_DELTAS = 60;

export async function blocklistSince(env, since) {
  if (!env.BLOCKLIST) return { error: 'not_configured' };
  const latest = Number(await env.BLOCKLIST.get('bl:version')) || 0;
  const from = Number.isFinite(Number(since)) ? Math.max(0, Math.floor(Number(since))) : 0;
  if (from >= latest) return { version: latest, upToDate: true, add: [], remove: [] };
  if (from === 0 || latest - from > MAX_DELTAS) {
    return { version: latest, full: true, snapshotUrl: env.BLOCKLIST_SNAPSHOT_URL || null };
  }
  const add = new Set();
  const remove = new Set();
  for (let v = from + 1; v <= latest; v++) {
    const raw = await env.BLOCKLIST.get('bl:delta:' + v);
    if (!raw) return { version: latest, full: true, snapshotUrl: env.BLOCKLIST_SNAPSHOT_URL || null };
    const d = JSON.parse(raw);
    (d.add || []).forEach((x) => { const h = cleanDomain(x); if (h) { add.add(h); remove.delete(h); } });
    (d.remove || []).forEach((x) => { const h = cleanDomain(x); if (h) { remove.add(h); add.delete(h); } });
  }
  return { version: latest, add: [...add], remove: [...remove] };
}

export function cleanDomain(x) {
  const h = String(x || '').trim().toLowerCase().replace(/^[a-z]+:\/\//, '').replace(/^www\./, '').split(/[\/?#\s]/)[0];
  return /^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(h) && h.length <= 253 ? h : null;
}
