# GitHub Actions EPUB download

This workflow is for EPUB files that you own or are authorized to download. It does not crawl a web-novel chapter listing, extract page text, or bypass login, paywalls, CAPTCHAs, rate limits, or other access controls.

## Enable the workflow first

GitHub only offers a manually dispatched workflow after its workflow file exists on the repository's default branch. This implementation is currently on the draft feature branch and PR #1; it will appear in the Actions tab after the PR is reviewed and merged into the default branch. The PR is intentionally still draft because this workflow has not yet been tested with a real authorized EPUB URL.

## Run it from GitHub on Android

1. Open the repository: https://github.com/satheeshg47/WebToEpub-Plus-
2. Select the `Actions` tab.
3. Select **Download authorized EPUB**.
4. Tap **Run workflow**.
5. Paste a **direct HTTPS URL to an EPUB file** into `epub_url`. A book/series landing page is not a direct EPUB URL.
6. Optionally set `output_name`, then run the workflow.
7. When the run finishes, open the run and download the `epub-download` artifact.

## What it does

- Downloads one direct EPUB file in a GitHub-hosted runner.
- Validates the EPUB ZIP structure and archive integrity.
- Rejects non-HTTPS URLs, non-public network addresses, and downloads larger than 2 GiB.
- Uploads the validated EPUB as a GitHub Actions artifact for 7 days.

## Parallelism and chapter-based books

A single EPUB is already packaged, so dividing it into 200-page download jobs would add complexity without making the source download faster. This workflow downloads that file once.

A chapter-listing URL is a different task: it needs a site-specific parser, a chapter index, permitted request rates, and a tested EPUB assembly stage. It is intentionally not treated as a generic scraper here. If you have authorization for a source's chapter content, its supported integration can be designed separately with conservative concurrency and a final merge/validation step.

GitHub-hosted runner and artifact size/time limits still apply. This workflow does not promise that a very large book will fit within those limits.
