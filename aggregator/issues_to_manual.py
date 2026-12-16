#!/usr/bin/env python3
"""Turn GitHub issues labeled 'approved' (made from the 'Report an incident'
form) into data/manual.json, which aggregate.py merges into the site.
Reads the issues from the GitHub API using GITHUB_TOKEN and GITHUB_REPOSITORY."""
import json, os, re, urllib.request

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
FEED = {"Tunnel fire / accident": "tunnel", "EV / lithium-ion battery incident": "ev",
        "Vehicle extrication / entrapment": "extrication"}
PREFIX = {"tunnel": "t", "ev": "e", "extrication": "x"}


def api(url):
    req = urllib.request.Request(url, headers={"Authorization": "Bearer " + os.environ["GITHUB_TOKEN"],
                                               "Accept": "application/vnd.github+json"})
    with urllib.request.urlopen(req, timeout=30) as r:
        return json.loads(r.read())


def fields(body):
    out, key = {}, None
    for line in (body or "").splitlines():
        m = re.match(r"^###\s+(.*)", line)
        if m:
            key = m.group(1).strip(); out[key] = []
        elif key is not None:
            out[key].append(line)
    return {k: "\n".join(v).strip() for k, v in out.items() if "\n".join(v).strip() not in ("", "_No response_")}


def num(s):
    m = re.search(r"\d+", s or "")
    return int(m.group()) if m else None


def main():
    repo = os.environ["GITHUB_REPOSITORY"]
    issues, page = [], 1
    while True:
        batch = api("https://api.github.com/repos/%s/issues?labels=approved&state=all&per_page=100&page=%d" % (repo, page))
        issues += [i for i in batch if "pull_request" not in i]
        if len(batch) < 100:
            break
        page += 1
    rows = []
    for i in issues:
        f = fields(i.get("body"))
        feed = FEED.get(f.get("Feed"))
        src = f.get("Source link", "").strip()
        if not feed or not src:
            continue
        # The source can be a link or just the reporting agency (e.g. "Morganville Fire Department").
        url = src if src.startswith(("http://", "https://")) else ""
        outlet = re.sub(r"^https?://(www\.)?([^/]+).*", r"\2", url) if url else src
        date = f.get("Date of incident", "")[:10]
        loc = f.get("Tunnel / road / city")
        rows.append({
            "id": "%s-sub%d" % (PREFIX[feed], i["number"]), "feed": feed,
            "title": f.get("Headline") or i["title"].replace("[Incident]", "").strip(),
            "summary": f.get("Summary", "")[:800], "url": url,
            "date": (date + "T00:00:00Z") if re.match(r"\d{4}-\d{2}-\d{2}$", date) else None,
            "country": f.get("Country"), "tunnel": loc if feed == "tunnel" else None, "location": loc,
            "dead": num(f.get("Deaths reported")), "injured": num(f.get("Injured reported")),
            "types": ["community report"], "issue": i["html_url"],
            "sources": [{"title": f.get("Headline", "") if url else "Reported by " + src, "url": url, "outlet": outlet}],
        })
    path = os.path.join(ROOT, "data", "manual.json")
    with open(path, "w", encoding="utf-8") as fh:
        json.dump(rows, fh, ensure_ascii=False, indent=1)
    print("%d approved submissions" % len(rows))


if __name__ == "__main__":
    main()
