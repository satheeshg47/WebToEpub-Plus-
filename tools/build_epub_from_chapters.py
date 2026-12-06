#!/usr/bin/env python3
"""Build an EPUB from a public, permitted, server-rendered chapter listing.

This is a conservative generic importer, not a browser or JavaScript renderer.
It only follows same-origin HTTPS URLs, checks robots.txt, fetches sequentially,
and stops on access challenges, rate limits, or unexpected responses.
"""
import html
import ipaddress
import os
import re
import socket
import sys
import time
import urllib.parse
import urllib.error
import urllib.robotparser
import urllib.request
import uuid
import zipfile
from pathlib import Path

from bs4 import BeautifulSoup

MAX_CHAPTERS = 4000
MAX_PAGE_BYTES = 12 * 1024 * 1024
MAX_TOTAL_BYTES = 1024 * 1024 * 1024
USER_AGENT = "WebToEpub-Plus-authorized-import/1.0 (+https://github.com/satheeshg47/WebToEpub-Plus-)"


def validate_url(url):
    parsed = urllib.parse.urlparse(url)
    if parsed.scheme != "https" or not parsed.hostname or parsed.username or parsed.password:
        raise ValueError("Only public HTTPS URLs without embedded credentials are accepted.")
    host = parsed.hostname.rstrip(".").lower()
    if host == "localhost" or host.endswith(".local"):
        raise ValueError("Local and private hosts are not allowed.")
    try:
        addresses = socket.getaddrinfo(host, parsed.port or 443, type=socket.SOCK_STREAM)
    except OSError as exc:
        raise ValueError("Could not resolve URL host.") from exc
    if not addresses:
        raise ValueError("URL host did not resolve.")
    for item in addresses:
        if not ipaddress.ip_address(item[4][0]).is_global:
            raise ValueError("Private or non-public network addresses are not allowed.")
    return urllib.parse.urlunparse(parsed._replace(fragment=""))


class SafeRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        validate_url(newurl)
        if origin(newurl) != origin(req.full_url):
            raise ValueError("Cross-origin redirects are not followed.")
        return super().redirect_request(req, fp, code, msg, headers, newurl)


def origin(url):
    p = urllib.parse.urlparse(url)
    return (p.scheme, p.hostname, p.port or 443)


OPENER = urllib.request.build_opener(SafeRedirect())


def fetch(url, limit=MAX_PAGE_BYTES):
    validate_url(url)
    request = urllib.request.Request(url, headers={"User-Agent": USER_AGENT, "Accept": "text/html,application/xhtml+xml"})
    with OPENER.open(request, timeout=35) as response:
        if origin(response.geturl()) != origin(url):
            raise ValueError("Cross-origin redirect refused.")
        status = getattr(response, "status", 200)
        if status in (401, 403, 407, 429):
            raise ValueError("Access denied or rate limited; stopping without retry.")
        content_type = response.headers.get_content_type()
        if content_type not in ("text/html", "application/xhtml+xml", "text/plain"):
            raise ValueError("Expected an HTML page; received " + content_type)
        data = response.read(limit + 1)
        if len(data) > limit:
            raise ValueError("Page exceeds the configured size limit.")
        return data, response.geturl()


def check_robots(start_url):
    p = urllib.parse.urlparse(start_url)
    robots_url = urllib.parse.urlunparse((p.scheme, p.netloc, "/robots.txt", "", "", ""))
    parser = urllib.robotparser.RobotFileParser()
    parser.set_url(robots_url)
    try:
        data, _ = fetch(robots_url, 1024 * 1024)
        parser.parse(data.decode("utf-8", "replace").splitlines())
    except urllib.error.HTTPError as exc:
        if exc.code not in (404, 410):
            raise
        parser.parse(["User-agent: *", "Allow: /"])
    return parser


def select_one(soup, selector, label, required=True):
    if not selector:
        return None
    found = soup.select_one(selector)
    if required and found is None:
        raise ValueError("Could not find " + label + " using CSS selector: " + selector)
    return found


