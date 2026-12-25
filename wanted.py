#!/usr/bin/env python3
"""
Places people asked for in the app ("Add something missing").

    set -a; source .env.local; set +a
    python3 wanted.py                          # "yes" = approved in the app, then undecided
    python3 wanted.py --all
    python3 wanted.py --link                   # your private page in the app
    python3 wanted.py --close 12 added         # a source now covers it
    python3 wanted.py --close 13 no "Instagram only"
    python3 wanted.py --close 14 yes "no calendar; nights by hand"
"""
import argparse
import os
import sys

from refresh_all import with_db


def show(conn, every):
    with conn.cursor() as cur:
        cur.execute("SELECT to_regclass('place_requests')")
        if not cur.fetchone()[0]:
            return print("No requests yet.")
        cur.execute("""SELECT id, status, asks, name, link, note, created_at::date
                       FROM place_requests WHERE %s OR status IN ('open', 'yes')
                       ORDER BY status = 'yes' DESC, status = 'open' DESC, asks DESC, id""", (every,))
        rows = cur.fetchall()
    for id_, status, asks, name, link, note, day in rows:
        print(f"{id_:>4}  {status:<6} x{asks:<3} {day}  {name}  {link or '(no link)'}{f'  [{note}]' if note else ''}")
    if not rows:
        print("Nothing open.")


def close(conn, id_, status, note):
    with conn, conn.cursor() as cur:
        cur.execute("UPDATE place_requests SET status = %s, note = %s WHERE id = %s RETURNING name",
                    (status, note, id_))
        row = cur.fetchone()
    print(f"{row[0]}: {status}" if row else f"No request {id_}")


if __name__ == "__main__":
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    p.add_argument("--all", action="store_true")
    p.add_argument("--close", nargs="+", metavar=("ID", "added|yes|no"))
    p.add_argument("--link", action="store_true", help="print your private page's address")
    a = p.parse_args()
    if a.link:
        sys.exit(print(f"https://tlv-events.vercel.app/#/requests/{os.environ['REQUESTS_KEY']}"))
    if a.close:
        if len(a.close) not in (2, 3) or not a.close[0].isdigit() or a.close[1] not in ("added", "yes", "no"):
            p.error("--close ID added|yes|no [note]")
        with_db(close, int(a.close[0]), a.close[1], a.close[2] if len(a.close) > 2 else None)
    else:
        with_db(show, a.all)
