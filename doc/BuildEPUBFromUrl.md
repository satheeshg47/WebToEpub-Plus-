# Build an EPUB from a URL with the original WebToEpub engine

The **Build EPUB with original WebToEpub parser** workflow runs the repository's actual browser extension in Chromium on a GitHub-hosted runner.

## Run it

1. Open the repository's Actions tab.
2. Select **Build EPUB with original WebToEpub parser**.
3. Select **Run workflow**.
4. Confirm that you own the content or have permission to create the EPUB.
5. Paste the HTTPS book or table-of-contents URL. No selectors, title, or author are required.
6. Wait for the run to finish, then open its Artifacts section and download webtoepub-book.

The artifact is retained for 7 days.

## How it works

- Playwright launches Chromium with this repository's plugin/ extension loaded.
- The extension's own ContentScript, ParserFactory, site-specific parser, HttpClient, chapter collection and EpubPacker do the work.
- The workflow reads the detected metadata and chapter list from the extension UI and starts the extension's normal Pack EPUB action.
- Sites without a built-in parser are stopped with an explicit message. This workflow does not fall back to asking for CSS selectors.
- Chapter requests follow the original parser's rate limits and sequential-fetch behavior. Site access challenges, CAPTCHA, login walls and locked chapters are not bypassed.

## Requirements and limitations

- The source must be publicly reachable over HTTPS from GitHub Actions. Your personal browser cookies or logged-in session are not transferred to GitHub.
- The URL must be supported by a built-in WebToEpub parser. A generic/default parser that requires manual selectors is deliberately rejected.
- A GitHub-hosted job continues after you close the GitHub mobile app, but it is subject to GitHub Actions runtime limits.
- Only run this workflow for material you own or are authorized to copy. The rights confirmation is required before the build job starts.
- This does not change the separate Download direct EPUB URL workflow.
