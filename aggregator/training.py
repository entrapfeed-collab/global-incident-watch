#!/usr/bin/env python3
"""Global Incident Watch - Training page builder.

Pulls the article feeds listed in aggregator/training_sources.json, keeps the
articles that match a topic (extrication, tunnel, ev), merges them into a
permanent archive and writes the file the Training page reads:

  data/training_archive.json     every article ever kept
  site/data/training.json        what the site shows (newest first, per topic)

Curated "essential reading" lives in site/data/training-library.json and is
edited by hand; this script never touches it.

Standard library only. Run:  python3 aggregator/training.py
Options:  --backfill N   page back N pages through each search feed (first run)
"""
import argparse, datetime as dt, email.utils, hashlib, html, json, os, re, sys, time
import urllib.parse, urllib.request
import xml.etree.ElementTree as ET

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
CONFIG = os.path.join(ROOT, "aggregator", "training_sources.json")
ARCHIVE = os.path.join(ROOT, "data", "training_archive.json")
OUT = os.path.join(ROOT, "site", "data", "training.json")
UA = "Mozilla/5.0 (compatible; GlobalIncidentWatch/1.0; +https://globalincidentwatch.com)"
PER_TOPIC = 300          # newest articles per topic published to the site
SUMMARY_LEN = 220        # short excerpt only; readers go to the publisher for the article

NS = {"atom": "http://www.w3.org/2005/Atom", "media": "http://search.yahoo.com/mrss/",
      "content": "http://purl.org/rss/1.0/modules/content/", "dc": "http://purl.org/dc/elements/1.1/"}


def now_iso():
    return dt.datetime.now(dt.timezone.utc).replace(microsecond=0).isoformat().replace("+00:00", "Z")


def iso(s):
    if not s:
        return None
    s = s.strip()
    try:
        d = email.utils.parsedate_to_datetime(s)
    except (TypeError, ValueError):
        try:
            d = dt.datetime.fromisoformat(s.replace("Z", "+00:00"))
        except ValueError:
            return None
    if d.tzinfo is None:
        d = d.replace(tzinfo=dt.timezone.utc)
    return d.astimezone(dt.timezone.utc).replace(microsecond=0).isoformat().replace("+00:00", "Z")


def text(s, limit=None):
    s = html.unescape(re.sub(r"<[^>]+>", " ", html.unescape(s or "")))
    s = re.sub(r"\s+", " ", s).strip()
    s = re.sub(r"\s*(The post .* appeared first on .*|Continue reading.*|Read more.*|\[…\]|\[\.\.\.\])$", "", s)
    if limit and len(s) > limit:
        s = s[:limit].rsplit(" ", 1)[0].rstrip(",;:.") + "…"
    return s


def fetch(url):
    req = urllib.request.Request(url, headers={"User-Agent": UA, "Accept": "application/rss+xml, application/atom+xml, application/xml;q=0.9, */*;q=0.5"})
    with urllib.request.urlopen(req, timeout=30) as r:
        return r.read()


def first_img(el, desc):
    for path in ("media:content", "media:thumbnail"):
        for m in el.findall(path, NS):
            u = m.get("url")
            if u and (m.get("medium") in (None, "image") or re.search(r"\.(jpe?g|png|webp)", u, re.I)):
                return u
    enc = el.find("enclosure")
    if enc is not None and (enc.get("type") or "").startswith("image"):
        return enc.get("url")
    m = re.search(r'<img[^>]+src="(https?://[^"]+)"', desc or "")
    return m.group(1) if m else None


def parse(raw):
    """RSS 2.0 or Atom -> list of dicts (title, url, date, summary, image, outlet)."""
    out = []
    try:
        root = ET.fromstring(raw)
    except ET.ParseError:
        return out
    for it in root.iter("item"):
        desc = it.findtext("description") or ""
        enc = it.findtext("content:encoded", default="", namespaces=NS)
        src = it.find("source")
        out.append({"title": text(it.findtext("title")), "url": (it.findtext("link") or "").strip(),
                    "date": iso(it.findtext("pubDate") or it.findtext("dc:date", namespaces=NS)),
                    "summary": text(desc or enc, SUMMARY_LEN), "image": first_img(it, enc or desc),
                    "outlet": text(src.text) if src is not None and src.text else None})
    for it in root.iter("{%s}entry" % NS["atom"]):
        link = it.find("atom:link[@rel='alternate']", NS) or it.find("atom:link", NS)
        desc = it.findtext("atom:summary", default="", namespaces=NS) or it.findtext("atom:content", default="", namespaces=NS)
        out.append({"title": text(it.findtext("atom:title", namespaces=NS)), "url": link.get("href") if link is not None else "",
                    "date": iso(it.findtext("atom:published", namespaces=NS) or it.findtext("atom:updated", namespaces=NS)),
                    "summary": text(desc, SUMMARY_LEN), "image": first_img(it, desc), "outlet": None})
    return [a for a in out if a["title"] and a["url"].startswith("http")]


