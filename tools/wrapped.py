#!/usr/bin/env python3
"""Monthly Wrapped: a 6-slide recap of last month, written to Life OS `wrapped/<YYYY-MM>`.

Run:  ~/Desktop/Personal/lifeos-app/.venv/bin/python ~/Desktop/Personal/lifeos-app/tools/wrapped.py [YYYY-MM] [--dry] [--keep "..."] [--improve "..."] [--focus "..."]

Default month = last month. The app shows "Your <Month> Wrapped is ready" on Home until he opens it
(and a replay link until the 7th). Built 29 Nov 2026 on Anton's ask: Spotify Wrapped for the month,
recurring wins, what to improve next month, 5 to 6 slides, ready on the 1st.
--keep / --improve / --focus let Claude write the last slide in his words (the scheduled task does this
after reading patterns.md). Without them the script fills it from the numbers.
"""
import calendar
import collections
import datetime as dt
import json
import sys

from lifeos import conn

NAMES = {"opener": "Talked to someone new", "date": "Date", "spont": "Spontaneous yes", "event": "Event",
         "gym": "Gym session", "padel": "Padel", "run": "Run", "read": "Reading", "fuel": "Fuel logged",
         "wake": "Wake logged", "weigh": "Weighed in", "note": "Notes captured", "gift": "Gift",
         "answer": "Malmasson question", "saved": "Kept a saving", "dwz": "Die with Zero", "post": "Posted"}


def arg(argv, name):
    return argv[argv.index(name) + 1] if name in argv else None


def main(argv):
    pos = [a for i, a in enumerate(argv) if not a.startswith("--") and (i == 0 or not argv[i - 1].startswith("--"))]
    if pos:
        y, m = map(int, pos[0].split("-"))
    else:
        t = dt.date.today().replace(day=1) - dt.timedelta(days=1)
        y, m = t.year, t.month
    mid = "%04d-%02d" % (y, m)
    month = calendar.month_name[m]
    nxt = calendar.month_name[m % 12 + 1]
    ndays = calendar.monthrange(y, m)[1]

    docs = collections.defaultdict(dict)
    with conn() as c, c.cursor() as cur:
        cur.execute("select col, id, data from public.docs where col = any(%s)",
                    (["wins", "tonight", "daily", "wake", "weights", "meta"],))
        for col, i, d in cur.fetchall():
            docs[col][i] = d
    inm = lambda d: str(d or "").startswith(mid)

    wins = [w for w in docs["wins"].values() if inm(w.get("date"))]
    xp = sum(int(w.get("xp") or 0) for w in wins)
    home = docs["meta"].get("home", {})
    total = int(home.get("xp") or 0) + sum(int(w.get("xp") or 0) for w in docs["wins"].values() if not w.get("synced"))
    lvl = ""
    for L in home.get("levels", []):
        if total >= L.get("xp", 0):
            lvl = "L%s %s" % (L.get("n"), L.get("title", ""))

    # recurring wins
    cnt = collections.Counter()
    for w in wins:
        k = w.get("key", "")
        if k in ("tonight",):
            continue
        cnt[w.get("label") if k == "habit" else NAMES.get(k, w.get("label") or k)] += 1
    top = [{"t": t, "v": "×%d" % n} for t, n in cnt.most_common(5)]

    # body
    runs = [w for w in wins if w.get("key") == "run"]
    km = round(sum(float(w.get("km") or 0) for w in runs), 1)
    gym = sum(1 for w in wins if w.get("key") in ("gym", "padel"))
    ws = sorted((d for i, d in docs["weights"].items() if inm(d.get("date") or i) and d.get("kg")), key=lambda d: d.get("date", ""))
    body_items = [{"t": "Runs", "v": str(len(runs))}, {"t": "Gym and padel", "v": str(gym)}]
    if len(ws) >= 2:
        body_items.append({"t": "Weight", "v": "%s → %s kg" % (ws[0]["kg"], ws[-1]["kg"])})
    elif ws:
        body_items.append({"t": "Weight", "v": "%s kg" % ws[-1]["kg"]})

    # tonight
    tn = sorted((i, d) for i, d in docs["tonight"].items() if inm(i) and d.get("done"))
    lines = [x.strip() for _, d in tn for x in d.get("wins", []) if x and x.strip()]
    picks = sorted(lines, key=len, reverse=True)[:3]

    # habits
    habs = (docs["meta"].get("habits") or {}).get("items") or []
    hab_rows = []
    for h in habs:
        n = sum(1 for i, d in docs["daily"].items() if inm(i) and h["id"] in (d.get("done") or []))
        hab_rows.append((n, h.get("t", h["id"])))
    breath = round(sum(float(d.get("breath") or 0) for i, d in docs["daily"].items() if inm(i)))
    wk = sorted(d.get("t") for i, d in docs["wake"].items() if inm(i) and d.get("t"))
    hab_items = [{"t": t, "v": "%d of %d days" % (n, ndays)} for n, t in sorted(hab_rows, reverse=True)]
    if wk:
        hab_items.append({"t": "Wake, typical", "v": wk[len(wk) // 2]})
    if breath:
        hab_items.append({"t": "Breathwork", "v": "%d min" % breath})

    best = max(hab_rows)[1] if hab_rows else (top[0]["t"] if top else "showing up")
    worst = min(hab_rows)[1] if hab_rows else "phone off at 21:00"
    keep = arg(argv, "--keep") or best
    improve = arg(argv, "--improve") or worst
    focus = arg(argv, "--focus") or (home.get("focus") or "")

    slides = [
        {"bg": "wg1", "kick": "Your %s Wrapped" % month, "big": "%d XP" % xp,
         "sub": "%d wins logged this month. You're %s." % (len(wins), lvl or "levelling up")},
        {"bg": "wg2", "kick": "On repeat", "big": top[0]["t"] if top else "Just getting started",
         "sub": "The wins you kept coming back to.", "items": top},
        {"bg": "wg3", "kick": "Body", "big": ("%s km" % km) if km else ("%d sessions" % gym),
         "sub": "Every run and session you logged.", "items": body_items},
        {"bg": "wg4", "kick": "Tonight", "big": "%d nights" % len(tn),
         "sub": "%d wins written down. A few of yours:" % len(lines), "items": [{"t": p} for p in picks]},
        {"bg": "wg5", "kick": "Habits", "big": "%d min" % breath if breath else "Daily row",
         "sub": "How the daily row went.", "items": hab_items},
        {"bg": "wg6", "kick": "Into %s" % nxt, "big": "One thing",
         "sub": focus, "items": [{"t": "Keep", "v": keep}, {"t": "Improve", "v": improve}]},
    ]
    doc = {"month": month, "id": mid, "slides": slides, "seen": False, "made": dt.datetime.now().isoformat(timespec="seconds")}
    if "--dry" in argv:
        print(json.dumps(doc, ensure_ascii=False, indent=1))
        return
    with conn() as c, c.cursor() as cur:
        cur.execute("insert into public.docs (col, id, data) values ('wrapped', %s, %s) "
                    "on conflict (col, id) do update set data = excluded.data", (mid, json.dumps(doc)))
        c.commit()
    print("Wrapped %s written: %d slides, %d XP" % (mid, len(slides), xp))


if __name__ == "__main__":
    main(sys.argv[1:])
