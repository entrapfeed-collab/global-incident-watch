// Cloudflare Pages Function: a plain, crawlable page for each incident.
// The forum reads it to create the incident's discussion topic, and social sites read it
// for link previews. People who open it are sent on to the incident page in the app.
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const FEED = { extrication: 'Vehicle extrication', tunnel: 'Tunnel fires & accidents', ev: 'EV & lithium-ion battery incidents' };

export async function onRequestGet({ params, request, env }) {
  const id = String(params.id || '');
  const origin = new URL(request.url).origin;
  const res = await env.ASSETS.fetch(new URL('/data/incidents.json', request.url));
  const data = res.ok ? await res.json() : { incidents: [] };
  const r = (data.incidents || []).find((x) => x.id === id || (x.merged || []).includes(id));
  const app = `${origin}/#/incident/${encodeURIComponent(id)}`;
  // Unknown id: plain 404 so the forum never creates a topic for the wrong page
  if (!r) return new Response('<!DOCTYPE html><title>Incident not found</title><meta name="robots" content="noindex"><p>Incident not found. <a href="/">Global Incident Watch</a></p>', { status: 404, headers: { 'Content-Type': 'text/html; charset=utf-8' } });
  const where = [r.tunnel, r.country].filter(Boolean).join(', ');
  const when = (r.date || r.first_seen || '').slice(0, 10);
  const facts = [FEED[r.feed], where, when, r.vehicle, r.dead ? `${r.dead} dead` : '', r.injured ? `${r.injured} injured` : ''].filter(Boolean).join(' · ');
  const desc = (r.summary || r.title || '').slice(0, 300);
  const sources = (r.sources && r.sources.length ? r.sources : [{ title: r.title, url: r.url, outlet: '' }])
    .filter((s) => /^https?:\/\//.test(s.url || ''))
    .map((s) => `<li><a href="${esc(s.url)}">${esc(s.title || s.url)}</a>${s.outlet ? ` (${esc(s.outlet)})` : ''}</li>`).join('');
  const html = `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8">
<title>${esc(r.title)}</title>
<meta name="description" content="${esc(desc)}">
<link rel="canonical" href="${esc(origin)}/i/${esc(id)}">
<meta property="og:type" content="article"><meta property="og:site_name" content="Global Incident Watch">
<meta property="og:title" content="${esc(r.title)}"><meta property="og:description" content="${esc(facts + (desc ? ' — ' + desc : ''))}">
<meta property="og:url" content="${esc(origin)}/i/${esc(id)}">${/^https?:\/\//.test(r.image || '') ? `<meta property="og:image" content="${esc(r.image)}">` : ''}
<meta name="twitter:card" content="summary_large_image">
<meta name="viewport" content="width=device-width, initial-scale=1">
<script>location.replace(${JSON.stringify(app)});</script>
</head><body>
<article>
<h1>${esc(r.title)}</h1>
<p><strong>${esc(facts)}</strong></p>
${r.summary ? `<p>${esc(r.summary)}</p>` : ''}
<p>Original reports:</p><ul>${sources}</ul>
<p><a href="${esc(app)}">See this incident on Global Incident Watch</a>, with its map, details and related incidents.</p>
</article>
</body></html>`;
  return new Response(html, { headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'public, max-age=3600' } });
}
