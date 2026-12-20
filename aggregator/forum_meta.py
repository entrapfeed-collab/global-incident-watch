#!/usr/bin/env python3
"""Finds the forum categories for each topic so the site can show matching
forum discussions. Matches Discourse category names by keyword and writes
site/data/forum.json. Runs hourly; a new forum category shows up on the site
on the next run. Standard library only."""
import json, os, re, sys, urllib.request

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
CFG = os.path.join(ROOT, "site", "assets", "js", "config.js")
OUT = os.path.join(ROOT, "site", "data", "forum.json")
RULES = {"extrication": r"extricat|vehicle rescue|gvei|mvc",
         "tunnel": r"tunnel",
         "ev": r"\bev\b|electric|lithium|batter",
         "training": r"train|drill",
         "articles": r"^articles?\b|editorial|commentary|feature"}


def get(url):
    return json.load(urllib.request.urlopen(urllib.request.Request(url, headers={"User-Agent": "GlobalIncidentWatch/1.0"}), timeout=30))


def articles(url, cat, n):
    try:
        d = get(f"{url}/c/{cat['slug']}/{cat['id']}/l/latest.json")
    except Exception:
        return []
    rows = [t for t in d.get("topic_list", {}).get("topics", [])
            if t["id"] != cat.get("about_id") and not re.match(r"about the .+ category$", t["title"], re.I)]
    rows.sort(key=lambda t: t.get("created_at") or "", reverse=True)
    out = []
    for t in rows[:n]:
        a = {"id": t["id"], "title": re.sub(r"\s*:[a-z_]+:", "", t["title"]).strip(), "url": f"{url}/t/{t['slug']}/{t['id']}",
             "created": t.get("created_at"), "last": t.get("last_posted_at"), "replies": t.get("reply_count", 0),
             "views": t.get("views", 0), "excerpt": "", "image": t.get("image_url") or "", "author": ""}
        try:
            p = get(f"{url}/t/{t['id']}.json")["post_stream"]["posts"][0]
            a["author"] = p.get("name") or p.get("username") or ""
            html = p.get("cooked") or ""
            if not a["image"]:
                im = re.search(r'<img(?![^>]*class="[^"]*(?:emoji|avatar|site-icon))[^>]*src="([^"]+)"', html)
                a["image"] = im.group(1) if im else ""
            body = re.sub(r"<aside.*?</aside>", " ", html, flags=re.S)
            paras = [p for p in re.findall(r"<p>(.*?)</p>", body, flags=re.S)
                     if not re.fullmatch(r"\s*(<em>.*?</em>|<i>.*?</i>|<div.*|<img[^>]*>|<a[^>]*><img.*)\s*", re.sub(r"<br\s*/?>", "", p), flags=re.S)]
            txt = re.sub(r"<[^>]+>", " ", " ".join(paras) or body)
            txt = re.sub(r"\s+", " ", txt.replace("&amp;", "&").replace("&nbsp;", " ").replace("&#39;", "'").replace("&quot;", '"')).strip()
            a["excerpt"] = txt[:280] + ("…" if len(txt) > 280 else "")
        except Exception:
            pass
        if a["image"].startswith("/") and not a["image"].startswith("//"):
            a["image"] = url + a["image"]
        out.append(a)
    return out


def main():
    m = re.search(r'forum:\s*\{\s*url:\s*"([^"]+)"', open(CFG, encoding="utf-8").read())
    if not m:
        print("no forum url in config.js"); return 0
    url = m.group(1).rstrip("/")
    req = urllib.request.Request(url + "/categories.json", headers={"User-Agent": "GlobalIncidentWatch/1.0"})
    cats = json.load(urllib.request.urlopen(req, timeout=30))["category_list"]["categories"]
    out = {"url": url, "categories": {}}
    for key, rx in RULES.items():
        hit = next((c for c in cats if re.search(rx, c["name"] + " " + c["slug"], re.I)), None)
        if hit:
            out["categories"][key] = {"id": hit["id"], "name": hit["name"], "slug": hit["slug"],
                                      "about_id": int(m2.group(1)) if (m2 := re.search(r"/(\d+)$", hit.get("topic_url") or "")) else None}
    # the topic-list embed only answers once "embed topics list" is switched on in the forum admin
    try:
        r = urllib.request.urlopen(urllib.request.Request(url + "/embed/topics?discourse_embed_id=check&per_page=1",
                                   headers={"User-Agent": "GlobalIncidentWatch/1.0", "Referer": "https://globalincidentwatch.com/"}), timeout=30)
        out["embed_ok"] = r.status == 200
    except Exception:
        out["embed_ok"] = False
    # topic lists the site renders in its own style (works on every Discourse plan)
    def topics(path, n):
        try:
            d = json.load(urllib.request.urlopen(urllib.request.Request(url + path, headers={"User-Agent": "GlobalIncidentWatch/1.0"}), timeout=30))
        except Exception:
            return []
        names = {c["id"]: c["name"] for c in cats}
        out_t = []
        for t in d.get("topic_list", {}).get("topics", [])[:n]:
            ex = re.sub(r":[a-z_]+:", "", re.sub(r"\s+", " ", (t.get("excerpt") or "").replace("&hellip;", "…"))).strip()
            out_t.append({"title": re.sub(r"\s*:[a-z_]+:", "", t["title"]).strip(), "url": f"{url}/t/{t['slug']}/{t['id']}",
                          "replies": t.get("reply_count", 0), "views": t.get("views", 0), "last": t.get("last_posted_at"),
                          "category": names.get(t.get("category_id"), ""), "excerpt": ex[:180], "pinned": bool(t.get("pinned"))})
        return out_t
    out["latest"] = topics("/latest.json", 12)
    for key, c in out["categories"].items():
        c["topics"] = topics(f"/c/{c['slug']}/{c['id']}/l/latest.json", 6)
    # front-page articles: newest first, with an excerpt, cover image and author from each first post
    art = out["categories"].get("articles")
    if art:
        art["topics"] = articles(url, art, 6)
    with open(OUT, "w", encoding="utf-8") as f:
        json.dump(out, f, indent=1)
    print("embed enabled:", out["embed_ok"], "| forum categories:", {k: v["name"] for k, v in out["categories"].items()} or "none matched yet")
    return 0


if __name__ == "__main__":
    sys.exit(main())
