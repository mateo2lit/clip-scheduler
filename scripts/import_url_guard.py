"""Checks an import link before any download, on public GitHub runners.

The app must never fetch from YouTube, TikTok, Instagram, Facebook or X (YouTube API approval,
platform terms). Run logs are public, so the link is read from a file and never printed.

Usage:
  python3 -I scripts/import_url_guard.py hosts <url-file>
  python3 -I scripts/import_url_guard.py kick <url-file> <final-url-file>
  python3 -I scripts/import_url_guard.py extractor import|ai-clips|direct <url-file>

hosts:     the link must be on a supported host; redirects are followed by hand and every hop is
           checked before it is requested, so a blocked host is never contacted.
kick:      the server-made Kick direct link. It must be on Kick's media CDN (KICK_MEDIA_HOSTS), or be
           our signed /api/kick-video-proxy link on one of SITE_HOSTS for such a URL, and every
           redirect hop must be on the CDN. The resolved URL is written to <final-url-file> (mode 600) for curl to fetch as-is.
extractor: asks yt-dlp, restricted to the profile's extractors, which extractor takes the link.

Every hop must be https with a plain DNS host name (no user info, port, escapes, IP literal or
non-ASCII), so the host checked is exactly the host urllib connects to.

Exit 0 = allowed. Exit 3 = blocked (BLOCKED_MESSAGE). Exit 4 = could not check (UNCHECKED_MESSAGE).
Exit 2 = wrong arguments. The message goes to the file named by GUARD_ERROR_FILE (default
/tmp/user_error.txt) and to stderr.

BLOCKED_HOSTS, SUPPORTED_HOSTS, KICK_MEDIA_HOSTS and BLOCKED_MESSAGE must equal
src/lib/blockedImportHosts.ts, and the extractor lists must equal every yt-dlp --use-extractors flag
in the workflows (scripts/test-import-guard.mjs checks both).
"""

import http.client
import os
import re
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

SUPPORTED_HOSTS = ("twitch.tv", "kick.com", "reddit.com", "vimeo.com")

KICK_MEDIA_HOSTS = ("clips.kick.com",)

# Hosts our signed /api/kick-video-proxy links may be on (exact match, https only). The owner must
# confirm this against the production NEXT_PUBLIC_SITE_URL: a mismatch fails closed, so Kick MP4
# imports stop with UNCHECKED_MESSAGE until the right host is listed here.
SITE_HOSTS = ("clipdash.org", "www.clipdash.org", "clip-scheduler.vercel.app")

KICK_PROXY_PATH = "/api/kick-video-proxy"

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

_HOST_CHARS = re.compile(r"[a-z0-9.-]+")
_TLD = re.compile(r"[a-z]{2,63}|xn--[a-z0-9-]+")
_DIGITS_AND_DOTS = re.compile(r"[0-9.]+")


class Blocked(Exception):
    pass


class Unchecked(Exception):
    pass


def matches_host(host, hosts):
    """The exact host or a subdomain of it (host already normalised)."""
    return any(host == h or host.endswith("." + h) for h in hosts)


def is_blocked_host(host):
    """Same rule as isBlockedImportHost: lower case, one trailing dot ignored, exact host or subdomain."""
    h = host.lower()
    if h.endswith("."):
        h = h[:-1]
    return matches_host(h, BLOCKED_HOSTS)


def checked_hop(url):
    """Returns (url to request, normalised host) for an https URL with a plain DNS host; else Unchecked.

    urllib unquotes %xx in the host and the socket layer applies IDNA, so a host is accepted only when
    its netloc is nothing but lower-case ASCII letters, digits, dots and hyphens. The request then goes
    to a URL rebuilt from that same host, so the string checked is the string connected to.
    """
    parts = urllib.parse.urlsplit(url)
    if parts.scheme != "https":
        raise Unchecked()
    netloc = parts.netloc.lower()
    host = netloc[:-1] if netloc.endswith(".") else netloc
    # No user info, port, brackets (IPv6), escapes or non-ASCII: the netloc must be the bare host.
    if not _HOST_CHARS.fullmatch(host) or "." not in host or _DIGITS_AND_DOTS.fullmatch(host):
        raise Unchecked()
    labels = host.split(".")
    # A real top-level domain (letters or punycode) also rules out numeric forms such as 0x7f.0.0.1.
    if any(not label for label in labels) or not _TLD.fullmatch(labels[-1]):
        raise Unchecked()
    if matches_host(host, BLOCKED_HOSTS):
        raise Blocked()
    return urllib.parse.urlunsplit(("https", host, parts.path or "/", parts.query, "")), host


def kick_media_hop(url):
    request_url, host = checked_hop(url)
    if not matches_host(host, KICK_MEDIA_HOSTS):
        raise Unchecked()
    return request_url, host


def kick_first_hop(url):
    """A Kick CDN URL, or our signed proxy link (on a SITE_HOSTS host, exactly) whose `url` parameter
    is a Kick CDN URL."""
    request_url, host = checked_hop(url)
    if matches_host(host, KICK_MEDIA_HOSTS):
        return request_url, host
    parts = urllib.parse.urlsplit(request_url)
    inner = urllib.parse.parse_qs(parts.query, keep_blank_values=True).get("url", [])
    if host not in SITE_HOSTS or parts.path != KICK_PROXY_PATH or len(inner) != 1:
        raise Unchecked()
    kick_media_hop(inner[0])
    return request_url, host


class _NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *args, **kwargs):
        return None  # urllib then raises HTTPError for 3xx; we follow by hand


def final_url(url, first_hop, next_hop):
    """Follows redirects by hand; each hop is checked (first_hop, then next_hop) before it is requested."""
    # No proxies: the connection goes to the checked host and nowhere else.
    opener = urllib.request.build_opener(urllib.request.ProxyHandler({}), _NoRedirect)
    check = first_hop
    for _ in range(MAX_REDIRECTS + 1):
        url, _host = check(url)
        check = next_hop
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


def supported_first_hop(url):
    request_url, host = checked_hop(url)
    if not matches_host(host, SUPPORTED_HOSTS):
        raise Unchecked()
    return request_url, host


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
    """The file's exact content, which must be one URL: nothing is stripped, so the string checked is
    the string the workflow hands to curl or yt-dlp."""
    try:
        with open(path, encoding="utf-8", newline="") as f:
            url = f.read()
    except (OSError, UnicodeDecodeError):
        raise Unchecked()
    if not url or any(c.isspace() for c in url):
        raise Unchecked()
    return url


def write_private(path, text):
    fd = os.open(path, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
    with os.fdopen(fd, "w", encoding="utf-8", newline="") as f:
        f.write(text)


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
        mode, profile, path, out = "hosts", None, argv[1], None
    elif len(argv) == 3 and argv[0] == "kick":
        mode, profile, path, out = "kick", None, argv[1], argv[2]
    elif len(argv) == 3 and argv[0] == "extractor" and argv[1] in PROFILES:
        mode, profile, path, out = "extractor", argv[1], argv[2], None
    else:
        print("usage: import_url_guard.py hosts <url-file> | kick <url-file> <final-url-file>"
              " | extractor import|ai-clips|direct <url-file>", file=sys.stderr)
        return 2
    try:
        url = read_url(path)
        if mode == "hosts":
            final_url(url, supported_first_hop, checked_hop)
            print("Link check passed", flush=True)
        elif mode == "kick":
            write_private(out, final_url(url, kick_first_hop, kick_media_hop))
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
