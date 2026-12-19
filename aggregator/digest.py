#!/usr/bin/env python3
"""Global Incident Watch - daily email digest.

Builds the day's digest from the site data (incidents added in the last 24 hours,
per feed, plus new training articles), saves it to the site, and emails it to
subscribers through Buttondown when a BUTTONDOWN_API_KEY is set.

  site/digest/YYYY-MM-DD.html   the digest as a web page (archive)
  site/data/digests.json        list of digests for the site
  site/digest.xml               RSS feed, one item per day (for RSS-to-email tools)

Standard library only. Run:
  python3 aggregator/digest.py              build only
  python3 aggregator/digest.py --send       build and send (needs BUTTONDOWN_API_KEY)
  python3 aggregator/digest.py --send --test   send as a draft you can preview in Buttondown
"""
import argparse, datetime as dt, html, json, os, sys, urllib.error, urllib.request
from email.utils import format_datetime

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SITE = os.path.join(ROOT, "site")
SITE_URL = "https://globalincidentwatch.com/"
PER_FEED = 10
FEEDS = [("extrication", "Vehicle extrication (GVEI)", "#d99a17"),
         ("tunnel", "Tunnel fires & accidents", "#e8731a"),
         ("ev", "EV & lithium-ion battery incidents", "#1a8fd0")]
TOPIC = {"extrication": "Extrication", "tunnel": "Tunnel", "ev": "EV / battery"}
e = lambda s: html.escape(str(s or ""), quote=True)


def load(path, default):
    try:
        with open(path, encoding="utf-8") as f:
            return json.load(f)
    except (OSError, ValueError):
        return default


def ts(s):
    try:
        return dt.datetime.fromisoformat(str(s).replace("Z", "+00:00"))
    except (TypeError, ValueError):
        return None


def build(now):
    since = now - dt.timedelta(hours=24)
    inc = load(os.path.join(SITE, "data", "incidents.json"), {}).get("incidents", [])
    fresh = [r for r in inc if (ts(r.get("ingested") or r.get("first_seen") or r.get("date")) or since) > since]
    arts = load(os.path.join(ROOT, "data", "training_archive.json"), {}).get("articles", [])
    new_arts = sorted([a for a in arts if (ts(a.get("added")) or since) > since and (ts(a.get("date")) or since) > now - dt.timedelta(days=21)],
                      key=lambda a: a.get("date") or "", reverse=True)[:6]

    sections, counts = [], {}
    for key, label, color in FEEDS:
        rows = [r for r in fresh if r.get("feed") == key]
        counts[key] = len(rows)
        rows.sort(key=lambda r: ((r.get("dead") or 0) * 10 + (r.get("injured") or 0) + len(r.get("sources") or []), r.get("date") or ""), reverse=True)
        items = []
        for r in rows[:PER_FEED]:
            where = ", ".join(x for x in [r.get("tunnel"), r.get("country")] if x)
            facts = [f"{r['dead']} dead" if r.get("dead") else "", f"{r['injured']} injured" if r.get("injured") else "", r.get("vehicle") or ""]
            meta = " · ".join(x for x in [where] + facts if x)
            link = f"{SITE_URL}#/incident/{r['id']}"
            items.append(f'<tr><td style="padding:10px 0;border-bottom:1px solid #edf0f4">'
                         f'<a href="{e(link)}" style="color:#091629;font-weight:600;text-decoration:none;font-size:15px;line-height:1.35">{e(r.get("title"))}</a>'
                         f'{f"<div style=\"color:#5b6678;font-size:13px;margin-top:3px\">{e(meta)}</div>" if meta else ""}</td></tr>')
        more = len(rows) - PER_FEED
        body = "".join(items) if items else '<tr><td style="padding:10px 0;color:#5b6678;font-size:14px">No new incidents reported in the last 24 hours.</td></tr>'
        if more > 0:
            body += f'<tr><td style="padding:10px 0"><a href="{SITE_URL}#/{key}" style="color:#1a3460;font-size:14px">+ {more} more on the site &rarr;</a></td></tr>'
        sections.append(f'<h2 style="font-family:Arial,sans-serif;font-size:18px;margin:28px 0 4px;padding-left:10px;border-left:5px solid {color};color:#091629">{e(label)} '
                        f'<span style="font-weight:400;color:#5b6678;font-size:14px">({len(rows)} new)</span></h2>'
                        f'<table role="presentation" width="100%" cellpadding="0" cellspacing="0">{body}</table>')

    if new_arts:
        items = "".join(f'<tr><td style="padding:10px 0;border-bottom:1px solid #edf0f4"><a href="{e(a["url"])}" style="color:#091629;font-weight:600;text-decoration:none;font-size:15px">{e(a["title"])}</a>'
                        f'<div style="color:#5b6678;font-size:13px;margin-top:3px">{e(a["source"])} · {e(", ".join(TOPIC.get(t, t) for t in a["topics"]))}</div></td></tr>' for a in new_arts)
        sections.append(f'<h2 style="font-family:Arial,sans-serif;font-size:18px;margin:28px 0 4px;padding-left:10px;border-left:5px solid #2f8f73;color:#091629">New training articles</h2>'
                        f'<table role="presentation" width="100%" cellpadding="0" cellspacing="0">{items}</table>'
                        f'<p style="margin:10px 0 0"><a href="{SITE_URL}#/training" style="color:#1a3460;font-size:14px">All training articles &rarr;</a></p>')

    total = sum(counts.values())
    day = now.astimezone(dt.timezone(dt.timedelta(hours=-5))).strftime("%A, %B %-d, %Y")
    short = now.astimezone(dt.timezone(dt.timedelta(hours=-5))).strftime("%b %-d")
    subject = (f"GIW Daily · {short}: {total} new incident{'s' if total != 1 else ''} "
               f"({counts['extrication']} extrication, {counts['tunnel']} tunnel, {counts['ev']} EV/battery)")
    inner = (f'<p style="font-size:15px;color:#243047;margin:0 0 6px">{e(day)}</p>'
             f'<p style="font-size:15px;color:#243047;margin:0">{total} incident{"s" if total != 1 else ""} added to Global Incident Watch in the last 24 hours. '
             f'Tap any headline for sources, details and the discussion thread.</p>' + "".join(sections) +
             f'<p style="margin:30px 0 0;text-align:center"><a href="{SITE_URL}" style="background:#f2b33d;color:#091629;font-weight:700;padding:12px 22px;border-radius:6px;text-decoration:none;display:inline-block">Open the live map</a></p>'
             f'<p style="font-size:12px;color:#7a8496;margin:26px 0 0">Incidents are gathered automatically from fire service releases and news in many languages. Always confirm details with the original source. '
             f'Seen something the feeds missed? <a href="{SITE_URL}#/report" style="color:#5b6678">Report an incident</a>.</p>')
    email_html = (f'<div style="max-width:640px;margin:0 auto;font-family:Arial,Helvetica,sans-serif;color:#091629">'
                  f'<div style="background:#091629;padding:18px 22px;border-bottom:4px solid #f2b33d"><a href="{SITE_URL}" style="color:#fff;text-decoration:none;font-size:20px;font-weight:700">Global Incident Watch</a>'
                  f'<div style="color:#a9b6cc;font-size:13px">Daily digest · extrication · tunnels · EV &amp; batteries</div></div>'
                  f'<div style="padding:20px 22px;background:#ffffff">{inner}</div></div>')
    return subject, email_html, total, counts, len(new_arts)


