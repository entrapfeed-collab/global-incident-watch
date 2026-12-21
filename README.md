# Global Incident Watch — globalincidentwatch.com

One website for three incident feeds:

| Feed | Scraper repo | What it covers |
|---|---|---|
| Vehicle extrication (GVEI) | `entrapfeed-collab/entrapment-feed` | Motor vehicle collisions with entrapment/extrication |
| Tunnels | `entrapfeed-collab/tunnel-incident-monitor` | Fires, crashes, hazmat, collapses in road and rail tunnels |
| EV & batteries | `entrapfeed-collab/ev-incident-monitor` | EV, bus, e-bike and scooter fires and crashes |

The site is static (HTML, CSS, JavaScript and JSON), hosted free on GitHub Pages, with:
- an overview with a live world map, counters, trend chart and a combined incident list
- a page per feed (the extrication page carries the GVEI badge and branding)
- a history of major tunnel disasters since 1949
- a page for every incident with its original sources and its own discussion thread
- a community area with discussion channels
- a Training page: articles on extrication/vehicle rescue, tunnel firefighting and EV/lithium-ion, pulled hourly from trade press, research and news feeds, plus hand-picked essential reading
- a moderated "Report an incident" form
- a data page with source health and open JSON downloads

## How scraped data gets onto the site

```
scrapers (their own schedules)          this repo, every hour (:47)
entrapment-feed  ──► data/items.json  ┐
tunnel-monitor   ──► docs/incidents   ├─► aggregator/aggregate.py ─► data/archive.json (permanent)
ev-monitor       ──► docs/incidents   ┘        + approved            site/data/*.json  ─► GitHub Pages
                                                 submissions                                globalincidentwatch.com
```

- `aggregator/sources.json` lists every scraper. **Anything listed there is pulled in automatically.** To add a new scraper, add one entry; the `generic` adapter reads any JSON list of objects with a title/headline and URL (date, country, types, dead, injured optional).
- `data/archive.json` keeps every incident forever, even after a scraper's rolling window drops it.
- Duplicates: list them in `data/merges.json` (`duplicate` id, `keep` id). The news links move to the entry you keep; delete the line to undo.
- Community reports: people fill in the GitHub issue form; when a moderator adds the **approved** label, the next run adds it to the site (marked "Community report").
- The workflow `.github/workflows/aggregate.yml` runs hourly, on demand (Actions → Run workflow), when an issue is labeled, and when site files change.

Run it yourself: `python3 aggregator/aggregate.py` (standard library only).

## Setup, step by step

### 1. Create the repo
1. On GitHub, signed in as **entrapfeed-collab**, create a new **public** repository named `global-incident-watch` (no README).
2. Upload the contents of this folder (or let Claude push it once the repo exists).

### 2. Turn on GitHub Pages
1. Repo → **Settings → Pages** → Source: **GitHub Actions**.
2. Repo → **Actions** → enable workflows → open **Aggregate feeds and publish site** → **Run workflow**.
3. When it finishes, the site is live at `https://entrapfeed-collab.github.io/global-incident-watch/`.

### 3. Connect globalincidentwatch.com
1. Buy the domain (Cloudflare Registrar, Porkbun or Namecheap). Also grab `globalincidentwatch.org` if it's cheap.
2. At the registrar's DNS settings add:
   - four **A** records for `@`: `185.199.108.153`, `185.199.109.153`, `185.199.110.153`, `185.199.111.153`
   - one **CNAME** for `www` → `entrapfeed-collab.github.io`
3. Repo → Settings → Pages → Custom domain: `globalincidentwatch.com` → Save. (The `site/CNAME` file already contains it.)
4. Once the DNS check passes (minutes to a few hours), tick **Enforce HTTPS**.

### 4. Discussions (forum)
Discussions run on the GIW Responder Forum (Discourse, hosted by Communiteq) at https://forum.globalincidentwatch.com.
- Every incident page embeds its own forum topic. Discourse creates the topic the first time the page is viewed, by reading the incident's plain page at `/i/<id>` (`functions/i/[id].js`), and files it in **Incident Discussions**.
- Forum admin → Embedding: hosts `globalincidentwatch.com` and `www.globalincidentwatch.com`, post to category *Incident Discussions*, topic creation user `Extrik8t`.
- The Forum page, category tabs and topic pages on the site read the forum through `functions/api/forum` (read-only).

### 5. Community report form
1. Create a label named **approved** (Issues → Labels).
2. The form at `.github/ISSUE_TEMPLATE/submit-incident.yml` appears as "Report an incident". Review each new issue; add **approved** to publish it, or close it to reject.

