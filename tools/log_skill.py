#!/usr/bin/env python3
"""Log money spent on his skills (mentors, courses, communities) into meta/money.skillSpend.items.

  .venv/bin/python tools/log_skill.py "<name>" <eur> [--date YYYY-MM-DD] [--est] [--note "<why>"]
  .venv/bin/python tools/log_skill.py --list

Amounts are EUR, from a receipt when there is one; --est marks an estimate (the tile then shows ~).
The Money tile "On your skills" adds up the current month by itself. Use this, not log_buy.py, for
mentors: the Treasury already takes the monthly bets budget off, so a buy would count twice.
"""
import argparse, datetime as dt, json, sys, pathlib
sys.path.insert(0, str(pathlib.Path(__file__).resolve().parent))
import lifeos

p = argparse.ArgumentParser()
p.add_argument("what", nargs="?"); p.add_argument("eur", nargs="?", type=float)
p.add_argument("--date", default=dt.date.today().isoformat()); p.add_argument("--est", action="store_true")
p.add_argument("--note", default=""); p.add_argument("--list", action="store_true")
a = p.parse_args()
with lifeos.conn() as c, c.cursor() as k:
    k.execute("select data from docs where col='meta' and id='money' for update")
    sk = k.fetchone()[0].get("skillSpend") or {}
    items = sk.get("items") or []
    if not a.list:
        if not a.what or a.eur is None: p.error("need a name and an amount in EUR")
        dt.date.fromisoformat(a.date)
        if any(i["t"] == a.what and i["d"] == a.date and i["eur"] == a.eur for i in items): sys.exit("already logged")
        items.append({"d": a.date, "t": a.what, "eur": a.eur, **({"est": True} if a.est else {}), **({"note": a.note} if a.note else {})})
        items.sort(key=lambda i: i["d"])
        m = items[-1]["d"][:7]
        new = {"items": items, "v": round(sum(i["eur"] for i in items if i["d"][:7] == m)), "note": "this month"}
        k.execute("update docs set data = jsonb_set(data::jsonb,'{skillSpend}',%s::jsonb) where col='meta' and id='money'", (json.dumps(new, ensure_ascii=False),))
        c.commit()
for i in items: print(i["d"], f'€{i["eur"]:,.2f}', i["t"], "(estimate)" if i.get("est") else "", i.get("note", ""))