def extract_listing(listing_url, link_selector, next_selector, robots, site_origin, seen_pages, seen_chapters):
    chapters = []
    page_url = listing_url
    while page_url and page_url not in seen_pages:
        validate_url(page_url)
        if origin(page_url) != site_origin:
            raise ValueError("TOC pagination must remain on the original HTTPS origin.")
        if not robots.can_fetch(USER_AGENT, page_url):
            raise ValueError("robots.txt disallows a requested table-of-contents page.")
        seen_pages.add(page_url)
        raw, final_url = fetch(page_url)
        soup = BeautifulSoup(raw, "lxml")
        for anchor in soup.select(link_selector):
            href = anchor.get("href")
            title = " ".join(anchor.get_text(" ", strip=True).split())
            if not href or not title:
                continue
            chapter_url = urllib.parse.urljoin(final_url, href)
            validate_url(chapter_url)
            if origin(chapter_url) != site_origin:
                raise ValueError("Chapter links must remain on the original HTTPS origin.")
            chapter_url = urllib.parse.urldefrag(chapter_url)[0]
            if chapter_url not in seen_chapters:
                seen_chapters.add(chapter_url)
                chapters.append((chapter_url, title))
                if len(chapters) > MAX_CHAPTERS:
                    raise ValueError("Chapter limit exceeded (maximum 4,000).")
        next_link = select_one(soup, next_selector, "next-TOC link", required=False) if next_selector else None
        next_href = next_link.get("href") if next_link else None
        page_url = urllib.parse.urljoin(final_url, next_href) if next_href else None
        if page_url:
            time.sleep(1.0)
    return chapters


def clean_content(node):
    for tag in node.select("script, style, noscript, iframe, form, button"):
        tag.decompose()
    for tag in node.select("[hidden], [aria-hidden='true']"):
        tag.decompose()
    for tag in node.find_all(True):
        for attr in list(tag.attrs):
            if attr.lower().startswith("on"):
                del tag.attrs[attr]
        if tag.name == "a" and tag.get("href"):
            tag["href"] = urllib.parse.urljoin(BASE_URL, tag["href"])
        if tag.name in ("img", "source") and tag.get("src"):
            tag["src"] = urllib.parse.urljoin(BASE_URL, tag["src"])
    return node.decode_contents(formatter="xml")


BASE_URL = ""


def build_epub(title, author, chapters, output):
    book_id = "urn:uuid:" + str(uuid.uuid4())
    safe_title = html.escape(title)
    safe_author = html.escape(author)
    out = Path(output)
    out.parent.mkdir(parents=True, exist_ok=True)
    with zipfile.ZipFile(out, "w") as epub:
        epub.writestr("mimetype", "application/epub+zip", compress_type=zipfile.ZIP_STORED)
        epub.writestr("META-INF/container.xml", '<?xml version="1.0" encoding="UTF-8"?>'
            '<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">'
            '<rootfiles><rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/>'
            '</rootfiles></container>', compress_type=zipfile.ZIP_DEFLATED)
        manifest = []
        spine = []
        nav_items = []
        for index, chapter in enumerate(chapters, 1):
            filename = f"chapter-{index:04d}.xhtml"
            chapter_title = html.escape(chapter["title"])
            xhtml = ('<?xml version="1.0" encoding="UTF-8"?>'
                '<html xmlns="http://www.w3.org/1999/xhtml"><head><title>' + chapter_title +
                '</title><meta charset="utf-8"/></head><body><h1>' + chapter_title + '</h1>' +
                chapter["content"] + '</body></html>')
            epub.writestr("OEBPS/" + filename, xhtml, compress_type=zipfile.ZIP_DEFLATED)
            manifest.append(f'<item id="c{index}" href="{filename}" media-type="application/xhtml+xml"/>')
            spine.append(f'<itemref idref="c{index}"/>')
            nav_items.append(f'<li><a href="{filename}">{chapter_title}</a></li>')
        nav = ('<?xml version="1.0" encoding="UTF-8"?>'
            '<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops">'
            '<head><title>Contents</title></head><body><nav epub:type="toc" id="toc"><h1>Contents</h1><ol>' +
            "".join(nav_items) + '</ol></nav></body></html>')
        epub.writestr("OEBPS/nav.xhtml", nav, compress_type=zipfile.ZIP_DEFLATED)
        opf = ('<?xml version="1.0" encoding="UTF-8"?>'
            '<package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="bookid" prefix="dcterms: http://purl.org/dc/terms/">'
            '<metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:identifier id="bookid">' +
            book_id + '</dc:identifier><dc:title>' + safe_title + '</dc:title><dc:creator>' +
            safe_author + '</dc:creator><dc:language>en</dc:language><meta property="dcterms:modified">2026-12-06T00:00:00Z</meta></metadata>'
            '<manifest><item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/>' +
            "".join(manifest) + '</manifest><spine>' + "".join(spine) + '</spine></package>')
        epub.writestr("OEBPS/content.opf", opf, compress_type=zipfile.ZIP_DEFLATED)
    with zipfile.ZipFile(out) as check:
        if check.namelist()[0] != "mimetype" or check.testzip():
            raise ValueError("Generated EPUB failed ZIP integrity validation.")
    return out


