// Cloudflare Pages Function: read-only proxy to the public Discourse forum JSON,
// so the site can show forum topics and posts inside its own pages.
const FORUM = 'https://globalincidentwatch.discourse.group';
const ALLOWED = [
  /^latest\.json$/,
  /^categories\.json$/,
  /^c\/[a-z0-9-]+\/\d+\/l\/latest\.json$/,
  /^t\/\d+\.json$/,
  /^t\/\d+\/posts\.json$/,
];

export async function onRequestGet({ params, request }) {
  const path = (params.path || []).join('/');
  if (!ALLOWED.some((rx) => rx.test(path))) return new Response('Not found', { status: 404 });
  const inUrl = new URL(request.url);
  const out = new URL(`${FORUM}/${path}`);
  for (const k of ['page', 'post_ids[]']) for (const v of inUrl.searchParams.getAll(k)) out.searchParams.append(k, v);
  const cache = caches.default;
  const key = new Request(out.toString());
  let res = await cache.match(key);
  if (!res) {
    const up = await fetch(out.toString(), { headers: { Accept: 'application/json', 'User-Agent': 'GlobalIncidentWatch/1.0' } });
    res = new Response(up.body, { status: up.status, headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'public, max-age=60' } });
    if (up.ok) await cache.put(key, res.clone());
  }
  return res;
}
