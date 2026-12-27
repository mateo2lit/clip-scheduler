"""Publish complete clips in rank order while the next one encodes."""
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timezone
from pathlib import Path
import json
import os
import subprocess
import time
import urllib.request
import uuid


class Closed(Exception):
    pass


def retry(action):
    for attempt in range(3):
        try:
            return action()
        except Closed:
            raise
        except Exception:
            if attempt == 2:
                raise
            time.sleep(2 ** attempt)


def encode(source, path, start, end):
    subprocess.run([
        "ffmpeg", "-nostdin", "-loglevel", "error", "-ss", str(start), "-i", str(source),
        "-t", str(end - start), "-map", "0:v:0", "-map", "0:a:0?",
        "-c:v", "libx264", "-preset", "veryfast", "-crf", "20", "-pix_fmt", "yuv420p",
        "-c:a", "aac", "-b:a", "160k", "-ar", "48000", "-ac", "2", "-movflags", "+faststart",
        str(path), "-y"], check=True, timeout=600, capture_output=True)
    if not path.stat().st_size:
        raise ValueError("Empty clip")


class Storage:
    def __init__(self, env):
        self.env = env
        self.job = str(uuid.UUID(env["JOB_ID"]))
        self.project = "/rest/v1/ai_clip_jobs?id=eq." + self.job + "&status=eq.cutting"

    def request(self, url, method="GET", data=None, headers=None):
        key = self.env["SERVICE_KEY"]
        req = urllib.request.Request(self.env["SUPABASE_URL"] + url, method=method, data=data,
            headers={"Authorization": "Bearer " + key, "apikey": key,
                     "Content-Type": "application/json", **(headers or {})})
        with urllib.request.urlopen(req, timeout=180) as response:
            return response.read()

    def active(self):
        if not json.loads(self.request(self.project + "&select=id")):
            raise Closed()

    def publish(self, results):
        data = {**results, "updated_at": datetime.now(timezone.utc).isoformat(),
                "clips_generated": len(results["result_upload_ids"])}
        if not json.loads(self.request(self.project + "&select=id", "PATCH", json.dumps(data).encode(),
                                       {"Prefer": "return=representation"})):
            raise Closed()

    def save(self, path, index, upload_id):
        self.active()
        team = self.env["TEAM_ID"]
        key = f"{team}/ai_{self.job}_{index}.mp4"
        with path.open("rb") as stream:
            self.request("/storage/v1/object/clips/" + key, "POST", stream,
                         {"Content-Type": "video/mp4", "x-upsert": "true",
                          "Content-Length": str(path.stat().st_size)})
        row = {"team_id": team, "user_id": self.env["USER_ID"], "id": upload_id,
               "bucket": "clips", "file_path": key, "file_size": path.stat().st_size,
               "storage_deleted": False}
        self.request("/rest/v1/uploads?on_conflict=id", "POST", json.dumps(row).encode(),
                     {"Prefer": "resolution=ignore-duplicates,return=minimal"})


def run(folder, storage, cut=encode):
    moments = sorted(json.loads((folder/"moments.json").read_text()), key=lambda m: -m.get("score", 50))
    words = json.loads((folder/"word_segments.json").read_text())
    results = {k: [] for k in ["result_upload_ids", "result_titles", "result_subtitles", "result_moments_json"]}

    def upload(path, i, m, start, end):
        uid = str(uuid.uuid4())
        try:
            retry(lambda: storage.save(path, i, uid))
        except Closed:
            raise
        except Exception:
            return
        finally:
            path.unlink(missing_ok=True)
        meta = {"index": len(results["result_upload_ids"]), "start_sec": start, "end_sec": end,
                "title": m["title"], "hook_title": m.get("hook_title", ""),
                "score": m.get("score", 50), "reason": m.get("reason", "")}
        meta.update(media_start=start, media_end=end, start_sec=m["start"], end_sec=m["end"])
        results["result_moments_json"].append(meta)
        results["result_subtitles"].append([
            {"start": round(w["start"] - start, 3), "end": round(w["end"] - start, 3), "word": w["word"]}
            for w in words if start <= w["start"] and w["end"] <= end])
        results["result_titles"].append(m["title"])
        results["result_upload_ids"].append(uid)
        retry(lambda: storage.publish(results))

    try:
        duration = float(subprocess.check_output(["ffprobe","-v","error","-show_entries","format=duration",
            "-of","csv=p=0",str(folder/"source.mp4")], stderr=subprocess.DEVNULL))
    except (ValueError, OSError, subprocess.CalledProcessError):
        duration = max(m["end"] for m in moments)
    pending = None
    with ThreadPoolExecutor(max_workers=1) as pool:
        for i, m in enumerate(moments):
            retry(storage.active)
            path = folder / f"clip_{i}.mp4"
            start, end = max(0, m["start"]-4), min(duration,m["end"]+4)
            try:
                retry(lambda: cut(folder/"source.mp4", path, start, end))
            except Exception:
                continue
            if pending:
                pending.result()
            pending = pool.submit(upload, path, i, m, start, end)
        if pending:
            pending.result()
    if not results["result_upload_ids"]:
        raise ValueError("No playable clips")
    (folder/"ai_clips_results.json").write_text(json.dumps(results))
    return results
