# Build EPUB from an authorized chapter listing

The **Build EPUB from authorized chapters** workflow is an optional generic importer for public, server-rendered HTML sites. It complements (and does not replace) the direct-EPUB download workflow.

## Required inputs

- Confirm that you own the content or have permission to make a personal EPUB copy.
- HTTPS table-of-contents URL.
- CSS selector matching chapter links on the TOC page.
- CSS selector matching the main content element on each chapter page.
- Optional CSS selector matching the next TOC-page link.
- Book title; author and output filename are optional.
- Delay between chapter requests (1–30 seconds; default 2).

Selectors are site-specific. Inspect the page's HTML and choose selectors that identify only the chapter links and the main readable chapter body. This importer does not execute JavaScript, log in, or render browser-only pages.

## Safety and operating limits

- Public HTTPS only; private/local IP addresses and cross-origin links/redirects are rejected.
- Checks the site's robots.txt before fetching listing and chapter pages.
- Chapter and TOC requests are sequential; no parallel chapter crawling.
- Stops on access denial, rate limiting, unexpected content types, missing selectors, or empty chapter content. It does not retry around blocks or solve CAPTCHAs.
- Maximum 4,000 chapters, 12 MiB per source page, 1 GiB aggregate source content, and 1–30 seconds between chapter requests.
- A six-hour GitHub Actions job timeout applies. Very large books may exceed it; use smaller authorized selections or run locally where appropriate.
- Output artifact is retained for seven days.
- Static HTML only: JavaScript-rendered content, account sessions, protected/premium chapters, and complex site-specific APIs are not supported by this generic importer. Use the browser extension with an appropriate supported parser where permitted.

The workflow is deliberately selector-driven rather than attempting to bypass site protections. It is not configured for any particular third-party novel website.
