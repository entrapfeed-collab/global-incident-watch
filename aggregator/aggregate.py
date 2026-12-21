#!/usr/bin/env python3
"""Global Incident Watch aggregator.

Pulls every scraper listed in aggregator/sources.json, converts each record to
one common incident format, merges it into a running archive (so incidents
stay on the site after a scraper drops them), adds approved public
submissions, and writes the JSON files the website reads:

  site/data/incidents.json        every incident (newest first)
  site/data/feeds/<feed>.json     one file per feed
  site/data/stats.json            counts, trends and breakdowns
  site/data/meta.json             build time and source health

Standard library only. Run:  python3 aggregator/aggregate.py
Options:  --local DIR   read scraper outputs from local checkouts in DIR
                         (folders named like the repos) instead of the web.
"""
import argparse, datetime as dt, hashlib, json, os, re, sys, urllib.request
from collections import Counter, defaultdict

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SITE_DATA = os.path.join(ROOT, "site", "data")
ARCHIVE = os.path.join(ROOT, "data", "archive.json")
MANUAL = os.path.join(ROOT, "data", "manual.json")
MERGES = os.path.join(ROOT, "data", "merges.json")
UA = "GlobalIncidentWatch/1.0 (+https://globalincidentwatch.com)"
FEEDS = ["extrication", "tunnel", "ev"]

# Region names used by the extrication scraper -> country names used elsewhere
COUNTRY_ALIASES = {"USA": "United States", "US": "United States", "U.S.": "United States", "UK": "United Kingdom",
                   "England": "United Kingdom", "Scotland": "United Kingdom", "Wales": "United Kingdom",
                   "Korea": "South Korea", "Republic of Korea": "South Korea", "Czechia": "Czech Republic",
                   "Holland": "Netherlands", "UAE": "United Arab Emirates", "Türkiye": "Turkey"}


def now_iso():
    return dt.datetime.now(dt.timezone.utc).replace(microsecond=0).isoformat().replace("+00:00", "Z")


def norm_date(s):
    """Any ISO-ish timestamp -> 'YYYY-MM-DDTHH:MM:SSZ' (UTC), or None."""
    if not s:
        return None
    s = str(s).strip()
    try:
        d = dt.datetime.fromisoformat(s.replace("Z", "+00:00"))
        if d.tzinfo is None:
            d = d.replace(tzinfo=dt.timezone.utc)
        return d.astimezone(dt.timezone.utc).replace(microsecond=0).isoformat().replace("+00:00", "Z")
    except ValueError:
        m = re.match(r"(\d{4}-\d{2}-\d{2})", s)
        return m.group(1) + "T00:00:00Z" if m else None


def country(c):
    c = (c or "").strip()
    return COUNTRY_ALIASES.get(c, c) or None


def clean_text(s, limit=None):
    s = re.sub(r"\s+", " ", str(s or "")).strip()
    if limit and len(s) > limit:
        s = s[: limit - 1].rsplit(" ", 1)[0] + "…"
    return s


def num(v):
    try:
        n = int(v)
        return n if n >= 0 else None
    except (TypeError, ValueError):
        return None


def outlet_from_url(u):
    m = re.match(r"https?://(?:www\.)?([^/]+)", u or "")
    return m.group(1) if m else ""


# ---------------------------------------------------------------- adapters
# Each adapter turns one scraper's records into the common format:
# id, feed, title, title_original, summary, url, date, last_update, country,
# country_note, types, dead, injured, tunnel, vehicle, category, image, lang,
# tags, sources[{title, url, outlet, lang, published}], source_name

def adapt_gvei_items(rows, src):
    out = []
    for r in rows:
        url = r.get("url") or ""
        out.append({
            "id": "x-" + str(r.get("id") or hashlib.sha1(url.encode()).hexdigest()[:16]),
            "title": clean_text(r.get("title"), 220),
            "title_original": None,
            "summary": clean_text(r.get("summary") or r.get("content_text"), 600),
            "url": url,
            "date": norm_date(r.get("published") or r.get("date_published")),
            "first_seen": norm_date(r.get("first_seen")),
            "country": country(r.get("region")),
            "country_note": "search region",
            "types": ["entrapment"],
            "tags": [t for t in (r.get("tags") or []) if t != r.get("region")],
            "image": r.get("image") or None,
            "lang": r.get("lang") or None,
            "score": r.get("score"),
            "sources": [{"title": clean_text(r.get("title"), 220), "url": url,
                         "outlet": r.get("source") or r.get("_source") or outlet_from_url(url),
                         "lang": r.get("lang"), "published": norm_date(r.get("published") or r.get("date_published"))}],
        })
    return out


