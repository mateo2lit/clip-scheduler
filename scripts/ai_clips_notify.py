"""Notify the person who submitted a finished project without logging recipient data."""
from datetime import datetime, timedelta, timezone
from http.client import HTTPException
import json
import os
import sys
import time
import urllib.error
import urllib.request
from uuid import UUID


def retry(action):
    """Bound retries to this completion run. Permanent refusals are final."""
    for attempt in range(3):
        delay = 2 ** attempt
        try:
            return action()
        except urllib.error.HTTPError as error:
            error.close()
            if attempt == 2 or error.code not in (408, 425, 429, 500, 502, 503, 504):
                raise
            after = (error.headers or {}).get("Retry-After")
            if after and after.isdecimal():
                delay = max(delay, int(after))
                if delay > 30:
                    raise
        except (OSError, HTTPException, json.JSONDecodeError, UnicodeDecodeError):
            if attempt == 2:
                raise
        time.sleep(delay)


def notify(env, send=urllib.request.urlopen):
    if not env.get("RESEND_API_KEY"):
        return
    job = str(UUID(env["JOB_ID"]))
    key = env["SUPABASE_SERVICE_ROLE_KEY"]

    def get(path):
        req = urllib.request.Request(env["SUPABASE_URL"] + path, headers={
            "Authorization": "Bearer " + key, "apikey": key})
        with send(req, timeout=15) as r:
            return json.load(r)

    project = "/rest/v1/ai_clip_jobs?id=eq." + job + "&status=eq.done"
    # Both workflows update this timestamp as they finish. Never replay a
    # backlog of unmarked jobs whose original delivery cannot be established.
    delivery = None

    def deliver():
        nonlocal delivery
        cutoff = (datetime.now(timezone.utc) - timedelta(minutes=15)).strftime("%Y-%m-%dT%H:%M:%SZ")
        rows = get(project + "&notify_email=eq.true&notify_email_sent_at=is.null&updated_at=gte." + cutoff
                   + "&select=user_id,notify_email,notify_email_sent_at,result_upload_ids")
        if not rows or rows[0].get("notify_email") is False or rows[0].get("notify_email_sent_at"):
            return None
        row = rows[0]
        owner = str(UUID(row["user_id"]))
        user = get("/auth/v1/admin/users/" + owner)
        if not user.get("email"):
            return None
        ready = bool(row.get("result_upload_ids"))
        title = "Your clips are ready" if ready else "Your moments are ready"
        message = ("Preview and schedule your clips." if ready else
                   "If your clips still need cutting, open this on the computer with your video.")
        body = {"from": "notifications@clipdash.org", "to": user["email"], "subject": title,
                "html": f'<p>{message}</p><p><a href="https://clipdash.org/ai-clips/{job}">Open project</a></p>'}
        payload = json.dumps(body).encode()
        # A dropped reply can mean delivery already succeeded. Retry only
        # the identical message to the same owner under the same key.
        if delivery is not None and delivery != (owner, payload):
            return None
        delivery = (owner, payload)
        req = urllib.request.Request("https://api.resend.com/emails", payload, headers={
            "Content-Type": "application/json", "Authorization": "Bearer " + env["RESEND_API_KEY"],
            "Idempotency-Key": "ai-clips-" + job})
        with send(req, timeout=15):
            return owner

    recipient = retry(deliver)
    if not recipient:
        return

    # Record acceptance only after the provider succeeds. Its idempotency key
    # covers simultaneous workers while this write is in flight.
    req = urllib.request.Request(
        env["SUPABASE_URL"] + project + "&user_id=eq." + recipient + "&notify_email_sent_at=is.null",
        data=json.dumps({"notify_email_sent_at": datetime.now(timezone.utc).isoformat()}).encode(),
        method="PATCH", headers={"Authorization": "Bearer " + key, "apikey": key,
                                 "Content-Type": "application/json"})

    def mark_sent():
        with send(req, timeout=15):
            pass

    retry(mark_sent)


if __name__ == "__main__":
    try:
        notify(os.environ)
    except Exception:
        sys.exit("Could not send project notification")
