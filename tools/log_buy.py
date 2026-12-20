#!/usr/bin/env python3
"""Log a purchase Anton names in any chat into Life OS (collection `buys`).

  ~/Desktop/Personal/lifeos-app/.venv/bin/python ~/Desktop/Personal/lifeos-app/tools/log_buy.py "Emma pillow" 70
  ... log_buy.py "Spa voucher" 160 --cur GBP --date 2026-12-18
  ... log_buy.py "Sleep pillow + reading cushion" 215 --plan     (already in the 2027 forecast plan)
  ... log_buy.py --list [YYYY-MM]                                  (show a month's buys)

Each buy is one doc: {t, eur, amount, cur, date, at, src, plan}. GBP and USD are converted to EUR
at a rough fixed rate (estimate, good enough for the Treasury). The Money room and the Treasury
read this collection; a buy not marked --plan comes off the forecast cash.
"""
import argparse
import datetime as dt
import json
import pathlib
import re
import subprocess
import sys

ROOT = pathlib.Path(__file__).resolve().parent.parent
PY = str(ROOT / ".venv" / "bin" / "python")
TOOL = str(ROOT / "tools" / "lifeos.py")
RATE = {"EUR": 1.0, "GBP": 1.18, "USD": 0.92}


def slug(s):
    return re.sub(r"[^a-z0-9]+", "-", s.lower()).strip("-")[:40]


def main():
    p = argparse.ArgumentParser()
    p.add_argument("what", nargs="?")
    p.add_argument("amount", nargs="?", type=float)
    p.add_argument("--cur", default="EUR")
    p.add_argument("--date", default=dt.date.today().isoformat())
    p.add_argument("--plan", action="store_true", help="already counted in the forecast plan")
    p.add_argument("--src", default="claude-code")
    p.add_argument("--list", nargs="?", const=dt.date.today().isoformat()[:7])
    a = p.parse_args()
    if a.list:
        out = subprocess.check_output([PY, TOOL, "list", "buys"], text=True)
        rows = [json.loads(l) for l in out.splitlines() if l.strip()]
        rows = [r for r in rows if r["data"].get("date", "").startswith(a.list)]
        for r in rows:
            d = r["data"]
            print(f'{d["date"]}  €{d["eur"]:>8,.0f}  {d["t"]}{"  (in plan)" if d.get("plan") else ""}')
        print(f'{len(rows)} buys, €{sum(r["data"]["eur"] for r in rows):,.0f}')
        return
    if not a.what or a.amount is None:
        sys.exit("Usage: log_buy.py \"what\" amount [--cur GBP] [--date YYYY-MM-DD] [--plan]")
    cur = a.cur.upper()
    if cur not in RATE:
        sys.exit("Currency must be one of " + ", ".join(RATE))
    doc = {"t": a.what, "eur": round(a.amount * RATE[cur], 2), "amount": a.amount, "cur": cur,
           "date": a.date, "at": dt.datetime.now().isoformat(timespec="seconds"), "src": a.src, "plan": a.plan}
    did = f"{a.date}-{slug(a.what)}"
    subprocess.check_call([PY, TOOL, "set", "buys", did, json.dumps(doc, ensure_ascii=False)], stdout=subprocess.DEVNULL)
    print(f"Logged in Life OS Money: {a.what}, €{doc['eur']:,.0f} on {a.date}" + (" (in plan)" if a.plan else ""))


if __name__ == "__main__":
    main()