def adapt_jsonfeed(doc, src):
    rows = []
    for it in doc.get("items", []):
        tags = it.get("tags") or []
        rows.append({"id": it.get("id"), "title": it.get("title"), "summary": it.get("content_text") or it.get("summary"),
                     "url": it.get("url"), "published": it.get("date_published"), "image": it.get("image"),
                     "region": tags[0] if tags else None, "tags": tags[1:], "source": it.get("_source")})
    return adapt_gvei_items(rows, src)


def _sources(lst):
    out = []
    for s in lst or []:
        out.append({"title": clean_text(s.get("title_en") or s.get("title"), 240), "title_original": clean_text(s.get("title"), 240),
                    "url": s.get("url"), "outlet": s.get("outlet") or outlet_from_url(s.get("url")),
                    "lang": s.get("lang"), "published": norm_date(s.get("published"))})
    return out


def adapt_tunnelmon(doc, src):
    out = []
    for r in doc.get("incidents", []):
        srcs = _sources(r.get("sources"))
        out.append({
            "id": "t-%s" % r.get("id"),
            "title": clean_text(r.get("headline"), 240),
            "title_original": clean_text(r.get("headline_original"), 240) if r.get("translated") else None,
            "summary": "",
            "url": srcs[0]["url"] if srcs else "",
            "date": norm_date(r.get("date")),
            "last_update": norm_date(r.get("last_update")),
            "country": country(r.get("country")),
            "tunnel": r.get("tunnel") or None,
            "types": r.get("types") or [],
            "dead": num(r.get("dead")),
            "injured": num(r.get("injured")),
            "lang": (r.get("languages") or [None])[0],
            "sources": srcs,
        })
    return out


def adapt_evmon(doc, src):
    out = []
    for r in doc.get("incidents", []):
        srcs = _sources(r.get("sources"))
        en = next((s["title"] for s in srcs if s.get("title")), None)
        title = r.get("headline") or en
        out.append({
            "id": "e-%s" % r.get("id"),
            "title": clean_text(title, 240),
            "title_original": clean_text(r.get("headline_orig"), 240) if r.get("headline_orig") and r.get("headline_orig") != title else None,
            "summary": "",
            "url": srcs[0]["url"] if srcs else "",
            "date": norm_date(r.get("first_seen")),
            "last_update": norm_date(r.get("last_seen")),
            "country": country(r.get("country")),
            "category": r.get("category") or None,
            "types": r.get("types") or ([r["primary_type"]] if r.get("primary_type") else []),
            "primary_type": r.get("primary_type") or None,
            "vehicle": " ".join(x for x in [r.get("make"), r.get("model")] if x) or None,
            "suppression": r.get("suppression") or [],
            "lang": r.get("lang"),
            "sources": srcs,
        })
    return out


def adapt_generic(doc, src):
    """Any scraper: a list (or {items|incidents|data: [...]}) of objects with at
    least a title/headline and a url. Optional: date, country, types, dead, injured."""
    rows = doc if isinstance(doc, list) else next((doc[k] for k in ("incidents", "items", "data") if isinstance(doc, dict) and k in doc), [])
    out = []
    for r in rows:
        url = r.get("url") or r.get("link") or ""
        title = r.get("title") or r.get("headline") or ""
        out.append({
            "id": "%s-%s" % (src["feed"][:1], r.get("id") or hashlib.sha1((url + title).encode()).hexdigest()[:16]),
            "title": clean_text(title, 240), "summary": clean_text(r.get("summary") or r.get("description"), 600),
            "url": url, "date": norm_date(r.get("date") or r.get("published")), "country": country(r.get("country")),
            "types": r.get("types") or ([r["type"]] if r.get("type") else []),
            "dead": num(r.get("dead")), "injured": num(r.get("injured")),
            "sources": [{"title": clean_text(title, 240), "url": url, "outlet": outlet_from_url(url), "published": norm_date(r.get("date"))}],
        })
    return out


ADAPTERS = {"gvei_items": adapt_gvei_items, "jsonfeed": adapt_jsonfeed, "tunnelmon": adapt_tunnelmon,
            "evmon": adapt_evmon, "generic": adapt_generic}


# ---------------------------------------------------------------- fetching

