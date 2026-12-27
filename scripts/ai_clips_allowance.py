"""Stops an AI Clips job whose video is longer than the minutes its team has left this month.

  ai_clips_allowance.py left OUT_FILE      writes the minutes left for JOB_ID (needs SUPABASE_URL and
                                           SUPABASE_SERVICE_ROLE_KEY in env)
  ai_clips_allowance.py check LEFT_FILE ERROR_FILE SECONDS
                                           exits 3, with a message for the user in ERROR_FILE, when a
                                           video of SECONDS is too long

An unknown length or allowance never stops a job. Prints no ids and no answers from the database:
run logs are public. The same rule as src/lib/aiClipMinutes.ts.
"""
import json
import math
import os
import sys
import urllib.parse
import urllib.request

MONTHLY_MINUTES = 300
# Lengths are rounded and cut on the way, so a job may be this much longer than what is left
TOLERANCE_MINUTES = 1
PAGE = 1000


def fetch_rows(query):
    key = os.environ["SUPABASE_SERVICE_ROLE_KEY"]
    req = urllib.request.Request(
        f"{os.environ['SUPABASE_URL']}/rest/v1/ai_clip_jobs?{urllib.parse.urlencode(query)}",
        headers={"Authorization": f"Bearer {key}", "apikey": key},
    )
    with urllib.request.urlopen(req, timeout=15) as resp:
        return json.loads(resp.read().decode())


def minutes_left(job_id, fetch=fetch_rows):
    """What the team can still use in the month the job was made, without the job itself."""
    job = fetch({"id": f"eq.{job_id}", "select": "team_id,created_at"})[0]
    used = 0.0
    offset = 0
    while True:
        rows = fetch({
            "team_id": f"eq.{job['team_id']}", "status": "neq.failed", "id": f"neq.{job_id}",
            "created_at": f"gte.{job['created_at'][:7]}-01T00:00:00Z",
            "select": "source_duration_minutes", "order": "id", "limit": PAGE, "offset": offset,
        })
        used += sum(float(r.get("source_duration_minutes") or 0) for r in rows)
        if len(rows) < PAGE:
            return max(0.0, MONTHLY_MINUTES - used)
        offset += PAGE


def number(text):
    try:
        value = float(text)
    except (TypeError, ValueError):
        return None
    return value if math.isfinite(value) else None


def too_long_message(seconds, left):
    """The message for the user, or None when the job may go on."""
    seconds, left = number(seconds), number(left)
    if seconds is None or left is None or seconds / 60 <= left + TOLERANCE_MINUTES:
        return None
    return (f"This video is {math.ceil(seconds / 60)} minutes long, and your team has {math.floor(left)} minutes "
            "of AI Clips left this month. No minutes were used. Try a shorter video.")


def main(argv):
    if len(argv) == 2 and argv[0] == "left":
        try:
            left = minutes_left(os.environ["JOB_ID"])
        except Exception as e:
            print(f"Couldn't read the minutes left ({type(e).__name__}); the length won't be checked")
            return 0
        with open(argv[1], "w", encoding="utf-8") as f:
            f.write(str(left))
        print(f"Minutes left this month: {left:.0f}")
        return 0
    if len(argv) == 4 and argv[0] == "check":
        try:
            with open(argv[1], encoding="utf-8") as f:
                left = f.read().strip()
        except FileNotFoundError:
            left = None
        message = too_long_message(argv[3], left)
        if message is None:
            return 0
        with open(argv[2], "w", encoding="utf-8") as f:
            f.write(message)
        print("The video is longer than the minutes left")
        return 3
    print("usage: ai_clips_allowance.py left OUT | check LEFT ERROR SECONDS", file=sys.stderr)
    return 2


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
