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
         "training": r"train|drill"}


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
            out["categories"][key] = {"id": hit["id"], "name": hit["name"], "slug": hit["slug"]}
    # the topic-list embed only answers once "embed topics list" is switched on in the forum admin
    try:
        r = urllib.request.urlopen(urllib.request.Request(url + "/embed/topics?discourse_embed_id=check&per_page=1",
                                   headers={"User-Agent": "GlobalIncidentWatch/1.0", "Referer": "https://globalincidentwatch.com/"}), timeout=30)
        out["embed_ok"] = r.status == 200
    except Exception:
        out["embed_ok"] = False
    with open(OUT, "w", encoding="utf-8") as f:
        json.dump(out, f, indent=1)
    print("embed enabled:", out["embed_ok"], "| forum categories:", {k: v["name"] for k, v in out["categories"].items()} or "none matched yet")
    return 0


if __name__ == "__main__":
    sys.exit(main())
