"""Checks an import link before any download, on public GitHub runners.

The app must never fetch from YouTube, TikTok, Instagram, Facebook or X (YouTube API approval,
platform terms). Run logs are public, so the link is read from a file and never printed.

Usage:
  python3 -I scripts/import_url_guard.py hosts <url-file>
  python3 -I scripts/import_url_guard.py extractor import|ai-clips|direct <url-file>

hosts:     follows redirects by hand and refuses a blocked host before contacting it.
extractor: asks yt-dlp, restricted to the profile's extractors, which extractor takes the link.

Exit 0 = allowed. Exit 3 = blocked (BLOCKED_MESSAGE). Exit 4 = could not check (UNCHECKED_MESSAGE).
The message goes to the file named by GUARD_ERROR_FILE (default /tmp/user_error.txt) and to stderr.

BLOCKED_HOSTS and BLOCKED_MESSAGE must equal src/lib/blockedImportHosts.ts, and the extractor lists
must equal every yt-dlp --use-extractors flag in the workflows (scripts/test-import-guard.mjs checks).
"""

import http.client
import os
import subprocess
import sys
import urllib.error
import urllib.parse
import urllib.request

BLOCKED_HOSTS = (
    "youtube.com",
    "youtu.be",
    "youtube-nocookie.com",
    "tiktok.com",
    "instagram.com",
    "facebook.com",
    "fb.watch",
    "x.com",
    "twitter.com",
    "t.co",
)

BLOCKED_EXTRACTOR_PREFIXES = ("Youtube", "TikTok", "Instagram", "Facebook", "Twitter")

BLOCKED_MESSAGE = "Links from YouTube, TikTok, Instagram, Facebook or X can't be imported. Upload the video file instead."
UNCHECKED_MESSAGE = "We couldn't open this link. Use a public Twitch, Kick, Reddit or Vimeo link, or upload the video file."

MAX_REDIRECTS = 10

# yt-dlp --use-extractors allow-lists. The workflows copy these verbatim into every yt-dlp call.
IMPORT_EXTRACTORS = "twitch:.*,kick:.*,reddit,vimeo.*"
AI_CLIPS_EXTRACTORS = "twitch:.*"
# Only for import-clip's Kick fallback, whose URL is made by our server, never typed by the user.
DIRECT_EXTRACTORS = "generic"

PROFILES = {
    "import": IMPORT_EXTRACTORS,
    "ai-clips": AI_CLIPS_EXTRACTORS,
    "direct": DIRECT_EXTRACTORS,
}


class Blocked(Exception):
    pass


class Unchecked(Exception):
    pass


def is_blocked_host(host):
    """Same rule as isBlockedImportHost: the exact host or a subdomain of it."""
    h = host.lower()
    if h.endswith("."):
        h = h[:-1]
    return any(h == b or h.endswith("." + b) for b in BLOCKED_HOSTS)


class _NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *args, **kwargs):
        return None  # urllib then raises HTTPError for 3xx; we follow by hand


def final_url(url):
    opener = urllib.request.build_opener(_NoRedirect)
    for _ in range(MAX_REDIRECTS + 1):
        parts = urllib.parse.urlsplit(url)
        if parts.scheme not in ("http", "https"):
            raise Unchecked()
        if is_blocked_host(parts.hostname or ""):
            raise Blocked()
        req = urllib.request.Request(url, headers={"Range": "bytes=0-0", "User-Agent": "Mozilla/5.0"})
        try:
            opener.open(req, timeout=15).close()
            return url
        except urllib.error.HTTPError as e:
            location = e.headers.get("Location") if e.code in (301, 302, 303, 307, 308) else None
            e.close()
            if not location:
                return url  # 4xx/5xx: this is the final host
            url = urllib.parse.urljoin(url, location)
    raise Unchecked()


def extractor_keys(allow_list, url):
    result = subprocess.run(
        ["yt-dlp", "--use-extractors", allow_list, "--print", "extractor_key", "--skip-download",
         "--no-playlist", "--no-warnings", "--", url],
        capture_output=True, text=True, timeout=180,
    )
    # stderr is not printed: yt-dlp's errors repeat the link, and run logs are public.
    return [line.strip() for line in result.stdout.splitlines() if line.strip()]


def check_extractor(allow_list, url):
    keys = extractor_keys(allow_list, url)
    if not keys:
        raise Unchecked()  # includes yt-dlp's "No suitable extractor" refusal
    if any(k.startswith(BLOCKED_EXTRACTOR_PREFIXES) for k in keys):
        raise Blocked()
    return keys


def read_url(path):
    try:
        with open(path, encoding="utf-8") as f:
            url = f.read().strip()
    except OSError:
        raise Unchecked()
    if not url or any(c.isspace() for c in url):
        raise Unchecked()
    return url


def fail(message, code):
    error_file = os.environ.get("GUARD_ERROR_FILE") or "/tmp/user_error.txt"
    try:
        with open(error_file, "w", encoding="utf-8") as f:
            f.write(message + "\n")
    except OSError:
        pass
    print(message, file=sys.stderr, flush=True)
    return code


def main(argv):
    if len(argv) == 2 and argv[0] == "hosts":
        mode, profile, path = "hosts", None, argv[1]
    elif len(argv) == 3 and argv[0] == "extractor" and argv[1] in PROFILES:
        mode, profile, path = "extractor", argv[1], argv[2]
    else:
        print("usage: import_url_guard.py hosts <url-file> | extractor import|ai-clips|direct <url-file>",
              file=sys.stderr)
        return 2
    try:
        url = read_url(path)
        if mode == "hosts":
            final_url(url)
            print("Link check passed", flush=True)
        else:
            keys = check_extractor(PROFILES[profile], url)
            print("Link check passed (" + ", ".join(keys) + ")", flush=True)
        return 0
    except Blocked:
        return fail(BLOCKED_MESSAGE, 3)
    except (Unchecked, urllib.error.URLError, http.client.HTTPException, OSError, ValueError,
            subprocess.TimeoutExpired):
        return fail(UNCHECKED_MESSAGE, 4)


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