def fetch_json(url):
    req = urllib.request.Request(url, headers={"User-Agent": UA, "Accept": "application/json"})
    with urllib.request.urlopen(req, timeout=40) as r:
        return json.loads(r.read().decode("utf-8"))


def load_source(src, local_dir):
    if local_dir:
        repo = src["repo"].rstrip("/").rsplit("/", 1)[-1]
        rel = src["url"].split("/main/", 1)[-1]
        path = os.path.join(local_dir, repo, rel)
        with open(path, encoding="utf-8") as f:
            return json.load(f), path
    last = None
    for u in [src["url"], src.get("fallback_url")]:
        if not u:
            continue
        try:
            doc = fetch_json(u)
            # a fallback in JSON Feed format needs the jsonfeed adapter
            if u == src.get("fallback_url") and isinstance(doc, dict) and "version" in doc and "jsonfeed" in str(doc.get("version")):
                src = dict(src, adapter="jsonfeed")
            return doc, u, src
        except Exception as e:  # noqa: BLE001
            last = e
    raise RuntimeError("could not load %s: %s" % (src["name"], last))


# ---------------------------------------------------------------- merge

def load_json(path, default):
    try:
        with open(path, encoding="utf-8") as f:
            return json.load(f)
    except (FileNotFoundError, json.JSONDecodeError):
        return default


def write_json(path, obj, compact=True):
    os.makedirs(os.path.dirname(path), exist_ok=True)
    tmp = path + ".tmp"
    with open(tmp, "w", encoding="utf-8") as f:
        if compact:
            json.dump(obj, f, ensure_ascii=False, separators=(",", ":"))
        else:
            json.dump(obj, f, ensure_ascii=False, indent=1)
    os.replace(tmp, path)


def merge(archive, incoming, stamp):
    """Upsert incoming records into the archive by id. Scraper updates win, but
    the first time we saw an incident is kept, and nothing is ever dropped just
    because the scraper's rolling window moved on."""
    by_id = {r["id"]: r for r in archive}
    added = updated = 0
    for r in incoming:
        r = {k: v for k, v in r.items() if v not in (None, "", [])}
        old = by_id.get(r["id"])
        if old is None:
            r.setdefault("first_seen", stamp)
            r["ingested"] = stamp
            by_id[r["id"]] = r
            added += 1
        else:
            keep = {k: old[k] for k in ("first_seen", "ingested") if k in old}
            if any(old.get(k) != v for k, v in r.items()):
                updated += 1
            old.update(r)
            old.update(keep)
    return list(by_id.values()), added, updated


def fold_duplicates(rows, merges):
    """Fold hand-listed duplicates (data/merges.json) into the entry being kept:
    its news links move over and the duplicate leaves the site. The archive keeps
    both, so deleting a line from merges.json undoes the merge."""
    by_id = {r["id"]: r for r in rows}
    kept, drop = {}, set()
    for m in merges:
        dup, keep = by_id.get(m.get("duplicate")), by_id.get(m.get("keep"))
        if not dup or not keep or dup is keep:
            continue
        k = kept.setdefault(keep["id"], dict(keep, sources=list(keep.get("sources") or []), merged=[]))
        have = {s.get("url") for s in k["sources"] if s.get("url")}
        k["sources"] += [s for s in dup.get("sources") or [] if s.get("url") not in have]
        k["merged"].append(dup["id"])
        drop.add(dup["id"])
    return [kept.get(r["id"], r) for r in rows if r["id"] not in drop]


