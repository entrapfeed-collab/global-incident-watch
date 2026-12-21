/* Global Incident Watch — single-page site. Reads the JSON the aggregator writes to /data. */
(() => {
  'use strict';
  const CFG = window.GIW_CONFIG || {};
  const $ = (s, el = document) => el.querySelector(s);
  const main = $('#main');

  const FEEDS = {
    extrication: { key: 'x', label: 'Extrication', long: 'Vehicle extrication', color: '#d99a17', page: '#/extrication' },
    tunnel: { key: 't', label: 'Tunnel', long: 'Tunnel fires & accidents', color: '#e8731a', page: '#/tunnel' },
    ev: { key: 'e', label: 'EV / battery', long: 'EV & battery incidents', color: '#1a8fd0', page: '#/ev' },
  };
  const FEED_ORDER = ['extrication', 'tunnel', 'ev'];
  const D = { incidents: [], byId: new Map(), stats: null, meta: null, history: [] };

  // ---------- helpers
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const safeUrl = (u) => (/^https?:\/\//i.test(u || '') ? u : null);
  const fmtN = d3.format(',');
  const parse = (s) => (s ? new Date(s) : null);
  const fmtDay = d3.utcFormat('%b %-d, %Y');
  const fmtDayTime = d3.utcFormat('%b %-d, %Y %H:%M UTC');
  function ago(s) {
    const d = parse(s); if (!d) return '';
    const m = (Date.now() - d) / 60000;
    if (m < 1) return 'just now';
    if (m < 60) return Math.round(m) + ' min ago';
    if (m < 1440) return Math.round(m / 60) + ' h ago';
    if (m < 1440 * 14) return Math.round(m / 1440) + ' days ago';
    return fmtDay(d);
  }
  const dateOf = (r) => r.date || r.first_seen;
  const ageDays = (r) => { const d = parse(dateOf(r)); return d ? (Date.now() - d) / 864e5 : 1e9; };
  const tagFeed = (f) => `<span class="tag ${FEEDS[f].key}">${esc(FEEDS[f].label)}</span>`;
  const plural = (n, w) => `${fmtN(n)} ${n === 1 ? w : (w.endsWith('y') ? w.slice(0, -1) + 'ies' : w + 's')}`;
  function setTitle(t) { document.title = t ? `${t} — Global Incident Watch` : 'Global Incident Watch — tunnel, EV and vehicle extrication incidents worldwide'; }
  async function getJSON(u) { const r = await fetch(u, { cache: 'no-cache' }); if (!r.ok) throw new Error(u + ' ' + r.status); return r.json(); }

  // ---------- analytics (GA4 with consent banner)
  const GA = (() => {
    const id = (CFG.ga4Id || '').trim();
    if (!/^G-[A-Z0-9]+$/i.test(id)) return { page() {} };
    window.dataLayer = window.dataLayer || [];
    window.gtag = function () { window.dataLayer.push(arguments); };
    let choice = null; try { choice = localStorage.getItem('giw-consent'); } catch (e) { /* storage blocked */ }
    // Default: measure, except where the law expects opt-in (EEA, UK, Switzerland) until the visitor accepts.
    gtag('consent', 'default', { analytics_storage: 'granted', ad_storage: 'denied', ad_user_data: 'denied', ad_personalization: 'denied' });
    gtag('consent', 'default', { analytics_storage: 'denied', region: ['AT','BE','BG','HR','CY','CZ','DK','EE','FI','FR','DE','GR','HU','IS','IE','IT','LV','LI','LT','LU','MT','NL','NO','PL','PT','RO','SK','SI','ES','SE','GB','CH'] });
    if (choice) gtag('consent', 'update', { analytics_storage: choice === 'yes' ? 'granted' : 'denied' });
    const sc = document.createElement('script'); sc.async = true; sc.src = 'https://www.googletagmanager.com/gtag/js?id=' + encodeURIComponent(id); document.head.appendChild(sc);
    gtag('js', new Date());
    if (!choice) {
      const b = document.createElement('div'); b.className = 'consent'; b.setAttribute('role', 'region'); b.setAttribute('aria-label', 'Cookie notice');
      b.innerHTML = '<p>We use Google Analytics cookies to count visits and see which regions use the site. No ads, no selling data.</p><div><button class="btn gold" data-c="yes">Accept</button> <button class="btn ghost" data-c="no">Decline</button></div>';
      b.addEventListener('click', (e) => { const c = e.target.dataset && e.target.dataset.c; if (!c) return; try { localStorage.setItem('giw-consent', c); } catch (er) { /* ignore */ } gtag('consent', 'update', { analytics_storage: c === 'yes' ? 'granted' : 'denied' }); b.remove(); });
      document.body.appendChild(b);
    }
    // Google's script sends the landing page view itself (even with send_page_view: false), so only later pages send their own.
    let last = '';
    return { page() { const path = location.pathname + location.hash; if (path === last) return; const first = !last; last = path; if (first) { gtag('config', id, { anonymize_ip: true }); return; } gtag('event', 'page_view', { page_location: location.href, page_path: path, page_title: document.title }); } };
  })();
  const forumUrl = (CFG.forum && /^https:\/\//.test(CFG.forum.url || '')) ? CFG.forum.url.replace(/\/+$/, '') : null;

  // ---------- tooltip
  function tipFor(box) {
    let t = box.querySelector(':scope > .tip');
    if (!t) { t = document.createElement('div'); t.className = 'tip'; t.hidden = true; box.appendChild(t); }
    return {
      show(ev, html) {
        t.innerHTML = html; t.hidden = false;
        const r = box.getBoundingClientRect();
        let x = ev.clientX - r.left + 14; const y = ev.clientY - r.top + 14;
        if (x + 270 > r.width) x = Math.max(4, ev.clientX - r.left - 270);
        t.style.left = x + 'px'; t.style.top = y + 'px';
      },
      hide() { t.hidden = true; },
    };
  }

  // ---------- icons
  const ICON = {
    tunnel: `<svg class="icon" viewBox="0 0 64 64" aria-hidden="true"><path d="M6 58V30a26 26 0 0 1 52 0v28" fill="none" stroke="#ffb37a" stroke-width="4"/><path d="M16 58V32a16 16 0 0 1 32 0v26" fill="none" stroke="#ffb37a" stroke-width="2.5" opacity=".6"/><path d="M32 30c5 6 7 9 7 14a7 7 0 0 1-14 0c0-3 1.5-5 3-6.5 0 2.5 1.2 4 2.5 4.5C30 37 30.5 34 32 30z" fill="#e0452f"/><path d="M2 58h60" stroke="#ffb37a" stroke-width="4"/></svg>`,
    ev: `<svg class="icon" viewBox="0 0 64 64" aria-hidden="true"><rect x="8" y="16" width="44" height="32" rx="5" fill="none" stroke="#7fd0f7" stroke-width="4"/><rect x="52" y="26" width="6" height="12" rx="2" fill="#7fd0f7"/><path d="M33 20 21 35h9l-3 10 13-16h-9z" fill="#f2b134"/></svg>`,
  };

  // ---------- incident list item
  function itemHTML(r, opts = {}) {
    const f = FEEDS[r.feed] || FEEDS.tunnel;
    const types = (r.types || []).filter((t) => t !== 'entrapment').slice(0, 3);
    const where = [r.tunnel, r.country].filter(Boolean).join(', ');
    const img = opts.images && safeUrl(r.image) ? `<img class="item-img" src="${esc(r.image)}" alt="" loading="lazy" referrerpolicy="no-referrer">` : '';
    return `<a class="item" href="#/incident/${encodeURIComponent(r.id)}">
      <span class="item-bar" style="background:${f.color}"></span>
      <span class="item-body">
        <span class="item-meta">${tagFeed(r.feed)}${r.submitted ? '<span class="tag sub">Community report</span>' : ''}<span>${esc(ago(dateOf(r)))}</span>${where ? `<span>${esc(where)}${r.country_note ? ' (search region)' : ''}</span>` : ''}</span>
        <span class="item-title" style="display:block">${esc(r.title)}</span>
        ${r.title_original ? `<span class="item-orig" style="display:block">${esc(r.title_original)}</span>` : ''}
        <span class="item-meta" style="margin-top:4px">${types.map((t) => `<span class="tag k">${esc(t)}</span>`).join('')}${r.dead ? `<span class="tag dead">${fmtN(r.dead)} dead</span>` : ''}${r.injured ? `<span class="tag k">${fmtN(r.injured)} injured</span>` : ''}${r.vehicle ? `<span class="tag k">${esc(r.vehicle)}</span>` : ''}</span>
      </span>
      <span class="item-side">${img}<span>${plural((r.sources || []).length || 1, 'report')}</span></span>
    </a>`;
  }

  // ---------- filterable list
  function mountList(el, rows, opts = {}) {
    const st = { q: '', feed: opts.feed || '', country: opts.country || '', type: '', days: opts.days ?? 30, n: 25 };
    const countries = [...new Set(rows.map((r) => r.country).filter(Boolean))].sort();
    const types = [...new Set(rows.flatMap((r) => r.types || []))].filter((t) => t !== 'entrapment').sort();
    el.innerHTML = `
      <div class="toolbar">
        ${opts.feedChips ? `<div class="chips" role="group" aria-label="Feed">${[['', 'All feeds'], ...FEED_ORDER.map((f) => [f, FEEDS[f].long])].map(([k, l]) => `<button class="chip" data-feed="${k}" aria-pressed="${st.feed === k}">${esc(l)}</button>`).join('')}</div>` : ''}
        <label>Search<input type="search" data-q placeholder="Place, tunnel, vehicle, keyword"></label>
        <label>Country<select data-country><option value="">All countries</option>${countries.map((c) => `<option ${c === st.country ? 'selected' : ''}>${esc(c)}</option>`).join('')}</select></label>
        ${types.length > 1 ? `<label>Type<select data-type><option value="">All types</option>${types.map((t) => `<option>${esc(t)}</option>`).join('')}</select></label>` : ''}
        <label>Time<select data-days><option value="1">Last 24 hours</option><option value="7">Last 7 days</option><option value="30" selected>Last 30 days</option><option value="0">All time</option></select></label>
      </div>
      <p class="small muted" data-count aria-live="polite"></p>
      <div class="list" data-list></div>
      <div class="more"><button class="btn ghost" data-more hidden>Show more</button></div>`;
    const sel = (s) => el.querySelector(s);
    if (sel('[data-days]')) sel('[data-days]').value = String(st.days);
    function draw() {
      const q = st.q.toLowerCase();
      const out = rows.filter((r) => (!st.feed || r.feed === st.feed) && (!st.country || r.country === st.country)
        && (!st.type || (r.types || []).includes(st.type)) && (!st.days || ageDays(r) <= st.days)
        && (!q || [r.title, r.title_original, r.summary, r.country, r.tunnel, r.vehicle, (r.tags || []).join(' '), (r.sources || []).map((s) => s.outlet).join(' ')].join(' ').toLowerCase().includes(q)));
      sel('[data-count]').textContent = `${plural(out.length, 'incident')}${out.length > st.n ? `, showing the newest ${st.n}` : ''}`;
      sel('[data-list]').innerHTML = out.length ? out.slice(0, st.n).map((r) => itemHTML(r, opts)).join('') : `<div class="empty">No incidents match. Try a longer time window or clear the search.</div>`;
      sel('[data-more]').hidden = out.length <= st.n;
    }
    let t;
    sel('[data-q]').addEventListener('input', (e) => { clearTimeout(t); t = setTimeout(() => { st.q = e.target.value.trim(); st.n = 25; draw(); }, 150); });
    sel('[data-country]').addEventListener('change', (e) => { st.country = e.target.value; st.n = 25; draw(); });
    sel('[data-type]')?.addEventListener('change', (e) => { st.type = e.target.value; st.n = 25; draw(); });
    sel('[data-days]').addEventListener('change', (e) => { st.days = Number(e.target.value); st.n = 25; draw(); });
    sel('[data-more]').addEventListener('click', () => { st.n += 25; draw(); });
    el.querySelectorAll('[data-feed]').forEach((b) => b.addEventListener('click', () => {
      st.feed = b.dataset.feed; st.n = 25;
      el.querySelectorAll('[data-feed]').forEach((x) => x.setAttribute('aria-pressed', String(x === b)));
      draw();
    }));
    draw();
    return { setCountry(c) { st.country = c; const s = sel('[data-country]'); if (s) s.value = c; st.days = 0; sel('[data-days]').value = '0'; st.n = 25; draw(); } };
  }

  // ---------- charts
  function stackedDaily(el, feeds, days = 60) {
    const box = el; box.innerHTML = '';
    const end = d3.utcDay.floor(new Date());
    const first = d3.min(D.incidents.filter((r) => feeds.includes(r.feed)), (r) => parse(dateOf(r)));
    if (first) days = Math.max(14, Math.min(days, Math.ceil((end - d3.utcDay.floor(first)) / 864e5) + 2));
    const start = d3.utcDay.offset(end, -(days - 1));
    const dayKeys = d3.utcDays(start, d3.utcDay.offset(end, 1)).map((d) => d.toISOString().slice(0, 10));
    const counts = new Map(dayKeys.map((k) => [k, Object.fromEntries(feeds.map((f) => [f, 0]))]));
    D.incidents.forEach((r) => { if (!feeds.includes(r.feed)) return; const k = (dateOf(r) || '').slice(0, 10); if (counts.has(k)) counts.get(k)[r.feed]++; });
    const data = dayKeys.map((k) => ({ day: k, ...counts.get(k) }));
    const series = d3.stack().keys(feeds)(data);
    const W = box.clientWidth || 600, H = 220, m = { t: 10, r: 6, b: 24, l: 32 };
    const x = d3.scaleBand().domain(dayKeys).range([m.l, W - m.r]).padding(0.18);
    const y = d3.scaleLinear().domain([0, d3.max(data, (d) => d3.sum(feeds, (f) => d[f])) || 1]).nice().range([H - m.b, m.t]);
    const svg = d3.select(box).append('svg').attr('width', W).attr('height', H).attr('role', 'img').attr('aria-label', `Incidents per day, last ${days} days`);
    svg.append('g').attr('class', 'grid').attr('transform', `translate(${m.l},0)`).call(d3.axisLeft(y).ticks(4).tickSize(-(W - m.l - m.r)).tickFormat(''));
    svg.append('g').attr('class', 'axis').attr('transform', `translate(${m.l},0)`).call(d3.axisLeft(y).ticks(4).tickFormat(d3.format('d')));
    const every = Math.ceil(days / Math.max(2, Math.floor((W - 60) / 70)));
    svg.append('g').attr('class', 'axis').attr('transform', `translate(0,${H - m.b})`).call(d3.axisBottom(x).tickValues(dayKeys.filter((d, i) => (dayKeys.length - 1 - i) % every === 0)).tickFormat((d) => d3.utcFormat('%b %-d')(new Date(d))));
    const tip = tipFor(box);
    svg.append('g').selectAll('g').data(series).join('g').attr('fill', (s) => FEEDS[s.key].color)
      .selectAll('rect').data((s) => s.map((v) => Object.assign(v, { key: s.key }))).join('rect')
      .attr('x', (v) => x(v.data.day)).attr('width', x.bandwidth()).attr('y', (v) => y(v[1])).attr('height', (v) => Math.max(0, y(v[0]) - y(v[1])))
      .on('mousemove', (ev, v) => tip.show(ev, `<b>${esc(fmtDay(new Date(v.data.day)))}</b><br>${feeds.map((f) => `${esc(FEEDS[f].long)}: ${v.data[f]}`).join('<br>')}`))
      .on('mouseleave', () => tip.hide());
  }

  function barsHTML(rows, color, label = (r) => r.k) {
    const max = d3.max(rows, (r) => r.n) || 1;
    return `<div class="bars">${rows.map((r) => `<div class="bar-row"><span class="lbl" title="${esc(label(r))}">${esc(label(r))}</span><span class="track"><span class="fill" style="display:block;width:${(r.n / max) * 100}%;background:${r.color || color}"></span></span><span class="n">${fmtN(r.n)}</span></div>`).join('')}</div>`;
  }
  function countBy(rows, fn, top = 10) {
    const m = new Map(); rows.forEach((r) => [].concat(fn(r) || []).forEach((k) => k && m.set(k, (m.get(k) || 0) + 1)));
    return [...m].sort((a, b) => b[1] - a[1]).slice(0, top).map(([k, n]) => ({ k, n }));
  }

  // ---------- world map
  const ATLAS_NAMES = { 'United States': 'United States of America', 'Czech Republic': 'Czechia', 'Bosnia and Herzegovina': 'Bosnia and Herz.', 'Dominican Republic': 'Dominican Rep.', 'Democratic Republic of the Congo': 'Dem. Rep. Congo', 'Central African Republic': 'Central African Rep.', 'South Sudan': 'S. Sudan', 'Ivory Coast': "Côte d'Ivoire", 'North Macedonia': 'Macedonia', 'Hong Kong': 'China', 'Macau': 'China', 'Eswatini': 'eSwatini' };
  const SMALL = { 'Monaco': [7.42, 43.74], 'Singapore': [103.82, 1.35], 'Hong Kong': [114.17, 22.32], 'Macau': [113.55, 22.2], 'Malta': [14.4, 35.9], 'Liechtenstein': [9.55, 47.16], 'Andorra': [1.52, 42.51], 'San Marino': [12.46, 43.94], 'Bahrain': [50.55, 26.07], 'Luxembourg': [6.13, 49.61] };
  let worldP = null;
  const getWorld = () => (worldP ||= getJSON('assets/vendor/countries-110m.json').then((w) => topojson.feature(w, w.objects.countries)));

  async function drawMap(box, rows, onPick) {
    box.innerHTML = '<p class="small" style="color:#a9b6cc">Loading map…</p>';
    let world;
    try { world = await getWorld(); } catch (e) { box.innerHTML = '<p class="small" style="color:#a9b6cc">The map could not load. The incident list below still works.</p>'; return; }
    box.innerHTML = '';
    const feats = world.features.filter((f) => f.properties.name !== 'Antarctica');
    const byName = new Map(feats.map((f) => [f.properties.name, f]));
    const agg = new Map();
    rows.forEach((r) => {
      if (!r.country) return;
      const a = agg.get(r.country) || { country: r.country, extrication: 0, tunnel: 0, ev: 0, n: 0 };
      a[r.feed]++; a.n++; agg.set(r.country, a);
    });
    const W = box.clientWidth || 700, H = Math.round(W * 0.5);
    const proj = d3.geoEqualEarth().fitSize([W, H], { type: 'FeatureCollection', features: feats });
    const path = d3.geoPath(proj);
    const svg = d3.select(box).append('svg').attr('viewBox', `0 0 ${W} ${H}`).attr('role', 'img').attr('aria-label', `World map of incidents in ${agg.size} countries`);
    const maxN = d3.max([...agg.values()], (a) => a.n) || 1;
    const shade = d3.scaleSqrt().domain([0, maxN]).range(['#1c3560', '#5a7bb0']);
    const hit = new Map();
    agg.forEach((a) => { const f = byName.get(ATLAS_NAMES[a.country] || a.country); if (f) hit.set(f.properties.name, a); });
    const tip = tipFor(box);
    const tipHTML = (a) => `<b>${esc(a.country)}</b><br>${FEED_ORDER.filter((f) => a[f]).map((f) => `${esc(FEEDS[f].long)}: ${a[f]}`).join('<br>')}<br><span style="opacity:.75">Click to list them</span>`;
    svg.append('g').selectAll('path').data(feats).join('path').attr('d', path)
      .attr('fill', (f) => (hit.has(f.properties.name) ? shade(hit.get(f.properties.name).n) : '#142a4d'))
      .attr('stroke', '#0a1830').attr('stroke-width', 0.5)
      .style('cursor', (f) => (hit.has(f.properties.name) ? 'pointer' : 'default'))
      .on('mousemove', (ev, f) => { const a = hit.get(f.properties.name); if (a) tip.show(ev, tipHTML(a)); else tip.hide(); })
      .on('mouseleave', () => tip.hide())
      .on('click', (ev, f) => { const a = hit.get(f.properties.name); if (a && onPick) onPick(a.country); });
    const r = d3.scaleSqrt().domain([0, maxN]).range([0, Math.max(12, W / 32)]);
    const pins = [];
    agg.forEach((a) => {
      const f = byName.get(ATLAS_NAMES[a.country] || a.country);
      if (!f && !SMALL[a.country]) return;
      let [cx, cy] = SMALL[a.country] ? proj(SMALL[a.country]) : path.centroid(f);
      const fix = { 'United States': [-98, 39], 'France': [2.5, 46.5], 'Norway': [9, 61], 'Canada': [-100, 56], 'Chile': [-71, -33], 'Indonesia': [110, -7], 'Japan': [138.5, 36.5], 'United Kingdom': [-1.8, 52.6] };
      if (fix[a.country]) [cx, cy] = proj(fix[a.country]);
      const present = FEED_ORDER.filter((k) => a[k]);
      present.forEach((k, i) => pins.push({ a, k, x: cx + (i - (present.length - 1) / 2) * 7, y: cy, r: Math.max(3, r(a[k])) }));
    });
    pins.sort((p, q) => q.r - p.r);
    svg.append('g').selectAll('circle').data(pins).join('circle').attr('class', 'pin')
      .attr('cx', (p) => p.x).attr('cy', (p) => p.y).attr('r', (p) => p.r)
      .attr('fill', (p) => FEEDS[p.k].color).attr('fill-opacity', 0.82).attr('stroke', '#091629').attr('stroke-width', 1)
      .style('transform-origin', (p) => `${p.x}px ${p.y}px`).style('animation-delay', (p, i) => `${Math.min(i * 12, 600)}ms`).style('cursor', 'pointer')
      .on('mousemove', (ev, p) => tip.show(ev, tipHTML(p.a))).on('mouseleave', () => tip.hide())
      .on('click', (ev, p) => onPick && onPick(p.a.country));
  }

  // ---------- discussion (forum)
  // Incident discussion = a forum topic, embedded with Discourse's comment embed.
  // Each incident has a crawlable page at /i/<id> (functions/i/[id].js) that Discourse reads to create the topic.
  function discussion(el, id) {
    if (!el) return;
    if (!forumUrl) { el.innerHTML = '<p class="muted small">Discussion is not set up yet.</p>'; return; }
    const embedUrl = `https://${CFG.domain || location.host}/i/${encodeURIComponent(id)}`;
    el.innerHTML = `<iframe class="forum-frame discourse-comments-frame" title="Forum discussion of this incident" loading="lazy" scrolling="no" referrerpolicy="no-referrer-when-downgrade"
        src="${esc(forumUrl)}/embed/comments?embed_url=${encodeURIComponent(embedUrl)}"></iframe>
      <p class="small muted" style="margin-top:8px">Posting uses your free forum account (email or Google). The reply box opens on the forum in a new tab.</p>`;
  }

  // ---------- views
  function viewHome() {
    setTitle('');
    const S = D.stats?.feeds || {};
    const latest = D.incidents.slice(0, 14);
    main.innerHTML = `
    <section class="hero">
      <div class="wrap hero-grid">
        <div>
          <h1>Tunnel fires, EV battery incidents and vehicle extrications, worldwide</h1>
          <p class="hero-lede">Gathered every hour from fire service releases and news in <span class="num">${fmtN(S.all?.languages || 0)}</span> languages, grouped into incidents and translated to English.</p>
          <div class="hero-feeds">
            ${FEED_ORDER.map((f) => `<a class="hero-feed" href="${FEEDS[f].page}"><span class="bar" style="background:${FEEDS[f].color}"></span>
              <span><span class="name" style="display:block">${esc(FEEDS[f].long)}</span><span class="sub">${plural(S[f]?.last7d || 0, 'incident')} this week · ${plural(S[f]?.countries || 0, 'country')}</span></span>
              <span class="count">${fmtN(S[f]?.last24h || 0)}<small>last 24 h</small></span></a>`).join('')}
          </div>
          <a class="hero-sub" href="#/subscribe">&#9993; Get a daily email of new incidents</a>
        </div>
        <div>
          <div class="map-box" id="home-map"></div>
          <div class="map-legend">${FEED_ORDER.map((f) => `<span><span class="dot" style="background:${FEEDS[f].color}"></span>${esc(FEEDS[f].long)}</span>`).join('')}<span>Circle size = incidents. Last 30 days.</span></div>
          <div id="hero-article"></div>
        </div>
      </div>
      <div class="ticker" aria-label="Newest incidents"><div class="ticker-in">
        ${latest.map((r) => `<a class="tick" href="#/incident/${encodeURIComponent(r.id)}" style="box-shadow:inset 0 3px 0 ${FEEDS[r.feed].color}"><span class="when" style="display:block">${esc(FEEDS[r.feed].label)} · ${esc(r.country || 'Unknown location')} · ${esc(ago(dateOf(r)))}</span><span class="what">${esc(r.title)}</span></a>`).join('')}
      </div></div>
    </section>

    <section class="section"><div class="wrap">
      <div class="stats-wrap"><div class="stats">
        <div class="stat"><div class="v">${fmtN(S.all?.last24h || 0)}</div><div class="l">incidents in the last 24 hours</div></div>
        <div class="stat"><div class="v">${fmtN(S.all?.last7d || 0)}</div><div class="l">in the last 7 days</div></div>
        <div class="stat"><div class="v">${fmtN(S.all?.countries || 0)}</div><div class="l">countries</div></div>
        <div class="stat"><div class="v">${fmtN(S.all?.sources || 0)}</div><div class="l">news and agency reports read</div></div>
        <div class="stat"><div class="v">${fmtN(S.tunnel?.dead || 0)}</div><div class="l">deaths reported in tunnel incidents</div></div>
        <div class="stat"><div class="v">${fmtN(S.all?.total || 0)}</div><div class="l">incidents in the archive</div></div>
      </div></div>
    </div></section>

    <section class="section articles-sec" id="home-articles-sec" hidden><div class="wrap"><div id="home-articles"></div></div></section>

    <section class="section"><div class="wrap grid-2">
      <div class="panel"><h3>Incidents per day</h3><p class="hint">All three feeds. The range grows as the archive builds up, to the last 60 days.</p>
        <div class="legend">${FEED_ORDER.map((f) => `<span><span class="dot" style="background:${FEEDS[f].color}"></span>${esc(FEEDS[f].long)}</span>`).join('')}</div>
        <div class="chart" id="home-daily"></div></div>
      <div class="panel"><h3>Most affected countries</h3><p class="hint">All feeds, last 30 days. The extrication feed records the region it searched, not always the exact country.</p>
        <div id="home-countries"></div></div>
    </div></section>

    <section class="section" style="padding-bottom:0"><div class="wrap"><div id="home-forum"></div></div></section>

    <section class="section" id="latest"><div class="wrap">
      <div class="section-head"><div><h2>Latest incidents</h2><p>Every incident links to the original reports. Pick one to see details and discuss it.</p></div></div>
      <div id="home-list"></div>
    </div></section>

    <section class="section"><div class="wrap grid-3">
      ${FEED_ORDER.map((f) => `<a class="panel" href="${FEEDS[f].page}" style="text-decoration:none;color:inherit;border-top:4px solid ${FEEDS[f].color}">
        <h3>${esc(FEEDS[f].long)}</h3>
        <p class="muted small" style="margin:6px 0 10px">${{ extrication: 'Crashes where fire and rescue crews had to free trapped occupants, from fire service and news reports in German, Italian, Dutch, Spanish, Portuguese and English. Home of the GVEI community.', tunnel: 'Fires, crashes, hazmat releases and collapses in road and rail tunnels, plus a history of the deadliest tunnel disasters since 1949.', ev: 'Fires and crashes involving electric cars, buses, e-bikes and scooters, including charging fires and post-crash thermal runaway.' }[f]}</p>
        <span class="small" style="font-weight:600;color:var(--navy)">Open the ${esc(FEEDS[f].label.toLowerCase())} feed</span></a>`).join('')}
    </div></section>`;

    const recent = D.incidents.filter((r) => ageDays(r) <= 30);
    const list = mountList($('#home-list'), D.incidents, { feedChips: true, days: 7 });
    heroArticle($('#hero-article'));
    articlesBlock($('#home-articles'), { n: 3, home: true });
    forumPanel($('#home-forum'), { per: 5, title: 'Latest from the forum', hint: 'What responders are discussing on the GIW Responder Forum' });
    drawMap($('#home-map'), recent, (c) => { list.setCountry(c); $('#latest').scrollIntoView(); });
    stackedDaily($('#home-daily'), FEED_ORDER);
    const byC = new Map();
    recent.forEach((r) => { if (!r.country) return; const a = byC.get(r.country) || { k: r.country, n: 0, extrication: 0, tunnel: 0, ev: 0 }; a.n++; a[r.feed]++; byC.set(r.country, a); });
    const top = [...byC.values()].sort((a, b) => b.n - a.n).slice(0, 12);
    const max = d3.max(top, (a) => a.n) || 1;
    $('#home-countries').innerHTML = `<div class="bars">${top.map((a) => `<div class="bar-row"><span class="lbl">${esc(a.k)}</span><span class="track" style="display:flex">${FEED_ORDER.map((f) => `<span style="display:block;height:100%;width:${(a[f] / max) * 100}%;background:${FEEDS[f].color}" title="${esc(FEEDS[f].long)}: ${a[f]}"></span>`).join('')}</span><span class="n">${a.n}</span></div>`).join('')}</div>`;
  }

  function feedHero(feed) {
    const gv = CFG.gvei || {};
    if (feed === 'extrication') {
      const links = [['Facebook group', gv.facebookGroup], ['Facebook page', gv.facebookPage], ['Instagram', gv.instagram]].filter(([, u]) => safeUrl(u));
      return `<section class="feed-hero x"><div class="wrap feed-hero-in">
        <img class="badge" src="assets/img/gvei_badge.png" alt="GVEI — Global Vehicle Extrication Incidents, est. 2026" width="148" height="148">
        <div><p class="kicker">GVEI</p><h1>Global Vehicle Extrication Incidents</h1>
        <p>Motor vehicle collisions with entrapment, as reported by fire and rescue services and news media worldwide. Built for rescue technicians and instructors to study real-world extrications, tool choices and outcomes, and to talk about them.</p>
        ${links.length ? `<div class="feed-links">${links.map(([l, u]) => `<a href="${esc(u)}" target="_blank" rel="noopener">${esc(l)}</a>`).join('')}</div>` : ''}</div>
      </div></section>`;
    }
    if (feed === 'tunnel') return `<section class="feed-hero t"><div class="wrap feed-hero-in">${ICON.tunnel}<div><p class="kicker">Tunnel incident monitor</p><h1>Tunnel fires and accidents</h1>
      <p>Fires, crashes, hazmat releases, explosions and collapses in road and rail tunnels anywhere in the world. Reports of the same event across outlets and languages are grouped into one incident, with death and injury counts where reported.</p></div></div></section>`;
    return `<section class="feed-hero e"><div class="wrap feed-hero-in">${ICON.ev}<div><p class="kicker">EV incident monitor</p><h1>EV and lithium-ion battery incidents</h1>
      <p>Fires and crashes involving electric cars, buses, trucks, e-bikes and scooters: thermal runaway, charging fires, post-crash fires and entrapments, with make, model and suppression method where the report gives them.</p></div></div></section>`;
  }

  function viewFeed(feed) {
    setTitle(FEEDS[feed].long);
    const rows = D.incidents.filter((r) => r.feed === feed);
    const S = D.stats?.feeds?.[feed] || {};
    const c = FEEDS[feed].color;
    const statCells = [
      [S.last24h, 'in the last 24 hours'], [S.last7d, 'in the last 7 days'], [S.countries, feed === 'extrication' ? 'search regions' : 'countries'],
      [S.languages, 'languages read'],
      ...(feed === 'tunnel' ? [[S.dead, 'deaths reported'], [S.injured, 'injuries reported']] : []),
      ...(feed === 'extrication' ? [[S.with_photos, 'with scene photos']] : []),
      ...(feed === 'ev' ? [[rows.filter((r) => (r.types || []).some((t) => /charg/i.test(t))).length, 'charging-related']] : []),
      [S.total, 'incidents in the archive'],
    ];
    main.innerHTML = `${feedHero(feed)}
    <section class="section" style="padding-top:0"><div class="wrap"><div class="stats-wrap" style="margin-top:0"><div class="stats" style="border-top-left-radius:0;border-top-right-radius:0">
      ${statCells.map(([v, l]) => `<div class="stat"><div class="v">${fmtN(v || 0)}</div><div class="l">${esc(l)}</div></div>`).join('')}
    </div></div></div></section>
    <section class="section"><div class="wrap grid-3">
      <div class="panel"><h3>Incidents per day</h3><p class="hint">Up to the last 30 days</p><div class="chart" id="f-daily"></div></div>
      <div class="panel"><h3>${feed === 'extrication' ? 'Words responders use' : 'What happened'}</h3><p class="hint">${feed === 'extrication' ? 'Most common terms in the reports, in their own languages' : 'Incident types, all time'}</p><div id="f-types"></div></div>
      <div class="panel"><h3>Where</h3><p class="hint">${feed === 'extrication' ? 'By search region, all time' : 'By country, all time'}</p><div id="f-countries"></div></div>
    </div></section>
    <div id="f-extra"></div>
    <section class="section" style="padding-bottom:0"><div class="wrap"><div id="f-forum"></div></div></section>
    <section class="section"><div class="wrap">
      <div class="section-head"><div><h2>All ${esc(FEEDS[feed].long.toLowerCase())}</h2><p>Newest first. Pick an incident for its sources and discussion thread.</p></div></div>
      <div id="f-list"></div>
    </div></section>`;
    forumPanel($('#f-forum'), { topic: feed, title: `${FEEDS[feed].long}: forum discussions`, hint: 'Latest threads from the GIW Responder Forum' });
    stackedDaily($('#f-daily'), [feed], 30);
    $('#f-types').innerHTML = barsHTML(feed === 'extrication' ? countBy(rows, (r) => r.tags, 12) : countBy(rows, (r) => r.types, 10), c);
    $('#f-countries').innerHTML = barsHTML(countBy(rows, (r) => r.country, 12), c);
    mountList($('#f-list'), rows, { feed, days: 30, images: feed === 'extrication' });
    extras[feed]($('#f-extra'), rows);
  }

  const extras = {
    extrication(el, rows) {
      const pics = rows.filter((r) => safeUrl(r.image)).slice(0, 18);
      el.innerHTML = `
      ${pics.length ? `<section class="section"><div class="wrap"><div class="section-head"><div><h2>From the scene</h2><p>Photos published with the reports. Pick one for the full incident.</p></div></div>
        <div class="photos">${pics.map((r) => `<a class="photo" href="#/incident/${encodeURIComponent(r.id)}"><img src="${esc(r.image)}" alt="" loading="lazy" referrerpolicy="no-referrer"><span>${esc(r.title)}</span></a>`).join('')}</div></div></section>` : ''}
      <section class="section"><div class="wrap grid-2">
        <div class="panel"><h3>Join the GVEI community</h3><p class="muted">Every incident on this site has its own discussion thread. Post your read of the scene: stabilization, glass management, displacement versus removal, tool sequencing, patient access and what you would do differently. Keep it professional and respectful of the people involved.</p>
          <p><a class="btn" href="#/community">Go to the community</a> <a class="btn ghost" href="#/report">Report an extrication</a></p></div>
        <div class="panel"><h3>Reading these reports</h3><ul class="small muted" style="padding-left:18px;margin:0">
          <li>Reports come from fire service releases and local news in Germany, Italy, the Netherlands, Austria, Spain, Brazil, the US, UK, Australia and elsewhere.</li>
          <li>The region shown is the region the search ran in, so an occasional report from elsewhere can appear under it.</li>
          <li>Headlines stay in their original language; the terms panel shows how each language describes entrapment (<i>eingeklemmt</i>, <i>incastrato</i>, <i>bekneld</i>, <i>preso às ferragens</i>).</li>
          <li>Check the original source before using any detail in training material.</li></ul></div>
      </div></section>`;
    },
    tunnel(el) {
      const H = D.history || [];
      if (!H.length) { el.innerHTML = ''; return; }
      const deaths = d3.sum(H, (r) => r.deaths || 0);
      const fireDeaths = d3.sum(H.filter((r) => r.fire === 'Yes'), (r) => r.deaths || 0);
      const top = H.filter((r) => r.deaths).sort((a, b) => b.deaths - a.deaths).slice(0, 10);
      el.innerHTML = `<section class="section" id="history"><div class="wrap">
        <div class="section-head"><div><h2>History of major tunnel incidents</h2><p>${H.length} landmark tunnel fires, crashes, collapses and floods since 1949, from investigation reports, PIARC and FHWA studies and news coverage. Fire was involved in incidents that account for ${Math.round((fireDeaths / deaths) * 100)}% of the ${fmtN(deaths)} deaths recorded.</p></div></div>
        <div class="grid-2">
          <div class="panel"><h3>Every incident by date and death toll</h3><p class="hint">Bubble size = deaths. Vertical scale compresses large tolls.</p><div class="legend"><span><span class="dot" style="background:var(--fire)"></span>Fire involved</span><span><span class="dot" style="background:#8a97ad"></span>No fire</span></div><div class="chart" id="h-time"></div></div>
          <div class="panel"><h3>Deadliest on record</h3><p class="hint">Official or investigation counts</p>${barsHTML(top.map((r) => ({ k: `${r.tunnel} (${r.year})`, n: r.deaths, color: r.fire === 'Yes' ? '#e0452f' : '#8a97ad' })), '#e0452f')}</div>
        </div>
        <div class="table-wrap" style="margin-top:24px"><table><thead><tr><th>Date</th><th>Tunnel</th><th>Country</th><th>Type</th><th>Cause</th><th class="r">Deaths</th><th class="r">Injured</th><th>What happened</th><th>Source</th></tr></thead><tbody>
          ${H.map((r) => `<tr><td class="num" style="white-space:nowrap">${esc(r.date)}</td><td>${esc(r.tunnel)}</td><td>${esc(r.country)}</td><td>${esc(r.mode)}</td><td>${esc(r.type)}${r.fire === 'Yes' ? ' <span class="tag dead">fire</span>' : ''}</td><td class="r">${r.deaths == null ? '—' : fmtN(r.deaths)}</td><td class="r">${r.injured == null ? '—' : fmtN(r.injured)}</td><td class="muted" style="min-width:240px">${esc(r.summary)}</td><td>${safeUrl(r.source) ? `<a href="${esc(r.source)}" target="_blank" rel="noopener">Source</a>` : ''}</td></tr>`).join('')}
        </tbody></table></div>
        <p class="small muted" style="margin-top:10px">Salang (1982) uses the official Soviet count of 176; Western estimates ran to 2,700 or more. A dash means not reported or unconfirmed.</p>
      </div></section>`;
      const box = $('#h-time');
      const rows = H.map((r) => ({ ...r, dt: new Date(r.date + 'T00:00:00Z'), dv: r.deaths || 0 }));
      const W = box.clientWidth || 500, Hh = 280, m = { t: 12, r: 14, b: 26, l: 36 };
      const x = d3.scaleUtc().domain(d3.extent(rows, (r) => r.dt)).nice().range([m.l, W - m.r]);
      const y = d3.scaleSymlog().constant(1).domain([0, d3.max(rows, (r) => r.dv)]).range([Hh - m.b, m.t]);
      const rad = d3.scaleSqrt().domain([0, 300]).range([3.5, 22]);
      const ticks = [0, 1, 3, 10, 30, 100, 300];
      const svg = d3.select(box).append('svg').attr('width', W).attr('height', Hh).attr('role', 'img').attr('aria-label', 'Major tunnel incidents by date and deaths');
      svg.append('g').attr('class', 'grid').attr('transform', `translate(${m.l},0)`).call(d3.axisLeft(y).tickValues(ticks).tickSize(-(W - m.l - m.r)).tickFormat(''));
      svg.append('g').attr('class', 'axis').attr('transform', `translate(${m.l},0)`).call(d3.axisLeft(y).tickValues(ticks).tickFormat(d3.format('d')));
      svg.append('g').attr('class', 'axis').attr('transform', `translate(0,${Hh - m.b})`).call(d3.axisBottom(x).ticks(Math.max(3, Math.floor(W / 90))).tickFormat(d3.utcFormat('%Y')));
      const tip = tipFor(box);
      svg.append('g').selectAll('circle').data(rows.sort((a, b) => b.dv - a.dv)).join('circle')
        .attr('cx', (r) => x(r.dt)).attr('cy', (r) => y(r.dv)).attr('r', (r) => rad(r.dv))
        .attr('fill', (r) => (r.fire === 'Yes' ? '#e0452f' : '#8a97ad')).attr('fill-opacity', 0.55).attr('stroke', (r) => (r.fire === 'Yes' ? '#b8311f' : '#6b778c'))
        .on('mousemove', (ev, r) => tip.show(ev, `<b>${esc(r.tunnel)}</b>, ${esc(r.country)}<br>${esc(fmtDay(r.dt))} · ${esc(r.type)}<br>Deaths: ${r.deaths == null ? 'not reported' : r.deaths}`))
        .on('mouseleave', () => tip.hide());
    },
    ev(el, rows) {
      const cats = countBy(rows, (r) => r.category, 8);
      const veh = countBy(rows, (r) => r.vehicle, 10);
      const sup = countBy(rows, (r) => r.suppression, 8);
      el.innerHTML = `<section class="section"><div class="wrap grid-3">
        <div class="panel"><h3>Vehicle category</h3><p class="hint">All time</p>${cats.length ? barsHTML(cats, FEEDS.ev.color) : '<p class="muted small">No categories yet.</p>'}</div>
        <div class="panel"><h3>Makes and models named</h3><p class="hint">Only when the report names them. Counts reflect news coverage, not fire rates.</p>${veh.length ? barsHTML(veh, FEEDS.ev.color) : '<p class="muted small">No makes or models named in current reports.</p>'}</div>
        <div class="panel"><h3>Suppression methods reported</h3><p class="hint">Immersion containers, fire blankets, piercing nozzles and similar</p>${sup.length ? barsHTML(sup, FEEDS.ev.color) : '<p class="muted small">None reported yet in this window. These show up as reports mention them.</p>'}</div>
      </div></section>`;
    },
  };

  function viewIncident(id) {
    const r = D.byId.get(id);
    if (!r) { setTitle('Incident not found'); main.innerHTML = `<div class="wrap"><p class="crumb"><a href="#/">Overview</a></p><div class="empty">That incident is not in the current data. It may have been merged with another report. <a href="#/">Back to the overview</a></div></div>`; return; }
    setTitle(r.title);
    const f = FEEDS[r.feed];
    const facts = [
      ['Feed', f.long], ['Date', dateOf(r) ? fmtDayTime(parse(dateOf(r))) : '—'], [r.country_note ? 'Search region' : 'Country', r.country || '—'],
      r.tunnel && ['Tunnel', r.tunnel], r.location && !r.tunnel && ['Location', r.location], r.vehicle && ['Vehicle', r.vehicle], r.category && ['Category', r.category],
      (r.types || []).length && ['Type', r.types.join(', ')], r.dead != null && ['Deaths reported', fmtN(r.dead)], r.injured != null && ['Injured reported', fmtN(r.injured)],
      ['Reports', fmtN((r.sources || []).length || 1)], r.last_update && ['Last update', ago(r.last_update)],
    ].filter(Boolean);
    const related = D.incidents.filter((o) => o.feed === r.feed && o.id !== r.id && o.country && o.country === r.country).slice(0, 6);
    main.innerHTML = `<div class="wrap">
      <p class="crumb"><a href="#/">Overview</a> / <a href="${f.page}">${esc(f.long)}</a></p>
      <div class="incident-head">${tagFeed(r.feed)}${r.submitted ? ' <span class="tag sub">Community report</span>' : ''}
        <h1>${esc(r.title)}</h1>${r.title_original ? `<p class="item-orig" style="margin-top:8px">Original: ${esc(r.title_original)}</p>` : ''}</div>
      <div class="facts">${facts.map(([l, v]) => `<div class="fact"><div class="l">${esc(l)}</div><div class="v">${esc(v)}</div></div>`).join('')}</div>
      <div class="incident-layout">
        <div>
          ${r.summary ? `<h2 style="font-size:var(--step-2);margin-bottom:8px">Summary</h2><p>${esc(r.summary)}</p>` : ''}
          ${safeUrl(r.image) ? `<p><img src="${esc(r.image)}" alt="Scene photo published with the report" style="border-radius:10px;max-height:420px" referrerpolicy="no-referrer"></p>` : ''}
          <h2 style="font-size:var(--step-2);margin:18px 0 8px">Discussion</h2>
          <p class="muted small">Share what responders can learn from this incident. No victim names, graphic images or speculation about blame.</p>
          <div class="discuss" id="discuss"></div>
        </div>
        <aside>
          <div class="panel"><h3>Original reports</h3><ul class="sources" style="padding-left:18px;margin:8px 0 0">
            ${(r.sources && r.sources.length ? r.sources : [{ title: r.title, url: r.url }]).map((s) => `<li>${safeUrl(s.url) ? `<a href="${esc(s.url)}" target="_blank" rel="noopener">${esc(s.title || s.url)}</a>` : esc(s.title)}<div class="o">${esc([s.outlet, s.lang && s.lang.toUpperCase(), s.published && fmtDay(parse(s.published))].filter(Boolean).join(' · '))}</div></li>`).join('')}
          </ul>${r.issue && safeUrl(r.issue) ? `<p class="small"><a href="${esc(r.issue)}" target="_blank" rel="noopener">See the community submission</a></p>` : ''}</div>
          ${related.length ? `<div class="panel" style="margin-top:16px"><h3>More from ${esc(r.country)}</h3><div class="list" style="margin-top:10px">${related.map((o) => itemHTML(o)).join('')}</div></div>` : ''}
          <p class="small muted" style="margin-top:14px">Gathered automatically by the ${esc(r.source_name || f.long)} scraper. Details can be wrong or change as reporting develops; confirm with the original source.</p>
        </aside>
      </div></div>`;
    discussion($('#discuss'), r.id);
  }

  function viewCommunity() {
    setTitle('Community');
    main.innerHTML = `<div class="wrap">
      <div class="section"><h1 style="font-size:var(--step-3)">Community</h1>
      <p class="muted" style="margin-top:10px">Talk through incidents with responders, instructors and tunnel operators from around the world. One free account covers the forum and the discussion on every incident page.</p></div>
      <div class="panel forum-cta"><div><h2 style="font-size:var(--step-2)">GIW Responder Forum</h2>
        <p class="muted" style="margin:8px 0 0">Create a free account with your email or Google, add your department and location, then start a discussion, ask a question or open a case review.</p></div>
        <div class="forum-btns"><a class="btn gold" href="${esc(forumUrl)}/signup" target="_blank" rel="noopener">Join the forum</a>
        <a class="btn" href="${esc(forumUrl)}/new-topic" target="_blank" rel="noopener">Ask a question</a>
        <a class="btn ghost" href="#/forum">Browse discussions</a>
        <a class="btn ghost" href="${esc(forumUrl)}/login" target="_blank" rel="noopener">Log in</a></div></div>
      <div class="grid-2" style="grid-template-columns:minmax(0,2fr) minmax(0,1fr);margin-top:24px">
        <div id="comm-forum"></div>
        <div class="panel"><h3>Ground rules</h3><ul class="small muted" style="padding-left:18px">
          <li>Keep it professional. These are real people's worst days.</li>
          <li>No names of victims, no graphic photos, no speculation about fault.</li>
          <li>Cite your source when you add facts.</li>
          <li>Share tactics and lessons, not criticism of individual crews.</li>
          <li>Moderators remove posts that break these rules.</li></ul>
          <p class="small"><a href="#/report">Report an incident the feeds missed</a></p></div>
      </div>
      <div class="grid-2" style="margin-top:24px">${Object.keys(FTOPICS).map((k) => `<div id="comm-${k}"></div>`).join('')}</div></div>`;
    forumPanel($('#comm-forum'), { per: 12, title: 'Latest forum discussions', hint: 'Latest threads from the GIW Responder Forum' });
    Object.entries(FTOPICS).forEach(([k, l]) => forumPanel($(`#comm-${k}`), { topic: k, per: 4, title: l }));
  }


  // ---------- forum embeds (Discourse topic lists shown inside the site)
  let FORUM = null;
  const loadForum = () => (FORUM ||= getJSON('data/forum.json').catch(() => ({ categories: {} })));
  window.addEventListener('message', (e) => {
    if (!forumUrl || !e.origin || forumUrl.indexOf(e.origin) !== 0) return;
    const d = e.data; if (!d || d.type !== 'discourse-resize' || !d.height) return; const f = d.embedId ? document.getElementById(d.embedId) : [...document.querySelectorAll('.discourse-comments-frame')].find((x) => x.contentWindow === e.source); if (f) f.style.height = d.height + 'px';
  });
  function forumPanel(el, { topic = '', per = 6, title = 'From the forum', hint = '', create = true } = {}) {
    if (!el || !forumUrl) { if (el) el.remove(); return; }
    loadForum().then((meta) => {
      const cat = topic ? (meta.categories || {})[topic] : null;
      const browse = `#/forum${topic && cat ? '/' + topic : ''}`;
      const head = `<div class="section-head" style="margin-bottom:8px"><div><h3>${esc(title)}</h3>${hint || cat ? `<p class="small">${esc(hint || cat.name)}</p>` : ''}</div>
          <div class="forum-btns"><a class="btn gold" href="${esc(forumUrl)}/new-topic${cat ? `?category=${encodeURIComponent(cat.slug)}` : ''}" target="_blank" rel="noopener">Start a discussion</a><a class="btn ghost" href="${esc(browse)}">Browse all</a></div></div>`;
      const foot = `<p class="small muted" style="margin:10px 0 0">Reading is open to everyone. Posting needs a free forum account (email or Google).</p>`;
      if (meta.embed_ok) {
        const id = 'de-' + Math.random().toString(36).slice(2, 10);
        const q = new URLSearchParams({ discourse_embed_id: id, per_page: String(per), template: 'complete' });
        if (cat) q.set('category', String(cat.id));
        if (create) q.set('allow_create', 'true');
        el.innerHTML = `<div class="panel forum-embed">${head}<iframe id="${id}" class="forum-frame" title="${esc(title)}" src="${esc(forumUrl)}/embed/topics?${q}" loading="lazy" scrolling="no"></iframe>${foot}</div>`;
        return;
      }
      const list = ((cat ? cat.topics : meta.latest) || []).filter((t) => safeUrl(t.url)).slice(0, per);
      const rows = list.length ? `<ul class="forum-list">${list.map((t) => `<li><a href="#/forum/t/${esc(String(t.url).split('/').pop())}"><span class="ft-title">${t.pinned ? '<span class="tag k">Pinned</span> ' : ''}${esc(t.title)}</span>
          ${t.excerpt ? `<span class="ft-ex">${esc(t.excerpt)}</span>` : ''}
          <span class="ft-meta">${!cat && t.category ? `<span>${esc(t.category)}</span>` : ''}<span>${plural(t.replies || 0, 'reply')}</span>${t.last ? `<span>active ${esc(ago(t.last))}</span>` : ''}</span></a></li>`).join('')}</ul>`
        : `<div class="empty" style="padding:18px">No discussions here yet. Be the first: start one and other responders can weigh in.</div>`;
      el.innerHTML = `<div class="panel forum-embed">${head}${rows}${foot}</div>`;
    });
  }

  // ---------- in-site forum reader (via /api/forum, a Cloudflare function that proxies the public forum)
  const FTOPICS = { extrication: 'Vehicle extrication', tunnel: 'Tunnel emergencies', ev: 'EV & lithium-ion', training: 'Training & drills' };
  const forumApi = (path) => getJSON('api/forum/' + path);
  const avatar = (tpl, size = 48) => tpl ? (tpl.startsWith('http') ? '' : forumUrl) + tpl.replace('{size}', size) : '';
  function cleanCooked(html) {
    const doc = new DOMParser().parseFromString(`<div>${html}</div>`, 'text/html');
    doc.querySelectorAll('script,style,iframe,object,embed,form,input,button,link,meta').forEach((n) => n.remove());
    doc.querySelectorAll('*').forEach((n) => {
      [...n.attributes].forEach((a) => { if (/^on/i.test(a.name) || (/^(href|src)$/i.test(a.name) && /^\s*javascript:/i.test(a.value))) n.removeAttribute(a.name); });
      for (const at of ['href', 'src']) { const v = n.getAttribute(at); if (v && v.startsWith('/') && !v.startsWith('//')) n.setAttribute(at, forumUrl + v); }
      if (n.tagName === 'A') {
        const m = (n.getAttribute('href') || '').match(/discourse\.group\/t\/[^/]+\/(\d+)/);
        if (m) { n.setAttribute('href', `#/forum/t/${m[1]}`); n.removeAttribute('target'); }
        else { n.setAttribute('target', '_blank'); n.setAttribute('rel', 'noopener nofollow'); }
      }
      if (n.tagName === 'IMG') { n.setAttribute('loading', 'lazy'); n.setAttribute('referrerpolicy', 'no-referrer'); }
    });
    return doc.body.firstChild.innerHTML;
  }
  function viewForum(topic) {
    if (!FTOPICS[topic]) topic = '';
    setTitle(topic ? `Forum: ${FTOPICS[topic]}` : 'Forum');
    const tabs = [['', 'All discussions'], ...Object.entries(FTOPICS)];
    main.innerHTML = `<div class="wrap"><div class="section" style="padding-bottom:16px"><div class="section-head"><div><h1 style="font-size:var(--step-3)">GIW Responder Forum</h1>
        <p>Case reviews, tactics, equipment and training talk from responders worldwide. Read here; posting uses a free forum account.</p></div>
        <div class="forum-btns"><a class="btn gold" href="${esc(forumUrl)}/new-topic" target="_blank" rel="noopener">Start a discussion</a><a class="btn ghost" href="${esc(forumUrl)}/signup" target="_blank" rel="noopener">Join the forum</a></div></div>
      <div class="tabs" role="tablist">${tabs.map(([k, l]) => `<a class="tab" role="tab" href="#/forum${k ? '/' + k : ''}" aria-selected="${k === topic}" ${k ? `style="--tc:${(FEEDS[k] || { color: '#2f8f73' }).color}"` : ''}>${esc(l)}</a>`).join('')}</div></div>
      <div class="panel" id="forum-list"><div class="loading" style="padding:40px">Loading discussions…</div></div></div>`;
    loadForum().then((meta) => {
      const cat = topic ? (meta.categories || {})[topic] : null;
      const path = cat ? `c/${cat.slug}/${cat.id}/l/latest.json` : 'latest.json';
      const names = {}; Object.values(meta.categories || {}).forEach((c) => { names[c.id] = c.name; });
      const render = (rows) => {
        $('#forum-list').innerHTML = rows.length ? `<ul class="forum-list big">${rows.map((t) => `<li><a href="#/forum/t/${t.id}">
            <span class="ft-title">${t.pinned ? '<span class="tag k">Pinned</span> ' : ''}${esc(t.title)}</span>${t.excerpt ? `<span class="ft-ex">${esc(t.excerpt)}</span>` : ''}
            <span class="ft-meta">${t.category ? `<span>${esc(t.category)}</span>` : ''}<span>${plural(t.replies || 0, 'reply')}</span><span>${plural(t.views || 0, 'view')}</span>${t.last ? `<span>active ${esc(ago(t.last))}</span>` : ''}</span></a></li>`).join('')}</ul>`
          : `<div class="empty">No discussions here yet. <a href="${esc(forumUrl)}/new-topic${cat ? `?category=${encodeURIComponent(cat.slug)}` : ''}" target="_blank" rel="noopener">Start the first one</a>.</div>`;
      };
      forumApi(path).then((d) => render((d.topic_list?.topics || []).map((t) => ({ id: t.id, title: t.title.replace(/\s*:[a-z_]+:/g, ''), pinned: t.pinned, replies: t.reply_count, views: t.views, last: t.last_posted_at,
          category: cat ? '' : (names[t.category_id] || ''), excerpt: (t.excerpt || '').replace(/&hellip;/g, '…').replace(/:[a-z_]+:/g, '').replace(/<[^>]+>/g, '').slice(0, 200) }))))
        .catch(() => render(((cat ? cat.topics : meta.latest) || []).map((t) => ({ ...t, id: String(t.url).split('/').pop() }))));
    });
  }
  function viewForumTopic(id, asArticle) {
    setTitle(asArticle ? 'Articles' : 'Forum');
    id = String(id || '').replace(/\D/g, '');
    const ext = `${forumUrl}/t/${id}`;
    main.innerHTML = `<div class="wrap"><p class="crumb" style="margin-top:24px"><a href="${asArticle ? '#/articles">Articles' : '#/forum">Forum'}</a></p><div id="ft" class="section" style="padding-top:8px"><div class="loading" style="padding:40px">Loading…</div></div></div>`;
    Promise.all([forumApi(`t/${id}.json`), loadForum()]).then(([t, meta]) => {
      setTitle(t.title);
      const posts = t.post_stream?.posts || [];
      const art = (meta.categories || {}).articles;
      if (art && t.category_id === art.id && posts.length) {
        if (!asArticle) { history.replaceState(null, '', `#/articles/${id}`); const c = $('.crumb'); if (c) c.innerHTML = '<a href="#/articles">Articles</a>'; }
        const [p, ...replies] = posts;
        const n = Math.max(0, (t.posts_count || posts.length) - 1);
        $('#ft').innerHTML = `<article class="article"><h1>${esc(t.title.replace(/\s*:[a-z_]+:/g, ''))}</h1>
          <p class="article-by"><img src="${esc(avatar(p.avatar_template))}" alt="" width="36" height="36" referrerpolicy="no-referrer"><span><b>${esc(p.name || p.username)}</b><br><span class="muted small">${esc(fmtDay(new Date(p.created_at)))} · ${plural(t.views || 0, 'view')}</span></span></p>
          <div class="fpost-body article-body">${cleanCooked(p.cooked || '')}</div></article>
          <div class="panel fpost-reply article-cta"><div><h3>What's your take?</h3><p class="small muted" style="margin:4px 0 0">Share how your department handles this. Commenting uses your free forum account (email or Google); the reply box opens in a new tab so you keep your place here.</p></div>
            <a class="btn gold" href="${esc(ext)}" target="_blank" rel="noopener">Comment</a></div>
          <h2 class="article-disc">Discussion <span class="muted">(${n})</span></h2>
          ${replies.length ? `<div class="forum-posts">${replies.map((r) => `<article class="panel fpost">
            <header><img src="${esc(avatar(r.avatar_template))}" alt="" width="40" height="40" referrerpolicy="no-referrer"><div><b>${esc(r.name || r.username)}</b> <span class="muted small">@${esc(r.username)}</span><div class="muted small">${esc(ago(r.created_at))}</div></div></header>
            <div class="fpost-body">${cleanCooked(r.cooked || '')}</div></article>`).join('')}</div>
            ${n > replies.length ? `<p class="small muted">Showing the first ${replies.length} comments. <a href="${esc(ext)}" target="_blank" rel="noopener">Read the rest on the forum</a>.</p>` : ''}`
          : '<p class="muted" style="margin:12px 0 24px">No comments yet. Start the conversation.</p>'}`;
        return;
      }
      $('#ft').innerHTML = `<h1 style="font-size:var(--step-3)">${esc(t.title.replace(/\s*:[a-z_]+:/g, ''))}</h1>
        <p class="small muted" style="margin-top:6px">${plural(t.posts_count || posts.length, 'post')} · ${plural(t.views || 0, 'view')} · started ${esc(ago(t.created_at))}</p>
        <div class="forum-posts">${posts.map((p) => `<article class="panel fpost">
          <header><img src="${esc(avatar(p.avatar_template))}" alt="" width="40" height="40" referrerpolicy="no-referrer"><div><b>${esc(p.name || p.username)}</b> <span class="muted small">@${esc(p.username)}</span><div class="muted small">${esc(ago(p.created_at))}</div></div></header>
          <div class="fpost-body">${cleanCooked(p.cooked || '')}</div></article>`).join('')}</div>
        ${(t.posts_count || 0) > posts.length ? `<p class="small muted">Showing the first ${posts.length} posts. <a href="${esc(ext)}" target="_blank" rel="noopener">Read the rest on the forum</a>.</p>` : ''}
        <div class="panel fpost-reply"><div><h3>Join the discussion</h3><p class="small muted" style="margin:4px 0 0">Replying uses your free forum account (email or Google). The reply box opens in a new tab so you keep your place here.</p></div>
          <a class="btn gold" href="${esc(ext)}" target="_blank" rel="noopener">Reply</a></div>`;
    }).catch(() => {
      $('#ft').innerHTML = `<div class="empty">This discussion couldn't be loaded here. <a href="${esc(ext)}" target="_blank" rel="noopener">Open it on the forum</a>.</div>`;
    });
  }

  // ---------- articles (topics in the forum's Articles category; replies are the discussion)
  const fullUrl = (u) => (u && u.startsWith('/') && !u.startsWith('//') ? forumUrl + u : u || '');
  const isAboutTopic = (t, cat) => t.id === cat.about_id || /^about the .+ category$/i.test(t.title || '');
  function postSummary(cooked) {
    const doc = new DOMParser().parseFromString(`<div>${cooked || ''}</div>`, 'text/html');
    const img = [...doc.querySelectorAll('img')].find((i) => !/emoji|avatar|site-icon/.test(i.className) && !i.closest('.onebox-avatar'));
    doc.querySelectorAll('aside, img, .lightbox-wrapper .meta').forEach((n) => n.remove());
    // summary = real paragraphs only: skip image captions and italic one-liners (subtitles)
    const paras = [...doc.querySelectorAll('p')].map((q) => {
      const t = (q.textContent || '').replace(/\s+/g, ' ').trim();
      const em = [...q.querySelectorAll('em, i')].map((e) => e.textContent).join('').replace(/\s+/g, ' ').trim();
      return t && em.length < t.length * 0.8 ? t : '';
    }).filter(Boolean);
    const txt = (paras.join(' ') || doc.body.textContent || '').replace(/\s+/g, ' ').trim();
    return { image: img ? fullUrl(img.getAttribute('src')) : '', excerpt: txt.length > 280 ? txt.slice(0, 280).replace(/\s\S*$/, '') + '…' : txt };
  }
  function loadArticles(n) {
    return loadForum().then((meta) => {
      const cat = (meta.categories || {}).articles;
      if (!cat) return { cat: null, rows: [] };
      const snap = () => ({ cat, rows: (cat.topics || []).slice(0, n) });
      return forumApi(`c/${cat.slug}/${cat.id}/l/latest.json`).then((d) => {
        const list = (d.topic_list?.topics || []).filter((t) => !isAboutTopic(t, cat))
          .sort((a, b) => (b.created_at || '').localeCompare(a.created_at || '')).slice(0, n);
        return Promise.all(list.map((t) => forumApi(`t/${t.id}.json`).then((full) => {
          const p = full.post_stream?.posts?.[0] || {};
          const sum = postSummary(p.cooked);
          return { id: t.id, title: t.title.replace(/\s*:[a-z_]+:/g, ''), created: t.created_at, last: t.last_posted_at, replies: t.reply_count || 0, views: t.views || 0,
            author: p.name || p.username || '', image: fullUrl(t.image_url) || sum.image, excerpt: sum.excerpt };
        }).catch(() => ({ id: t.id, title: t.title, created: t.created_at, last: t.last_posted_at, replies: t.reply_count || 0, views: t.views || 0, author: '', image: fullUrl(t.image_url), excerpt: '' }))))
          .then((rows) => ({ cat, rows }));
      }).catch(snap);
    });
  }
  function articleCard(a, feature) {
    const img = safeUrl(a.image);
    return `<a class="acard${feature ? ' feature' : ''}" href="#/articles/${esc(String(a.id))}">
      ${img ? `<span class="acard-img"><img src="${esc(img)}" alt="" loading="lazy" referrerpolicy="no-referrer"></span>` : ''}
      <span class="acard-body"><span class="acard-title">${esc(a.title)}</span>
      ${a.excerpt ? `<span class="acard-ex">${esc(a.excerpt)}</span>` : ''}
      <span class="acard-meta">${a.author ? `<span>By ${esc(a.author)}</span>` : ''}${a.created ? `<span>${esc(fmtDay(new Date(a.created)))}</span>` : ''}
        <span class="acard-talk">${a.replies ? `${plural(a.replies, 'reply')} · join the discussion` : 'Be the first to comment'}</span></span></span></a>`;
  }
  function articlesBlock(el, { n = 3, home = false } = {}) {
    if (!el || !forumUrl) return;
    loadArticles(n).then(({ rows }) => {
      if (!rows.length) return;
      if (home) { const sec = $('#home-articles-sec'); if (sec) sec.hidden = false; }
      el.innerHTML = `<div class="section-head"><div><h2>Articles &amp; discussion</h2><p>Lessons learned, tactics and questions for the responder community. Read, then tell us how your department handles it.</p></div>
          <div class="forum-btns"><a class="btn ghost" href="#/articles">All articles</a></div></div>
        <div class="articles">${rows.map((a, i) => articleCard(a, home && i === 0)).join('')}</div>`;
    });
  }
  // newest article, featured in the hero; drawn from the hourly snapshot first so it shows instantly
  function heroArticle(el) {
    if (!el || !forumUrl) return;
    const draw = (a) => {
      if (!a || !el.isConnected) return;
      const img = safeUrl(a.image);
      el.innerHTML = `<a class="hero-article" href="#/articles/${esc(String(a.id))}">
        ${img ? `<span class="ha-img"><img src="${esc(img)}" alt="" referrerpolicy="no-referrer"></span>` : ''}
        <span class="ha-body"><span class="ha-kicker">New article</span><span class="ha-title">${esc(a.title)}</span>
        ${a.excerpt ? `<span class="ha-ex">${esc(a.excerpt)}</span>` : ''}
        <span class="ha-meta">${a.replies ? plural(a.replies, 'reply') : 'Be the first to comment'} &middot; Read &amp; discuss &rarr;</span></span></a>`;
    };
    loadForum().then((meta) => {
      const snap = ((meta.categories || {}).articles || {}).topics || [];
      if (snap[0]) draw(snap[0]);
      loadArticles(1).then(({ rows }) => { if (rows[0]) draw(rows[0]); });
    });
  }
  function viewArticles() {
    setTitle('Articles');
    main.innerHTML = `<div class="wrap"><div class="section" style="padding-bottom:12px"><h1 style="font-size:var(--step-3)">Articles &amp; discussion</h1>
      <p class="muted" style="margin-top:10px">Lessons learned, tactics, equipment and open questions for extrication, tunnel and EV responders. Every article has its own discussion: reading is open to all, commenting needs a free forum account (email or Google).</p></div>
      <div id="art-list"><div class="loading" style="padding:40px">Loading articles…</div></div></div>`;
    loadArticles(30).then(({ rows }) => {
      $('#art-list').innerHTML = rows.length ? `<div class="articles">${rows.map((a, i) => articleCard(a, i === 0)).join('')}</div>`
        : '<div class="empty">The first articles are on their way. In the meantime, <a href="#/forum">see what responders are discussing on the forum</a>.</div>';
    });
  }

  // ---------- email sign-up
  const nlUser = (CFG.newsletter && /^[A-Za-z0-9_-]+$/.test(CFG.newsletter.username || '')) ? CFG.newsletter.username : null;
  const nlAction = nlUser ? `https://buttondown.com/api/emails/embed-subscribe/${nlUser}` : null;
  function signupForm(id, compact) {
    if (!nlAction) return `<p class="small muted">Email sign-up is being set up. Check back soon, or follow the <a href="digest.xml">daily digest RSS feed</a>.</p>`;
    return `<form class="nl-form${compact ? ' compact' : ''}" action="${nlAction}" method="post" target="nl-${id}" data-nl>
      <label class="sr" for="nl-email-${id}">Email address</label>
      <input id="nl-email-${id}" type="email" name="email" required autocomplete="email" placeholder="you@department.org">
      <input type="hidden" name="embed" value="1"><input type="hidden" name="tag" value="site-${id}">
      <button class="btn gold" type="submit">Get the daily email</button>
      <iframe name="nl-${id}" title="" hidden></iframe>
      <p class="nl-msg small" role="status" aria-live="polite"></p></form>`;
  }
  function wireSignup(root) {
    (root || document).querySelectorAll('form[data-nl]').forEach((f) => {
      if (f.dataset.wired) return; f.dataset.wired = '1';
      f.addEventListener('submit', () => {
        const msg = f.querySelector('.nl-msg');
        setTimeout(() => { msg.textContent = 'Almost done: check your inbox and click the confirmation link.'; f.querySelector('input[type=email]').value = ''; }, 600);
        if (window.gtag) window.gtag('event', 'sign_up', { method: 'newsletter', form: f.querySelector('[name=tag]').value });
      });
    });
  }
  function viewSubscribe() {
    setTitle('Daily email');
    main.innerHTML = `<section class="feed-hero tr"><div class="wrap feed-hero-in">
        <svg class="icon" viewBox="0 0 64 64" fill="none" stroke="currentColor" stroke-width="3" aria-hidden="true"><rect x="6" y="14" width="52" height="36" rx="4"/><path d="m8 17 24 18 24-18"/></svg>
        <div><p class="kicker">Daily email</p><h1>The world's incidents, in your inbox every morning</h1>
        <p>One email a day at about 6 AM Eastern: the new vehicle extrication, tunnel and EV/lithium-ion incidents from the last 24 hours, the most significant first, plus new training articles. Free, no ads, unsubscribe with one click.</p>
        <div style="margin-top:18px;max-width:560px">${signupForm('subscribe')}</div></div>
      </div></section>
      <div class="wrap"><div class="grid-2 section">
        <div class="panel"><h3>What's in it</h3><ul class="res-list" style="margin-top:10px">
          <li><b>Vehicle extrication (GVEI)</b><span>Collisions with entrapment worldwide, with location and outcome</span></li>
          <li><b>Tunnel fires and accidents</b><span>Road and rail tunnel fires, crashes, hazmat and collapses</span></li>
          <li><b>EV and lithium-ion</b><span>EV, bus, e-bike and battery storage fires and crashes</span></li>
          <li><b>New training articles</b><span>Tactics, research and lessons learned from the trade press</span></li></ul>
          <p class="small muted" style="margin-top:12px">Every headline links to the incident page with its original sources and a discussion thread. Your address is used only for this email and is never sold or shared.</p></div>
        <div class="panel"><h3>Recent digests</h3><div id="digest-list" style="margin-top:10px"><p class="small muted">Loading…</p></div>
          <p class="small muted" style="margin-top:12px">Prefer a feed reader? <a href="digest.xml">Daily digest RSS</a></p></div>
      </div></div>`;
    wireSignup(main);
    getJSON('data/digests.json').then((list) => {
      $('#digest-list').innerHTML = list.length ? `<ul class="res-list">${list.slice(0, 10).map((d) => `<li><a href="${esc(d.url)}" target="_blank" rel="noopener">${esc(new Date(d.day + 'T12:00:00').toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric' }))}</a><span>${fmtN(d.total)} incidents: ${fmtN(d.counts.extrication)} extrication, ${fmtN(d.counts.tunnel)} tunnel, ${fmtN(d.counts.ev)} EV/battery${d.articles ? `, ${d.articles} training articles` : ''}</span></li>`).join('')}</ul>` : '<p class="small muted">The first digest goes out tomorrow morning.</p>';
    }).catch(() => { $('#digest-list').innerHTML = '<p class="small muted">The first digest goes out tomorrow morning.</p>'; });
  }

  // ---------- training
  const TOPIC_FEED = { extrication: 'extrication', tunnel: 'tunnel', ev: 'ev' };
  const TOPIC_LABEL = { extrication: 'Extrication & vehicle rescue', tunnel: 'Tunnel firefighting', ev: 'EV & lithium-ion' };
  let TRAINING = null;
  function loadTraining() {
    if (!TRAINING) TRAINING = Promise.all([getJSON('data/training.json'), getJSON('data/training-library.json').catch(() => ({}))]);
    return TRAINING;
  }
  function articleDate(s) {
    if (!s) return '';
    const d = new Date(s), days = (Date.now() - d) / 864e5;
    return days < 30 ? ago(s) : d.toLocaleDateString('en-US', { month: 'short', year: 'numeric' });
  }
  function articleHTML(a) {
    const f = FEEDS[TOPIC_FEED[a.topics[0]]] || FEEDS.extrication;
    const img = safeUrl(a.image) ? `<img class="item-img" src="${esc(a.image)}" alt="" loading="lazy" referrerpolicy="no-referrer">` : '';
    return `<a class="item" href="${esc(safeUrl(a.url) || '#')}" target="_blank" rel="noopener" data-out="${esc(a.source)}">
      <span class="item-bar" style="background:${f.color}"></span>
      <span class="item-body">
        <span class="item-meta">${a.topics.map((t) => tagFeed(TOPIC_FEED[t])).join('')}<span><b>${esc(a.source)}</b></span><span>${esc(articleDate(a.date))}</span></span>
        <span class="item-title" style="display:block">${esc(a.title)}</span>
        ${a.summary ? `<span class="item-sum">${esc(a.summary)}</span>` : ''}
      </span>
      <span class="item-side">${img}<span class="ext">Read at source &#8599;</span></span>
    </a>`;
  }
  function libraryHTML(lib, topics) {
    return topics.map((t) => {
      const items = (lib[t] || []).filter((x) => safeUrl(x.url));
      if (!items.length) return '';
      return `<div class="panel lib" style="border-top:4px solid ${FEEDS[TOPIC_FEED[t]].color}"><h3>${esc(TOPIC_LABEL[t])}</h3>
        <p class="hint">Essential reading</p>
        <ul class="lib-list">${items.map((x) => `<li><a href="${esc(x.url)}" target="_blank" rel="noopener">${esc(x.title)}</a>
          <span class="lib-meta">${esc(x.source)}${x.year ? ' · ' + esc(x.year) : ''}${x.type ? ` · <span class="tag k">${esc(x.type)}</span>` : ''}</span>
          ${x.note ? `<span class="lib-note">${esc(x.note)}</span>` : ''}</li>`).join('')}</ul></div>`;
    }).join('');
  }
  function viewTraining(topic) {
    if (!TOPIC_FEED[topic]) topic = '';
    setTitle(topic ? `Training: ${TOPIC_LABEL[topic]}` : 'Training');
    const tabs = [['', 'All topics'], ...Object.entries(TOPIC_LABEL)];
    main.innerHTML = `<section class="feed-hero tr"><div class="wrap feed-hero-in">
        <svg class="icon" viewBox="0 0 64 64" fill="none" stroke="currentColor" stroke-width="3" aria-hidden="true"><path d="M8 14h20a6 6 0 0 1 6 6v32a5 5 0 0 0-5-5H8z"/><path d="M56 14H36a6 6 0 0 0-6 6v32a5 5 0 0 1 5-5h21z"/><path d="M14 24h12M14 32h12M38 24h12M38 32h12"/></svg>
        <div><p class="kicker">Training resources</p><h1>Learn from what others have written</h1>
        <p>Articles, research and guidance on vehicle extrication and rescue, tunnel firefighting, and electric vehicle and lithium-ion battery incidents, gathered from fire service trade press, research institutes and news worldwide. New articles are added automatically every hour; the essential reading is picked by hand.</p></div>
      </div></section>
      <div class="wrap">
        <div class="tabs" role="tablist" aria-label="Training topic">${tabs.map(([k, l]) => `<a class="tab" role="tab" href="#/training${k ? '/' + k : ''}" aria-selected="${k === topic}" ${k ? `style="--tc:${FEEDS[TOPIC_FEED[k]].color}"` : ''}>${esc(l)}<span class="tab-n" data-n="${k}"></span></a>`).join('')}</div>
        <div class="train-grid">
          <div><div class="section-head" style="margin:22px 0 10px"><div><h2 style="font-size:var(--step-2)">Latest articles</h2><p class="small">Summaries are short excerpts; each link opens the full article at its publisher.</p></div></div>
            <div id="train-list"><div class="loading">Loading articles…</div></div></div>
          <aside class="train-side" id="train-side"></aside>
        </div>
      </div>`;
    loadTraining().then(([data, lib]) => {
      const arts = (data.articles || []).filter((a) => !topic || a.topics.includes(topic));
      main.querySelectorAll('[data-n]').forEach((s) => { const k = s.dataset.n; const n = k ? (data.articles || []).filter((a) => a.topics.includes(k)).length : (data.articles || []).length; s.textContent = n; });
      $('#train-side').innerHTML = `<div class="panel nl-panel"><h3>Get the daily email</h3><p class="small muted" style="margin:6px 0 12px">New incidents and training articles every morning.</p>${signupForm('training', true)}</div>
        ${libraryHTML(lib, topic ? [topic] : ['extrication', 'tunnel', 'ev'])}
        <div class="panel"><h3>Suggest an article</h3><p class="small muted" style="margin:6px 0 12px">Wrote something, or found a report, SOG, case study or research paper other responders should read? Send the link.</p>
        <a class="btn" href="#/about/contact">Send a link</a></div>
        <div class="panel"><h3>More</h3><ul class="res-list" style="margin-top:8px">
          <li><a href="#/resources">Resources</a><span>Standards, research institutes, ERGs and free courses</span></li>
          ${forumUrl ? `<li><a href="${esc(forumUrl)}" target="_blank" rel="noopener">Forum</a><span>Training and drills discussion</span></li>` : ''}
          <li><a href="#/community">Community</a><span>Lesson plans, evolutions, props and drill ideas</span></li></ul></div>`;
      wireSignup($('#train-side'));
      const tf = document.createElement('div'); $('#train-side').prepend(tf);
      forumPanel(tf, { topic: 'training', per: 4, title: 'Training talk', hint: 'Lesson plans, evolutions and drill ideas from the forum' });
      const el = $('#train-list');
      const st = { q: '', src: '', days: 0, n: 20 };
      const sources = [...new Set(arts.map((a) => a.source))].sort((a, b) => a.localeCompare(b));
      el.innerHTML = `<div class="toolbar">
          <label>Search<input type="search" data-q placeholder="Tool, tactic, tunnel, battery, author…"></label>
          <label>Source<select data-src><option value="">All sources</option>${sources.map((s) => `<option>${esc(s)}</option>`).join('')}</select></label>
          <label>Published<select data-days><option value="0">Any time</option><option value="30">Last 30 days</option><option value="365">Last 12 months</option><option value="1825">Last 5 years</option></select></label>
        </div><p class="small muted" data-count aria-live="polite"></p><div class="list" data-list></div>
        <div class="more"><button class="btn ghost" data-more hidden>Show more</button></div>`;
      const sel = (s) => el.querySelector(s);
      function draw() {
        const q = st.q.toLowerCase(), cut = st.days ? Date.now() - st.days * 864e5 : 0;
        const out = arts.filter((a) => (!st.src || a.source === st.src) && (!cut || new Date(a.date) >= cut)
          && (!q || `${a.title} ${a.summary || ''} ${a.source}`.toLowerCase().includes(q)));
        sel('[data-count]').textContent = `${plural(out.length, 'article')}${out.length > st.n ? `, showing the newest ${st.n}` : ''}${data.generated ? ` · updated ${ago(data.generated)}` : ''}`;
        sel('[data-list]').innerHTML = out.length ? out.slice(0, st.n).map(articleHTML).join('') : `<div class="empty">No articles match. Clear the search or pick another source.</div>`;
        sel('[data-more]').hidden = out.length <= st.n;
      }
      let t;
      sel('[data-q]').addEventListener('input', (e) => { clearTimeout(t); t = setTimeout(() => { st.q = e.target.value.trim(); st.n = 20; draw(); }, 150); });
      sel('[data-src]').addEventListener('change', (e) => { st.src = e.target.value; st.n = 20; draw(); });
      sel('[data-days]').addEventListener('change', (e) => { st.days = Number(e.target.value); st.n = 20; draw(); });
      sel('[data-more]').addEventListener('click', () => { st.n += 20; draw(); });
      el.addEventListener('click', (e) => { const a = e.target.closest('a[data-out]'); if (a && window.gtag) window.gtag('event', 'training_article_click', { source: a.dataset.out, topic: topic || 'all' }); });
      draw();
    }).catch((e) => { $('#train-list').innerHTML = `<div class="empty">Training articles could not load (${esc(e.message)}). Try again in a minute.</div>`; });
  }

  function viewResources() {
    setTitle('Resources');
    const group = (title, items) => `<div class="panel"><h3>${esc(title)}</h3><ul class="res-list" style="margin-top:10px">${items.map(([n, u, d]) => `<li><a href="${esc(u)}" target="_blank" rel="noopener">${esc(n)}</a><span>${esc(d)}</span></li>`).join('')}</ul></div>`;
    main.innerHTML = `<div class="wrap"><div class="section"><h1 style="font-size:var(--step-3)">Resources</h1>
      <p class="muted" style="margin-top:10px">Standards bodies, research, training and response guides for tunnel, EV and lithium-ion, and vehicle extrication incidents. Know a resource that belongs here? <a href="#/about/contact">Let us know</a>. For articles and research to read, see <a href="#/training">Training</a>.</p></div>
      <div class="grid-3">
        ${group('Standards & codes', [
          ['NFPA', 'https://www.nfpa.org/', 'Codes and standards including NFPA 1006, 1670, 502 (road tunnels), 855 (ESS) and the upcoming 1701 EV firefighting guide'],
          ['SAE International', 'https://www.sae.org/', 'Publisher of J2990, the recommended practice for hybrid and EV first and second responders'],
          ['The Pro Board', 'https://theproboard.org/', 'Accreditation for fire service professional qualifications certification'],
          ['IFSTA', 'https://www.ifsta.org/', 'Fire service training manuals and curriculum aligned to NFPA professional qualifications'],
        ])}
        ${group('Research', [
          ['UL FSRI (Fire Safety Research Institute)', 'https://fsri.org/', 'Fire dynamics, tactics and lithium-ion battery research with the fire service'],
          ['FSRI Fire Safety Academy', 'https://training.fsri.org/', 'Free, research-based online courses on fire dynamics, tactics and live-fire training'],
          ['U.S. Fire Administration', 'https://www.usfa.fema.gov/', 'National fire data, research reports and the USFA EV fire/rescue operations guide'],
          ['TEEX EV/ESS current practices', 'https://teex.org/ev-ess-current-practices/', 'Texas A&M summit findings and no-cost EV/ESS first responder training'],
        ])}
        ${group('EV & lithium-ion', [
          ['Energy Security Agency (ESA)', 'https://www.energysecurityagency.com/', 'EV and alt-fuel response training, risk guidance for responders and towing, plus a large library of manufacturer ERGs'],
          ['NHTSA Emergency Response Guides', 'https://www.nhtsa.gov/emergency-response-guides', 'Official home of manufacturer ERGs and rescue sheets for BEV, HEV, PHEV and FCEV, by make and model'],
          ['NFPA alternative fuel vehicle training', 'https://www.nfpa.org/for-professionals/training-for-me/alternative-fuel-vehicles-training', 'Online EV and alternative fuel vehicle courses for emergency responders'],
          ['DOE AFDC: EV training for responders', 'https://afdc.energy.gov/vehicles/electric_responders.html', 'U.S. DOE index of EV safety training and guides for first and second responders'],
          ['NVFC Virtual Classroom', 'https://virtualclassroom.nvfc.org/', 'Free courses including Electric Vehicle Safety: An Awareness Level Training'],
          ['EV FireSafe', 'https://www.evfiresafe.com/', 'EV battery fire incident data and responder guidance'],
        ])}
        ${group('Vehicle extrication & roadway', [
          ['Responder Safety Learning Network', 'https://learning.respondersafety.com/', 'Free roadway safety modules and the National TIM Training Certificate'],
          ['FHWA Traffic Incident Management training', 'https://ops.fhwa.dot.gov/tim/training/', 'National TIM Responder Training program and instructor resources'],
          ['Euro NCAP', 'https://www.euroncap.com/', 'Rescue sheets and the Euro Rescue app for airbag, reinforcement and HV component locations'],
          ['Moditech Crash Recovery System', 'https://www.moditech.com/', 'Vehicle-specific extrication and HV disconnect data used by rescue teams'],
          ['WreckMaster', 'https://www.wreckmaster.com/', 'Towing and recovery training and certification'],
          ['GVEI on this site', '#/extrication', 'Live feed of extrication incidents worldwide with discussion threads'],
        ])}
        ${group('Tunnel safety', [
          ['CTIF', 'https://ctif.org/', 'International Association of Fire and Rescue Services, home of the Tunnel Fires working group'],
          ['PIARC Road Tunnels Manual', 'https://tunnelsmanual.piarc.org/', 'World Road Association guidance on tunnel design, operation and lessons from past fires'],
          ['FHWA tunnel safety scan', 'https://international.fhwa.dot.gov/uts/uts_eu06_02.cfm', 'US review of European tunnel safety practice'],
          ['Tunnel incidents on this site', '#/tunnel', 'Live worldwide log of tunnel fires and crashes, plus major incidents since 1949'],
        ])}
        ${group('Training & incident management', [
          ['National Fire Academy', 'https://www.usfa.fema.gov/nfa/', 'Free FEMA/USFA courses for fire officers, on campus in Emmitsburg, off campus and online'],
          ['FEMA EMI independent study', 'https://training.fema.gov/is/', 'Free ICS and NIMS courses (IS-100, 200, 700, 800 and more)'],
          ['IAFC', 'https://www.iafc.org/', 'International Association of Fire Chiefs: leadership, hazmat and lithium-ion resources'],
          ['NVFC', 'https://www.nvfc.org/', 'National Volunteer Fire Council: training, safety and resources for volunteer departments'],
        ])}
      </div>
      <div class="section"><div class="panel"><h3>Where the numbers come from</h3><p class="muted small">Everything on this site comes from published reports. Coverage is strongest where local news and fire services publish online, so counts show where incidents are reported, not exact national rates. See <a href="#/data">Data</a> for how incidents are gathered and grouped.</p></div></div>
    </div>`;
    main.querySelectorAll('a[href^="#/"]').forEach((a) => a.removeAttribute('target'));
  }

  function viewData() {
    setTitle('Data');
    const M = D.meta || { sources: [] };
    main.innerHTML = `<div class="wrap"><div class="section"><h1 style="font-size:var(--step-3)">How the data gets here</h1>
      <p class="muted" style="margin-top:10px">Three open-source scrapers search news and fire service releases worldwide. Every hour this site pulls what they found, merges it into one archive and rebuilds these pages. Nothing is entered by hand except community reports a moderator has approved.</p></div>
      <div class="flow">
        <div class="flow-step"><b>Scrapers search</b><span class="small muted">Bing News, GDELT and agency feeds across dozens of countries and languages, each on its own schedule.</span></div>
        <div class="flow-step"><b>Filter and group</b><span class="small muted">Keyword rules drop false hits; reports of the same event are grouped into one incident and translated.</span></div>
        <div class="flow-step"><b>Publish JSON</b><span class="small muted">Each scraper publishes its incidents as a JSON file on GitHub.</span></div>
        <div class="flow-step"><b>Aggregate hourly</b><span class="small muted">This site's aggregator reads every source in <code>sources.json</code>, adds approved community reports and keeps a permanent archive.</span></div>
        <div class="flow-step"><b>Rebuild the site</b><span class="small muted">Stats, maps and pages are regenerated and published to ${esc(CFG.domain || 'the site')}.</span></div>
      </div>
      <div class="section"><div class="section-head"><div><h2>Source status</h2><p>Last aggregation ${M.generated ? `${esc(ago(M.generated))} (${esc(fmtDayTime(parse(M.generated)))})` : 'not yet run'}: ${fmtN(M.added || 0)} new, ${fmtN(M.updated || 0)} updated, ${fmtN(M.archive_total || 0)} in the archive.</p></div></div>
        <div class="table-wrap"><table><thead><tr><th>Source</th><th>Feed</th><th>Status</th><th class="r">Records</th><th>Scraper last ran</th><th>Code</th></tr></thead><tbody>
        ${(M.sources || []).map((s) => `<tr><td>${esc(s.name)}</td><td>${tagFeed(s.feed)}</td><td>${s.ok ? '<span class="ok">Working</span>' : `<span class="bad">Failed</span> <span class="small muted">${esc(s.error || '')}</span>`}</td><td class="r">${fmtN(s.records || 0)}</td><td>${s.scraper_generated ? esc(ago(s.scraper_generated)) : '—'}</td><td>${safeUrl(s.repo) ? `<a href="${esc(s.repo)}" target="_blank" rel="noopener">GitHub</a>` : ''}</td></tr>`).join('')}
        </tbody></table></div></div>
      <div class="grid-2">
        <div class="panel"><h3>Use the data</h3><p class="muted small">Free to use with credit to Global Incident Watch and the original reporters.</p><ul class="res-list">
          <li><a href="data/incidents.json">data/incidents.json</a><span>Every incident, newest first</span></li>
          ${FEED_ORDER.map((f) => `<li><a href="data/feeds/${f}.json">data/feeds/${f}.json</a><span>${esc(FEEDS[f].long)} only</span></li>`).join('')}
          <li><a href="data/stats.json">data/stats.json</a><span>Counts, daily series and breakdowns</span></li>
          <li><a href="data/reference/tunnel-history.json">data/reference/tunnel-history.json</a><span>Major tunnel incidents since 1949</span></li></ul></div>
        <div class="panel"><h3>Add a scraper</h3><p class="muted small">Any scraper that publishes JSON can feed this site. Add one entry to <code>aggregator/sources.json</code>; the <code>generic</code> adapter reads any list of objects with a title or headline and a URL, plus optional date, country, types, dead and injured.</p>
<pre>{"feed": "tunnel",
 "name": "My tunnel operator feed",
 "adapter": "generic",
 "url": "https://example.org/incidents.json",
 "repo": "https://github.com/me/my-scraper"}</pre></div>
      </div></div>`;
  }

  function viewReport() {
    setTitle('Report an incident');
    const url = CFG.repo ? `https://github.com/${CFG.repo}/issues/new?template=submit-incident.yml` : null;
    main.innerHTML = `<div class="wrap"><div class="section" style="max-width:780px">
      <h1 style="font-size:var(--step-3)">Report an incident</h1>
      <p class="muted" style="margin-top:10px">Know of a tunnel fire, EV battery incident or extrication the feeds missed? Send it in. A moderator checks the source, and approved reports appear on the site within the hour, marked as community reports.</p>
      <div class="flow" style="margin:28px 0">
        <div class="flow-step"><b>Fill in the form</b><span class="small muted">Feed, headline, date, country and a link to an official or news source.</span></div>
        <div class="flow-step"><b>Moderator review</b><span class="small muted">The report is checked against its source and labeled approved.</span></div>
        <div class="flow-step"><b>Published</b><span class="small muted">The next hourly update adds it to the feed with its own discussion thread.</span></div>
      </div>
      ${url ? `<p><a class="btn gold" href="${esc(url)}" target="_blank" rel="noopener">Open the report form</a></p><p class="small muted">The form opens on GitHub, where you sign in with a free account. That keeps spam out and lets you follow your report.</p>` : '<div class="notice"><p>The report form is not set up yet.</p></div>'}
      <div class="panel" style="margin-top:24px"><h3>What makes a useful report</h3><ul class="small muted" style="padding-left:18px">
        <li>A link to a fire department release, agency notice or news story.</li>
        <li>For tunnels: the tunnel name, road or rail line, and whether fire was involved.</li>
        <li>For EVs: vehicle type, make and model if known, charging or driving, and how it was extinguished.</li>
        <li>For extrications: number trapped, vehicles involved and techniques reported.</li>
        <li>No names of victims and no graphic photos.</li></ul></div>
    </div></div>`;
  }

  function viewAbout(sub) {
    setTitle(sub === 'contact' ? 'Contact & feedback' : 'About');
    const C = CFG.contact || {};
    main.innerHTML = `<div class="wrap">
      <div class="section"><h1 style="font-size:var(--step-3)">About Global Incident Watch</h1>
      <p class="muted" style="margin-top:10px">A responder-built, responder-run log of the incidents that shape how we train and operate: vehicle extrications, tunnel fires and crashes, and EV and lithium-ion battery events worldwide.</p></div>

      <div class="panel" style="padding:clamp(20px,3vw,34px)"><div class="about-grid">
        <div>
          <img class="about-photo" src="assets/img/keith-badler.jpg" alt="Keith Badler in turnout gear and a white chief's helmet" width="600" height="706" loading="lazy">
          <div class="about-cap"><b>Keith Badler</b><span class="small muted">Creator &amp; editor</span></div>
        </div>
        <div>
          <h2 style="font-size:var(--step-2)">Meet the creator</h2>
          <p class="about-role">Fire officer &middot; Tunnel operations &middot; Rescue instructor</p>
          <p>Keith Badler has served in the fire service for more than 32 years. He joined the Robertsville Volunteer Fire Company #1 (Marlboro Township, New Jersey) in 1993, served as its Fire Chief for 14 years, and is currently Assistant Chief.</p>
          <p>Professionally, Keith is a Tour Manager and Tunnel Operations Supervisor at the Lincoln Tunnel. Before that he spent eight years as a Senior Technical Trainer, teaching firefighting, vehicle rescue, and towing and recovery for tunnel and roadway emergencies, after starting his career as a Tunnel and Bridge Agent.</p>
          <p>He works on the standards side as well. He sits on the NFPA 1701 committee drafting the <i>Guide for Firefighting Operations at Electric Vehicle Incidents</i>, the NFPA Technical Committee on Fundamentals of Fire Control Within a Structure Utilizing Fire Dynamics, and the SAE J2990 First and Second Responders Task Force on Electric and Hybrid Vehicles. He is also a member of the CTIF Tunnel Fires Working Group and the Delaware Valley Electric Vehicle Task Force.</p>
          <p>Global Incident Watch grew out of that work. The best training material is often what another department handled last week, but most of those lessons never travel past a local news story. This site gathers them in one place so crews everywhere can learn from them.</p>
          <div class="grid-2" style="gap:20px;margin-top:18px">
            <div><h3>Committees &amp; working groups</h3><ul class="cred-list">
              <li>NFPA 1701: EV firefighting operations guide</li>
              <li>NFPA TC: Fire Control Utilizing Fire Dynamics</li>
              <li>SAE J2990 First &amp; Second Responders Task Force</li>
              <li>CTIF Tunnel Fires Working Group (U.S. road tunnels)</li>
              <li>Delaware Valley EV Task Force</li></ul></div>
            <div><h3>Certifications</h3><div class="chips">
              ${['Fire Instructor II (Pro Board)', 'Fire Officer I', 'NJ Firefighter II', 'Fire Inspector', 'EMT', 'NJ Level 3 Incident Manager', 'TIMS Instructor', 'WreckMaster 7/8', 'FAA Part 107 Drone Pilot'].map((c) => `<span class="chip">${esc(c)}</span>`).join('')}</div></div>
          </div>
          <p class="small muted" style="margin-top:22px">Global Incident Watch is an independent personal project. Views expressed here are Keith's own and do not represent any employer, agency or committee.</p>
        </div>
      </div></div>

      <div class="section" id="contact"><div class="grid-2 contact-grid">
        <div class="panel">
          <h2 style="font-size:var(--step-2)">Contact &amp; feedback</h2>
          <p class="muted" style="margin-top:8px">Questions, corrections, ideas for the site or a feed? Send a note. To submit a specific incident for the feeds, use <a href="#/report">Report an incident</a> instead.</p>
          ${C.endpoint ? `<form class="form" id="contact-form" novalidate>
            <div class="form-row">
              <label>Name <input name="name" autocomplete="name" required maxlength="120"></label>
              <label>Email <input name="email" type="email" autocomplete="email" required maxlength="200"></label>
            </div>
            <div class="form-row">
              <label>Topic <select name="topic">
                <option>General feedback</option><option>Correction to an incident</option><option>Site problem or bug</option>
                <option>Suggest a source or feed</option><option>Training or partnership</option><option>Media inquiry</option><option>Other</option></select></label>
              <label><span>Department or organization <span class="opt">(optional)</span></span><input name="organization" autocomplete="organization" maxlength="160"></label>
            </div>
            <label>Message <textarea name="message" required maxlength="5000"></textarea></label>
            <div class="hp" aria-hidden="true"><label>Leave this empty <input name="_honey" tabindex="-1" autocomplete="off"></label></div>
            <div><button class="btn gold" type="submit">Send message</button></div>
            <div class="form-status" id="contact-status" role="status" aria-live="polite" hidden></div>
          </form>` : '<div class="notice"><p>The contact form is not set up yet.</p></div>'}
        </div>
        <div class="panel"><h3>Other ways to connect</h3><ul class="res-list" style="margin-top:10px">
          <li><a href="#/community">Community discussions</a><span>Talk through incidents with responders worldwide</span></li>
          <li><a href="#/report">Report an incident</a><span>Send in a tunnel, EV or extrication incident the feeds missed</span></li>
          ${CFG.repo ? `<li><a href="https://github.com/${esc(CFG.repo)}" target="_blank" rel="noopener">Project on GitHub</a><span>Source code, data and issue tracker</span></li>` : ''}
        </ul><p class="small muted" style="margin-top:14px">Your name and email are used only to reply to you. They are not published or shared.</p></div>
      </div></div>
    </div>`;
    const f = $('#contact-form');
    if (f) f.addEventListener('submit', async (e) => {
      e.preventDefault();
      const st = $('#contact-status'), btn = f.querySelector('button[type=submit]');
      const show = (cls, msg) => { st.className = 'form-status ' + cls; st.textContent = msg; st.hidden = false; };
      if (!f.checkValidity()) { show('err', 'Please fill in your name, a valid email address and a message.'); f.reportValidity(); return; }
      const fd = Object.fromEntries(new FormData(f).entries());
      if (fd._honey) return; // bot
      btn.disabled = true; btn.textContent = 'Sending…';
      try {
        const r = await fetch(C.endpoint, { method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
          body: JSON.stringify({ name: fd.name, email: fd.email, topic: fd.topic, organization: fd.organization || '', message: fd.message,
            _replyto: fd.email, _subject: `GIW contact: ${fd.topic} — ${fd.name}`, _template: 'table', _honey: '', page: location.href }) });
        const j = await r.json().catch(() => ({}));
        if (!r.ok || j.success === 'false' || j.success === false) throw new Error(j.message || ('HTTP ' + r.status));
        f.reset(); show('ok', 'Thanks, your message was sent. You will hear back by email if a reply is needed.');
      } catch (err) {
        show('err', `The message could not be sent (${err.message}). Please try again in a few minutes${C.email ? `, or email ${C.email}` : ''}.`);
      } finally { btn.disabled = false; btn.textContent = 'Send message'; }
    });
    if (sub === 'contact') requestAnimationFrame(() => { const c = $('#contact'); if (c) c.scrollIntoView(); });
  }

  // ---------- router
  function route(keepScroll) {
    const h = decodeURIComponent(location.hash.replace(/^#\/?/, ''));
    const [page, ...rest] = h.split('/');
    document.querySelectorAll('#nav a').forEach((a) => { if (a.dataset.route === page) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current'); });
    { const ss = $('#sub-strip'); if (ss) ss.hidden = page === 'subscribe'; }
    $('#nav').classList.remove('open'); $('.nav-toggle').setAttribute('aria-expanded', 'false');
    if (FEEDS[page]) viewFeed(page);
    else if (page === 'incident') viewIncident(rest.join('/'));
    else if (page === 'community') viewCommunity();
    else if (page === 'training') viewTraining(rest[0]);
    else if (page === 'subscribe') viewSubscribe();
    else if (page === 'articles' && forumUrl) (rest[0] ? viewForumTopic(rest[0], true) : viewArticles());
    else if (page === 'forum' && forumUrl) (rest[0] === 't' ? viewForumTopic(rest[1]) : viewForum(rest[0]));
    else if (page === 'resources') viewResources();
    else if (page === 'data') viewData();
    else if (page === 'report') viewReport();
    else if (page === 'about') viewAbout(rest[0]);
    else viewHome();
    setTimeout(() => GA.page(), 0);
    if (!keepScroll && !(page === 'about' && rest[0] === 'contact')) window.scrollTo(0, 0);
  }
  $('.nav-toggle').addEventListener('click', (e) => { const o = $('#nav').classList.toggle('open'); e.currentTarget.setAttribute('aria-expanded', String(o)); });
  let rz, lastW = window.innerWidth; window.addEventListener('resize', () => { clearTimeout(rz); rz = setTimeout(() => { if (Math.abs(window.innerWidth - lastW) < 40) return; lastW = window.innerWidth; if (!/incident|community|forum|articles|training|subscribe|resources|data|report|about/.test(location.hash)) route(true); }, 300); });

  // hide photos whose source no longer loads
  document.addEventListener('error', (e) => { const t = e.target; if (t && t.tagName === 'IMG') { const tile = t.closest('.photo'); if (tile) tile.remove(); else t.style.display = 'none'; } }, true);

  // ---------- boot
  { const st = $('#sub-strip-form'); if (st) { st.innerHTML = signupForm('footer', true); wireSignup(st); } }
  if (forumUrl) { ['#nav-forum', '#nav-articles'].forEach((s) => { const f = $(s); if (f) f.hidden = false; }); }
  { const y = new Date().getFullYear(), el = $('#copy-year'); if (el && y > 2026) el.textContent = '2026–' + y; }
  Promise.all([getJSON('data/incidents.json'), getJSON('data/stats.json').catch(() => null), getJSON('data/meta.json').catch(() => null), getJSON('data/reference/tunnel-history.json').catch(() => [])])
    .then(([inc, stats, meta, hist]) => {
      D.incidents = (inc.incidents || []).sort((a, b) => (dateOf(b) || '').localeCompare(dateOf(a) || ''));
      D.incidents.forEach((r) => { D.byId.set(r.id, r); (r.merged || []).forEach((id) => D.byId.set(id, r)); });
      D.stats = stats; D.meta = meta; D.history = hist;
      $('#built').textContent = `Data updated ${ago(inc.generated)} · ${fmtN(D.incidents.length)} incidents · ${CFG.domain || ''}`;
      window.addEventListener('hashchange', route);
      route();
    })
    .catch((e) => { main.innerHTML = `<div class="wrap"><div class="empty" style="margin:60px 0">The incident data could not load (${esc(e.message)}). Try again in a minute.</div></div>`; });
})();
