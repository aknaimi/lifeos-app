"""Put a win in the jar right away (27 Dec 2026, his ask: "win jar should always update fast").
Usage: add_win.py "<win, under 10 words>" ["<one line why it counts>"] [--date YYYY-MM-DD] [--show]
--show = goes in the Wins scrapbook (never money or love); without it, only the cookie jar on Think.
A win he deleted never comes back: every title added is remembered in meta/winsAdded."""
import argparse, datetime as dt, json, re, sys, pathlib
sys.path.insert(0, str(pathlib.Path(__file__).parent)); import lifeos
p = argparse.ArgumentParser(); p.add_argument("t"); p.add_argument("n", nargs="?", default=""); p.add_argument("--date", default=dt.date.today().isoformat()); p.add_argument("--show", action="store_true"); a = p.parse_args()
if re.search(r"[€£$]\s?\d|\d\s?[kKmM]?\s?(?:€|£|euros?\b|EUR\b|pounds\b)", a.t + " " + a.n): sys.exit("No amounts in wins. Say it without the figure.")
dt.date.fromisoformat(a.date); slug = re.sub(r"[^a-z0-9]+", "-", a.t.lower()).strip("-")[:50]
with lifeos.conn() as c, c.cursor() as k:
    def get(col, i):
        k.execute("select data from docs where col=%s and id=%s", (col, i)); r = k.fetchone(); return r[0] if r else None
    def put(col, i, d): k.execute("insert into docs(col,id,data) values(%s,%s,%s::jsonb) on conflict (col,id) do update set data=excluded.data", (col, i, json.dumps(d, ensure_ascii=False)))
    seen = (get("meta", "winsAdded") or {}).get("ids", []); jar = [x["t"].lower() for x in (get("meta", "cookies") or {}).get("list", [])]
    if slug in seen or get("scraps", slug) or a.t.lower() in jar: sys.exit("Already added once (or he deleted it): " + a.t)
    d = {"t": a.t, "n": a.n, "date": a.date, "at": a.date + "T12:00:00Z", "src": "claude"}
    d["show"] = a.show
    put("scraps", slug, d); put("meta", "winsAdded", {"ids": seen + [slug]}); c.commit(); print("In the jar:", a.t)