def stats(rows, stamp):
    now = dt.datetime.fromisoformat(stamp.replace("Z", "+00:00"))
    def age_days(r):
        d = r.get("date") or r.get("first_seen")
        try:
            return (now - dt.datetime.fromisoformat(d.replace("Z", "+00:00"))).total_seconds() / 86400
        except Exception:  # noqa: BLE001
            return 1e9
    out = {"generated": stamp, "total": len(rows), "feeds": {}}
    day0 = (now - dt.timedelta(days=59)).date()
    days = [(day0 + dt.timedelta(days=i)).isoformat() for i in range(60)]
    for feed in FEEDS + ["all"]:
        fr = rows if feed == "all" else [r for r in rows if r["feed"] == feed]
        series = Counter((r.get("date") or "")[:10] for r in fr)
        countries = Counter(r["country"] for r in fr if r.get("country"))
        types = Counter(t for r in fr for t in (r.get("types") or []))
        out["feeds"][feed] = {
            "total": len(fr),
            "last24h": sum(1 for r in fr if age_days(r) <= 1),
            "last7d": sum(1 for r in fr if age_days(r) <= 7),
            "last30d": sum(1 for r in fr if age_days(r) <= 30),
            "dead": sum(r.get("dead") or 0 for r in fr),
            "injured": sum(r.get("injured") or 0 for r in fr),
            "countries": len(countries),
            "sources": sum(len(r.get("sources") or []) for r in fr),
            "by_country": [{"country": k, "n": v} for k, v in countries.most_common()],
            "by_type": [{"type": k, "n": v} for k, v in types.most_common(15)],
            "daily": [{"day": d, "n": series.get(d, 0)} for d in days],
            "languages": len({s.get("lang") for r in fr for s in (r.get("sources") or []) if s.get("lang")}),
        }
    ev = [r for r in rows if r["feed"] == "ev"]
    out["feeds"]["ev"]["by_category"] = [{"category": k, "n": v} for k, v in Counter(r.get("category") for r in ev if r.get("category")).most_common()]
    out["feeds"]["ev"]["by_vehicle"] = [{"vehicle": k, "n": v} for k, v in Counter(r.get("vehicle") for r in ev if r.get("vehicle")).most_common(12)]
    x = [r for r in rows if r["feed"] == "extrication"]
    out["feeds"]["extrication"]["by_tag"] = [{"tag": k, "n": v} for k, v in Counter(t for r in x for t in (r.get("tags") or [])).most_common(15)]
    out["feeds"]["extrication"]["with_photos"] = sum(1 for r in x if r.get("image"))
    return out


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--local", help="folder holding local checkouts of the scraper repos")
    ap.add_argument("--max-site-items", type=int, default=5000, help="newest N incidents written for the site")
    a = ap.parse_args()

    cfg = load_json(os.path.join(ROOT, "aggregator", "sources.json"), {"sources": []})
    archive = load_json(ARCHIVE, [])
    stamp = now_iso()
    health, incoming = [], []
    for src in cfg["sources"]:
        try:
            res = load_source(src, a.local)
            doc, where = res[0], res[1]
            s2 = res[2] if len(res) > 2 else src
            recs = ADAPTERS[s2["adapter"]](doc, s2)
            for r in recs:
                r["feed"] = src["feed"]
                r["source_name"] = src["name"]
            recs = [r for r in recs if r.get("title") and (r.get("url") or r.get("sources"))]
            incoming += recs
            gen = doc.get("generated") if isinstance(doc, dict) else None
            health.append({"name": src["name"], "feed": src["feed"], "ok": True, "records": len(recs),
                           "scraper_generated": norm_date(gen), "repo": src.get("repo"), "from": where})
            print("ok   %-40s %4d records" % (src["name"], len(recs)))
        except Exception as e:  # noqa: BLE001
            health.append({"name": src["name"], "feed": src["feed"], "ok": False, "error": str(e)[:300], "repo": src.get("repo")})
            print("FAIL %-40s %s" % (src["name"], e), file=sys.stderr)

    # approved public submissions
    for m in load_json(MANUAL, []):
        m = dict(m)
        m.setdefault("feed", "tunnel")
        m["country"] = country(m.get("country"))
        m["source_name"] = "Community submission"
        m["submitted"] = True
        incoming.append(m)

    rows, added, updated = merge(archive, incoming, stamp)
    rows.sort(key=lambda r: r.get("date") or r.get("first_seen") or "", reverse=True)
    write_json(ARCHIVE, rows, compact=False)
    rows = fold_duplicates(rows, load_json(MERGES, []))

    site_rows = rows[: a.max_site_items]
    write_json(os.path.join(SITE_DATA, "incidents.json"), {"generated": stamp, "count": len(site_rows), "incidents": site_rows})
    for feed in FEEDS:
        fr = [r for r in site_rows if r["feed"] == feed]
        write_json(os.path.join(SITE_DATA, "feeds", feed + ".json"), {"generated": stamp, "feed": feed, "count": len(fr), "incidents": fr})
    write_json(os.path.join(SITE_DATA, "stats.json"), stats(rows, stamp))
    write_json(os.path.join(SITE_DATA, "meta.json"), {"generated": stamp, "added": added, "updated": updated,
                                                      "archive_total": len(rows), "sources": health}, compact=False)
    print("archive: %d incidents (%d new, %d updated)" % (len(rows), added, updated))
    if not any(h["ok"] for h in health):
        sys.exit(1)


if __name__ == "__main__":
    main()