### 6. GVEI links
Add the GVEI Facebook group, Facebook Page and Instagram URLs to `gvei` in `site/assets/js/config.js`; they appear as buttons on the extrication page.

## Articles (front page)

Articles are topics in the forum's **Articles** category. The newest three show on the front page under the stats, all of them on `#/articles`, and each one opens as a full article on the site with its forum replies underneath as the discussion. The section stays hidden until the category has at least one article.

Set up once (forum admin):
1. **Categories → New category**: name it `Articles` (slug `articles`).
2. **Security** tab: `everyone` → *Reply* and *See*; `staff` → *Create / Reply / See*. Members can comment but only you post articles.
3. Save. The next hourly run picks the category up (or run *Aggregate feeds and publish site* by hand).

To publish: on the forum, **New Topic** → category *Articles*. The first image in the post becomes the card photo; the opening text becomes the card summary. End with a question to get replies going.

## Training page

- `aggregator/training_sources.json` lists the article feeds (Fire Engineering, Firefighter Nation, Fire Apparatus, Firehouse, tunnel and EV trade press, Google News searches) and the keyword rules for each topic. Add or remove feeds there.
- `aggregator/training.py` runs after the incident update each hour. It keeps training-type articles (tactics, drills, research, lessons, techniques), drops incident news (those belong on the feed pages), and stores everything in `data/training_archive.json` so older articles stay.
- `site/data/training-library.json` is the hand-picked **Essential reading** for each topic. Edit it directly on GitHub.
- To hide one article, add its URL to `hidden_urls` in `training_sources.json`.
- First run or after adding a feed: `python3 aggregator/training.py --backfill 5` pages back through older search results.

## Daily email digest

Visitors sign up on `#/subscribe`, in the strip above the footer, or in the Training page sidebar. Every morning at about 6 AM Eastern, `.github/workflows/digest.yml` builds a digest of the last 24 hours (up to 10 incidents per feed, the most significant first, plus new training articles), saves it to `site/digest/` and `site/digest.xml`, and emails it through Buttondown.

1. Create a free account at https://buttondown.com (free up to 100 subscribers). Set the newsletter name to Global Incident Watch.
2. Put your Buttondown username in `site/assets/js/config.js` → `newsletter.username`. The sign-up forms appear on the site.
3. Sending by API needs Buttondown's Basic plan, or ask Buttondown for free API access. Then Buttondown → Settings → API → copy the key, and in GitHub: repo → Settings → Secrets and variables → Actions → New repository secret, name `BUTTONDOWN_API_KEY`.
4. Test: Actions → **Daily email digest** → Run workflow → mode **draft**. A draft appears in Buttondown to preview. After that the 6 AM run sends automatically.

Without the API key the digest is still built and published each day (web page plus RSS); only the email step is skipped.

## Forum discussions inside the site

The home, Community, feed and Training pages show live topic lists from the Discourse forum. They appear automatically once:
1. Forum admin → Admin → Advanced → Embedding: add `globalincidentwatch.com` (and `www.globalincidentwatch.com`) under **Allowed hosts**, and turn on **embed topics list** in the settings tab.
2. Forum categories exist whose names contain Extrication, Tunnel, EV/Electric/Lithium and Training. `aggregator/forum_meta.py` matches them every hour; until then the panels show the latest topics from the whole forum.

## Hosting on Cloudflare Pages

The hourly workflow deploys to Cloudflare Pages when the repo secrets `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID` exist, and keeps deploying to GitHub Pages as a backup. `site/_headers` sets caching on Cloudflare (pages always fresh, versioned CSS/JS cached for a year, data for 5 minutes).

## Files

```
site/                     the website (what GitHub Pages serves)
  index.html              page shell
  assets/css/site.css     styles
  assets/js/app.js        pages, charts, map, discussion embeds
  assets/js/config.js     settings: repo, forum, newsletter, GVEI links
  assets/img/             GVEI badge, site mark
  assets/vendor/          d3, topojson, world map (no third-party CDN needed)
  data/                   generated JSON (incidents, per-feed, stats, meta) + reference/tunnel-history.json
aggregator/
  sources.json            the scrapers to pull
  aggregate.py            pulls, normalizes, merges, writes site data
  issues_to_manual.py     approved issue-form reports → data/manual.json
data/archive.json         permanent incident archive
.github/workflows/aggregate.yml
.github/ISSUE_TEMPLATE/submit-incident.yml
```