def main():
    global BASE_URL
    listing_url = validate_url(os.environ["LISTING_URL"].strip())
    link_selector = os.environ["CHAPTER_LINK_SELECTOR"].strip()
    content_selector = os.environ["CONTENT_SELECTOR"].strip()
    next_selector = os.environ.get("NEXT_TOC_SELECTOR", "").strip()
    title = os.environ.get("BOOK_TITLE", "Imported book").strip()[:250]
    author = os.environ.get("BOOK_AUTHOR", "Unknown").strip()[:150]
    output_name = re.sub(r"[^A-Za-z0-9._-]+", "-", os.environ.get("OUTPUT_NAME", "book")).strip(".-_")[:100] or "book"
    delay = float(os.environ.get("DELAY_SECONDS", "2"))
    if not link_selector or not content_selector:
        raise ValueError("Chapter link and content CSS selectors are required.")
    if delay < 1 or delay > 30:
        raise ValueError("Delay must be between 1 and 30 seconds.")
    BASE_URL = listing_url
    robots = check_robots(listing_url)
    if not robots.can_fetch(USER_AGENT, listing_url):
        raise ValueError("robots.txt disallows the listing URL.")
    seen_pages, seen_chapters = set(), set()
    chapter_list = extract_listing(listing_url, link_selector, next_selector, robots, origin(listing_url), seen_pages, seen_chapters)
    if not chapter_list:
        raise ValueError("No chapter links matched the selector.")
    print(f"Found {len(chapter_list)} chapters. Downloading sequentially with {delay:g}s delay.")
    chapters, total_bytes = [], 0
    for index, (url, listed_title) in enumerate(chapter_list, 1):
        if not robots.can_fetch(USER_AGENT, url):
            raise ValueError("robots.txt disallows chapter URL; stopping.")
        raw, final_url = fetch(url)
        total_bytes += len(raw)
        if total_bytes > MAX_TOTAL_BYTES:
            raise ValueError("Total source content exceeded 1 GiB.")
        soup = BeautifulSoup(raw, "lxml")
        node = select_one(soup, content_selector, "chapter content", required=True)
        chapter_title_node = soup.select_one("h1, h2")
        chapter_title = " ".join((chapter_title_node.get_text(" ", strip=True) if chapter_title_node else listed_title).split())[:500]
        BASE_URL = final_url
        content = clean_content(node)
        if not content.strip():
            raise ValueError("Chapter content was empty; stopping rather than creating an incomplete EPUB.")
        chapters.append({"title": chapter_title or listed_title, "content": content})
        print(f"Processed {index}/{len(chapter_list)}")
        if index < len(chapter_list):
            time.sleep(delay)
    epub_path = build_epub(title, author, chapters, "dist/" + output_name + ".epub")
    with open(os.environ["GITHUB_OUTPUT"], "a", encoding="utf-8") as output:
        output.write(f"file={epub_path.as_posix()}\n")
        output.write(f"chapters={len(chapters)}\n")
        output.write(f"bytes={epub_path.stat().st_size}\n")
    print(f"Created {epub_path} with {len(chapters)} chapters.")


if __name__ == "__main__":
    try:
        main()
    except Exception as exc:
        print(f"::error::{exc}", file=sys.stderr)
        raise