class Rules:
    def __init__(self, cfg):
        self.topics = {}
        for k, t in cfg["topics"].items():
            self.topics[k] = {"match": re.compile(t["match"], re.I),
                              "context": re.compile(t["context"], re.I) if t.get("context") else None,
                              "exclude": re.compile(t["exclude"], re.I) if t.get("exclude") else None}
        self.training = re.compile(cfg["training_words"], re.I)
        self.bad = re.compile(cfg["exclude_titles"], re.I)
        self.blocked = {b.lower() for b in cfg.get("blocked_sources", [])}

    def classify(self, art, feed):
        title, blob = art["title"], art["title"] + " " + (art.get("summary") or "")
        if self.bad.search(title) or (art.get("outlet") or "").lower() in self.blocked:
            return []
        if feed.get("require") and not re.search(feed["require"], blob, re.I):
            return []
        if not self.training.search(blob):
            return []
        hits = []
        for k, t in self.topics.items():
            if feed.get("topics") and k not in feed["topics"]:
                continue
            if t["exclude"] and t["exclude"].search(blob):
                continue
            # the title must carry the topic for general feeds; press articles may carry it in the summary
            where = blob if feed.get("kind") == "press" else title
            if not t["match"].search(where):
                continue
            if t["context"] and not t["context"].search(blob):
                continue
            hits.append(k)
        return hits


def clean_title(title, outlet):
    if outlet and title.endswith(" - " + outlet):
        title = title[: -len(outlet) - 3]
    return title.strip()


def key_for(title):
    return re.sub(r"[^a-z0-9]+", "", title.lower())[:90]


def feed_urls(feed, cfg, backfill):
    if feed.get("url"):
        yield feed["url"]
        return
    topics = feed.get("topics") or list(cfg["topics"])
    pages = max(1, backfill)
    for k in topics:
        for term in cfg["topics"][k].get("search", []):
            for p in range(1, pages + 1):
                u = feed["search"].replace("{q}", urllib.parse.quote_plus(term))
                yield u + (f"&paged={p}" if p > 1 else "")


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--backfill", type=int, default=1, help="pages per search feed (default 1)")
    args = ap.parse_args()
    cfg = json.load(open(CONFIG, encoding="utf-8"))
    rules = Rules(cfg)
    try:
        archive = json.load(open(ARCHIVE, encoding="utf-8"))
    except (OSError, ValueError):
        archive = {"articles": []}
    by_key = {key_for(a["title"]): a for a in archive["articles"]}
    by_url = {a["url"]: a for a in archive["articles"]}
    stamp, health, added = now_iso(), [], 0

    for feed in cfg["feeds"]:
        got = kept = 0
        err = None
        for u in feed_urls(feed, cfg, args.backfill):
            try:
                items = parse(fetch(u))
            except Exception as e:  # one bad feed never stops the build
                err = f"{type(e).__name__}: {e}"[:160]
                if feed.get("search"):
                    continue
                break
            got += len(items)
            for a in items:
                a["title"] = clean_title(a["title"], a.get("outlet"))
                topics = rules.classify(a, feed)
                if not topics:
                    continue
                outlet = a.get("outlet") or feed["name"]
                old = by_url.get(a["url"]) or by_key.get(key_for(a["title"]))
                if old:
                    old["topics"] = sorted(set(old["topics"]) | set(topics))
                    if not old.get("image") and a.get("image"):
                        old["image"] = a["image"]
                    continue
                rec = {"id": hashlib.sha1(a["url"].encode()).hexdigest()[:12], "title": a["title"], "url": a["url"],
                       "source": outlet, "date": a["date"] or stamp, "summary": a["summary"], "image": a.get("image"),
                       "topics": sorted(topics), "added": stamp}
                archive["articles"].append(rec)
                by_url[rec["url"]] = rec
                by_key[key_for(rec["title"])] = rec
                kept += 1
                added += 1
            if feed.get("search"):
                time.sleep(0.4)
        health.append({"name": feed["name"], "url": feed.get("url") or feed.get("search"), "items": got, "kept": kept,
                       "ok": err is None or got > 0, "error": err})
        print(f"{feed['name']:<36} items={got:<4} kept={kept:<3} {('ERR ' + err) if err else ''}")

    for a in archive["articles"]:  # Google News "summaries" just repeat the headline
        if a.get("summary") and key_for(a["summary"]).startswith(key_for(a["title"])[:40]):
            a["summary"] = ""
    hidden = set(cfg.get("hidden_urls", []))
    archive["articles"] = [a for a in archive["articles"] if a["url"] not in hidden and not rules.bad.search(a["title"])]
    arts = sorted(archive["articles"], key=lambda a: a.get("date") or "", reverse=True)
    archive["articles"] = arts
    archive["updated"] = stamp
    os.makedirs(os.path.dirname(ARCHIVE), exist_ok=True)
    with open(ARCHIVE, "w", encoding="utf-8") as f:
        json.dump(archive, f, ensure_ascii=False, indent=1)

    show, seen = [], set()
    for k in cfg["topics"]:
        for a in [x for x in arts if k in x["topics"]][:PER_TOPIC]:
            if a["id"] not in seen:
                seen.add(a["id"])
                show.append({x: a[x] for x in ("id", "title", "url", "source", "date", "summary", "image", "topics") if a.get(x)})
    show.sort(key=lambda a: a.get("date") or "", reverse=True)
    counts = {k: sum(1 for a in arts if k in a["topics"]) for k in cfg["topics"]}
    out = {"generated": stamp, "topics": {k: {"label": t["label"], "total": counts[k]} for k, t in cfg["topics"].items()},
           "sources": sorted({a["source"] for a in show}), "health": health, "articles": show}
    os.makedirs(os.path.dirname(OUT), exist_ok=True)
    with open(OUT, "w", encoding="utf-8") as f:
        json.dump(out, f, ensure_ascii=False, separators=(",", ":"))
    print(f"\n{added} new articles; archive {len(arts)}; per topic {counts}")


if __name__ == "__main__":
    sys.exit(main())
