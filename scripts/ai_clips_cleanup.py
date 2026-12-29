"""Release a temporary small-file source only after the project has closed."""
import json
import os
import sys
from time import sleep
from urllib.request import Request, urlopen
from uuid import UUID


def cleanup(env, send=urlopen, wait=sleep):
    job = str(UUID(env["JOB_ID"]))
    key = env["SUPABASE_SERVICE_ROLE_KEY"]
    project = ("/rest/v1/ai_clip_jobs?id=eq." + job
               + "&processing_path=eq.small&source_bucket=eq.clips&status=in.(done,failed)")

    def call(path, method="GET", payload=None):
        data = None if payload is None else json.dumps(payload).encode()
        req = Request(env["SUPABASE_URL"] + path, method=method, data=data, headers={
            "Authorization": "Bearer " + key, "apikey": key, "Content-Type": "application/json"})
        with send(req, timeout=10) as response:
            if not 200 <= response.status < 300:
                raise OSError("Request refused")
            return json.load(response) if method == "GET" else None

    for delay in (0, 2, 5):
        if delay:
            wait(delay)
        try:
            rows = call(project + "&select=team_id,source_file_path,source_url,status,result_upload_ids")
            if not rows or rows[0].get("source_url"):
                return
            row = rows[0]
            team = str(UUID(row["team_id"]))
            path = f"{team}/ai_source_{job}.mp4"
            if row.get("source_file_path") != path:
                return
            # Playback, caption rendering and scheduling use the saved clips.
            if row["status"] != "failed" and not (row["status"] == "done" and row.get("result_upload_ids")):
                return
            if call("/rest/v1/uploads?bucket=eq.clips&file_path=eq." + path + "&select=id&limit=1") != []:
                return
            call("/storage/v1/object/clips", "DELETE", {"prefixes": [path]})
            call(project + "&team_id=eq." + team + "&source_file_path=eq." + path,
                 "PATCH", {"source_file_path": ""})
            return
        except (OSError, ValueError):
            if delay == 5:
                raise


if __name__ == "__main__":
    try:
        cleanup(os.environ)
    except Exception:
        sys.exit("Temporary source cleanup deferred to the nightly job")
