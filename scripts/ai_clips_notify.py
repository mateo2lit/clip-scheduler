"""Notify the person who submitted a finished project without logging recipient data."""
from datetime import datetime, timezone
import json
import os
import sys
import urllib.request
from uuid import UUID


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
    rows = get(project + "&select=user_id,notify_email,notify_email_sent_at,result_upload_ids")
    if not rows or rows[0].get("notify_email") is False or rows[0].get("notify_email_sent_at"):
        return
    row = rows[0]
    user = get("/auth/v1/admin/users/" + str(UUID(row["user_id"])))
    if not user.get("email"):
        return
    ready = bool(row.get("result_upload_ids"))
    title = "Your clips are ready" if ready else "Your moments are ready"
    message = ("Preview and schedule your clips." if ready else
               "If your clips still need cutting, open this on the computer with your video.")
    body = {"from": "notifications@clipdash.org", "to": user["email"], "subject": title,
            "html": f'<p>{message}</p><p><a href="https://clipdash.org/ai-clips/{job}">Open project</a></p>'}
    req = urllib.request.Request("https://api.resend.com/emails", json.dumps(body).encode(), headers={
        "Content-Type": "application/json", "Authorization": "Bearer " + env["RESEND_API_KEY"],
        "Idempotency-Key": "ai-clips-" + job})
    with send(req, timeout=15):
        pass

    # Record acceptance only after the provider succeeds. Its idempotency key
    # covers simultaneous workers while this write is in flight.
    req = urllib.request.Request(
        env["SUPABASE_URL"] + project + "&notify_email_sent_at=is.null",
        data=json.dumps({"notify_email_sent_at": datetime.now(timezone.utc).isoformat()}).encode(),
        method="PATCH", headers={"Authorization": "Bearer " + key, "apikey": key,
                                 "Content-Type": "application/json"})
    with send(req, timeout=15):
        pass


if __name__ == "__main__":
    try:
        notify(os.environ)
    except Exception:
        sys.exit("Could not send project notification")