def save(now, subject, email_html, total, counts, n_arts):
    day = now.astimezone(dt.timezone(dt.timedelta(hours=-5))).strftime("%Y-%m-%d")
    os.makedirs(os.path.join(SITE, "digest"), exist_ok=True)
    page = (f'<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">'
            f'<title>{e(subject)}</title><link rel="icon" href="../assets/img/giw-mark.svg"><meta name="robots" content="noindex"></head>'
            f'<body style="margin:0;background:#eef1f5;padding:20px 0">{email_html}'
            f'<p style="text-align:center;font-family:Arial,sans-serif;font-size:13px;margin:18px"><a href="{SITE_URL}#/subscribe">Get this by email every morning</a> · <a href="{SITE_URL}">globalincidentwatch.com</a></p></body></html>')
    with open(os.path.join(SITE, "digest", f"{day}.html"), "w", encoding="utf-8") as f:
        f.write(page)
    idx_path = os.path.join(SITE, "data", "digests.json")
    idx = [d for d in load(idx_path, []) if d.get("day") != day]
    idx.insert(0, {"day": day, "subject": subject, "total": total, "counts": counts, "articles": n_arts, "url": f"digest/{day}.html"})
    idx = idx[:120]
    with open(idx_path, "w", encoding="utf-8") as f:
        json.dump(idx, f, ensure_ascii=False, indent=1)
    items = "".join(f'<item><title>{e(d["subject"])}</title><link>{SITE_URL}{d["url"]}</link><guid isPermaLink="true">{SITE_URL}{d["url"]}</guid>'
                    f'<pubDate>{format_datetime(dt.datetime.fromisoformat(d["day"] + "T11:00:00+00:00"))}</pubDate>'
                    + (f'<description><![CDATA[{email_html}]]></description>' if d["day"] == day else f'<description>{e(d["subject"])}</description>')
                    + '</item>' for d in idx[:30])
    rss = (f'<?xml version="1.0" encoding="UTF-8"?><rss version="2.0"><channel><title>Global Incident Watch — Daily digest</title>'
           f'<link>{SITE_URL}</link><description>Daily summary of new tunnel, EV and vehicle extrication incidents worldwide, plus new training articles.</description>'
           f'<language>en</language>{items}</channel></rss>')
    with open(os.path.join(SITE, "digest.xml"), "w", encoding="utf-8") as f:
        f.write(rss)
    return day


def send(subject, email_html, test):
    key = os.environ.get("BUTTONDOWN_API_KEY", "").strip()
    if not key:
        print("BUTTONDOWN_API_KEY not set; digest saved but not emailed.")
        return 0
    body = json.dumps({"subject": subject, "body": "<!-- buttondown-editor-mode: fancy -->" + email_html,
                       "status": "draft" if test else "about_to_send"}).encode()
    req = urllib.request.Request("https://api.buttondown.com/v1/emails", data=body, method="POST",
                                 headers={"Authorization": f"Token {key}", "Content-Type": "application/json",
                                          "X-Buttondown-Live-Dangerously": "true", "User-Agent": "GlobalIncidentWatch/1.0"})
    try:
        with urllib.request.urlopen(req, timeout=60) as r:
            print("Buttondown:", r.status, "draft created" if test else "queued for sending")
    except urllib.error.HTTPError as err:
        print("Buttondown error", err.code, err.read().decode()[:500])
        return 1
    return 0


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--send", action="store_true")
    ap.add_argument("--test", action="store_true", help="create a draft instead of sending")
    a = ap.parse_args()
    now = dt.datetime.now(dt.timezone.utc)
    subject, email_html, total, counts, n_arts = build(now)
    day = save(now, subject, email_html, total, counts, n_arts)
    print(f"{day}: {subject}")
    return send(subject, email_html, a.test) if a.send else 0


if __name__ == "__main__":
    sys.exit(main())
