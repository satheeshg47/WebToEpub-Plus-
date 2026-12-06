#!/usr/bin/env python3
"""Download and validate one directly downloadable EPUB from an authorized URL.

This intentionally does not crawl chapter pages or bypass site access controls.
"""
import ipaddress
import os
import re
import socket
import sys
import urllib.parse
import urllib.request
import zipfile
from pathlib import Path

MAX_BYTES = 2 * 1024 * 1024 * 1024
CHUNK_SIZE = 1024 * 1024


def validate_public_https_url(url):
    parsed = urllib.parse.urlparse(url)
    if parsed.scheme != "https" or not parsed.hostname or parsed.username or parsed.password:
        raise ValueError("Use a public HTTPS direct-download URL (no embedded credentials).")
    host = parsed.hostname.rstrip(".")
    if host.lower() in {"localhost"} or host.lower().endswith(".local"):
        raise ValueError("Local/private hosts are not allowed.")
    try:
        addresses = socket.getaddrinfo(host, parsed.port or 443, type=socket.SOCK_STREAM)
    except OSError as exc:
        raise ValueError("Could not resolve the download host.") from exc
    if not addresses:
        raise ValueError("Download host did not resolve.")
    for address in addresses:
        ip = ipaddress.ip_address(address[4][0])
        if not ip.is_global:
            raise ValueError("Private, loopback, and non-public network addresses are not allowed.")
    return url


class SafeRedirectHandler(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        validate_public_https_url(newurl)
        return super().redirect_request(req, fp, code, msg, headers, newurl)


def safe_filename(value):
    value = re.sub(r"[^A-Za-z0-9._-]+", "-", value or "download")
    value = value.strip(".-_")[:100]
    return (value or "download") + ".epub"


def main():
    url = validate_public_https_url(os.environ.get("EPUB_URL", "").strip())
    output_name = safe_filename(os.environ.get("OUTPUT_NAME", "book"))
    out_dir = Path("dist")
    out_dir.mkdir(exist_ok=True)
    destination = out_dir / output_name
    opener = urllib.request.build_opener(SafeRedirectHandler())
    request = urllib.request.Request(
        url,
        headers={"User-Agent": "WebToEpub-Plus-authorized-EPUB-import/1.0", "Accept": "application/epub+zip, application/octet-stream;q=0.9"},
    )
    total = 0
    try:
        with opener.open(request, timeout=45) as response, destination.open("wb") as target:
            content_length = response.headers.get("Content-Length")
            if content_length and int(content_length) > MAX_BYTES:
                raise ValueError("EPUB exceeds the 2 GiB safety limit.")
            while True:
                chunk = response.read(CHUNK_SIZE)
                if not chunk:
                    break
                total += len(chunk)
                if total > MAX_BYTES:
                    raise ValueError("Download exceeded the 2 GiB safety limit.")
                target.write(chunk)
    except Exception:
        destination.unlink(missing_ok=True)
        raise

    if total == 0 or not zipfile.is_zipfile(destination):
        destination.unlink(missing_ok=True)
        raise ValueError("The URL did not return a valid ZIP-based EPUB file.")

    try:
        with zipfile.ZipFile(destination) as epub:
            names = epub.namelist()
            if not names or names[0] != "mimetype":
                raise ValueError("Invalid EPUB: the first ZIP entry must be mimetype.")
            if epub.read("mimetype").decode("ascii").strip() != "application/epub+zip":
                raise ValueError("The downloaded ZIP is not an EPUB.")
            if "META-INF/container.xml" not in names:
                raise ValueError("Invalid EPUB: META-INF/container.xml is missing.")
            bad_member = epub.testzip()
            if bad_member:
                raise ValueError("EPUB archive integrity check failed.")
    except Exception:
        destination.unlink(missing_ok=True)
        raise

    print(f"Validated EPUB: {destination}")
    print(f"Bytes downloaded: {total}")
    with open(os.environ["GITHUB_OUTPUT"], "a", encoding="utf-8") as output:
        output.write(f"file={destination.as_posix()}\n")
        output.write(f"bytes={total}\n")


if __name__ == "__main__":
    try:
        main()
    except Exception as error:
        print(f"::error::{error}", file=sys.stderr)
        raise
