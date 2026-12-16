#!/usr/bin/env node
"use strict";

/* Launch the real WebToEpub extension in Chromium; do not reimplement parsing. */
const fs = require("node:fs");
const path = require("node:path");
const dns = require("node:dns").promises;
const net = require("node:net");
const { execFileSync } = require("node:child_process");
const { chromium } = require("playwright");

function isPublicAddress(address) {
    if (net.isIPv4(address)) {
        const p = address.split(".").map(Number);
        return !(p[0] === 0 || p[0] === 10 || p[0] === 127 ||
            (p[0] === 169 && p[1] === 254) ||
            (p[0] === 172 && p[1] >= 16 && p[1] <= 31) ||
            (p[0] === 192 && p[1] === 168) || p[0] >= 224);
    }
    if (net.isIPv6(address)) {
        const a = address.toLowerCase();
        return !(a === "::" || a === "::1" || a.startsWith("fc") ||
            a.startsWith("fd") || a.startsWith("fe80:"));
    }
    return false;
}

async function validateUrl(input) {
    let url;
    try { url = new URL(input); } catch { throw new Error("Enter a valid book URL."); }
    if (url.protocol !== "https:" || !url.hostname || url.username || url.password) {
        throw new Error("Only public HTTPS book URLs without embedded credentials are accepted.");
    }
    const records = await dns.lookup(url.hostname, { all: true, verbatim: true });
    if (!records.length || records.some(r => !isPublicAddress(r.address))) {
        throw new Error("The URL must resolve only to public IP addresses.");
    }
    return url.href;
}

async function main() {
    const bookUrl = await validateUrl(process.env.BOOK_URL || "");
    const outputDir = path.resolve(process.env.OUTPUT_DIR || "dist");
    fs.mkdirSync(outputDir, { recursive: true });
    const profileDir = path.resolve(".webtoepub-chrome-profile");
    const extensionDir = path.resolve("plugin");

    const context = await chromium.launchPersistentContext(profileDir, {
        headless: false,
        acceptDownloads: true,
        downloadsPath: outputDir,
        viewport: { width: 1440, height: 1000 },
        args: [
            "--no-sandbox",
            "--disable-dev-shm-usage",
            "--disable-extensions-except=" + extensionDir,
            "--load-extension=" + extensionDir
        ]
    });

    try {
        let worker = context.serviceWorkers()[0];
        if (!worker) worker = await context.waitForEvent("serviceworker", { timeout: 30000 });
        const extensionId = new URL(worker.url()).host;

        const bookPage = await context.newPage();
        await bookPage.goto(bookUrl, { waitUntil: "domcontentloaded", timeout: 60000 });
        await bookPage.waitForTimeout(1200);

        const tabId = await worker.evaluate(async target => {
            const tabs = await chrome.tabs.query({});
            const match = tabs.find(tab => tab.url && tab.url.startsWith(target));
            if (!match) throw new Error("Could not locate the opened book tab.");
            return match.id;
        }, bookUrl);

        const popup = await context.newPage();
        popup.on("pageerror", error => console.error("Extension page error:", error.message));
        await popup.goto("chrome-extension://" + extensionId + "/popup.html?id=" + tabId);
        await popup.waitForFunction(() => {
            const parser = window.main && window.main.getCurrentParser();
            return parser && parser.state && parser.state.webPages &&
                parser.state.webPages.size > 0;
        }, undefined, { timeout: 120000 });

        const parserName = await popup.evaluate(() => {
            const parser = window.main && window.main.getCurrentParser();
            return parser && parser.constructor ? parser.constructor.name : "";
        });
        if (!parserName || parserName === "DefaultParser") {
            throw new Error("No built-in WebToEpub parser recognizes this site. The automatic workflow does not ask for CSS selectors.");
        }
        console.log("Detected built-in parser: " + parserName);
        const detectedTitle = (await popup.locator("#titleInput").inputValue()).trim();
        console.log("Detected title: " + detectedTitle);
        const chapterCountText = (await popup.locator("#spanChapterCount").textContent()).trim();
        console.log("Detected chapter count: " + chapterCountText);
        if (process.env.MANGA_VALIDATION === "1") {
            const chapterCountMatch = chapterCountText.match(/\d+/);
            const detectedChapterCount = chapterCountMatch ? Number(chapterCountMatch[0]) : 0;
            const requestedUrl = new URL(bookUrl);
            if (/^\/title\/0krjl-super-gene\/?$/i.test(requestedUrl.pathname) && detectedChapterCount < 500) {
                throw new Error("Super Gene chapter discovery is incomplete: expected at least 500 chapters, detected " + detectedChapterCount + ".");
            }
        }

        const downloadPromise = popup.waitForEvent("download", { timeout: 330 * 60 * 1000 });
        await popup.locator("#packEpubButton").click();
        const download = await downloadPromise;

        // Chrome may suggest a UUID or other temporary name for extension-created
        // Blob downloads. Prefer WebToEpub's detected book title instead.
        const safeTitle = detectedTitle
            .replace(/[<>:"/\\|?*\u0000-\u001F]/g, " ")
            .replace(/\s+/g, " ")
            .replace(/[. ]+$/g, "")
            .trim()
            .slice(0, 180)
            .trim();
        const filename = (safeTitle || "webtoepub-book") + ".epub";
        const outputPath = path.join(outputDir, filename);
        await download.saveAs(outputPath);

        const stat = fs.statSync(outputPath);
        if (stat.size < 500) throw new Error("The downloaded EPUB is unexpectedly small.");

        if (process.env.MANGA_VALIDATION === "1") {
            // Validate the EPUB archive itself; a ZIP shell or cover-only EPUB is not success.
            let entries;
            try {
                entries = execFileSync("unzip", ["-Z1", outputPath], { encoding: "utf8" })
                    .split(/\r?\n/).filter(Boolean);
            } catch (_) {
                throw new Error("The downloaded file is not a readable EPUB/ZIP archive.");
            }
            const imageEntries = entries.filter(name => /\.(?:jpe?g|png|webp|gif|avif)$/i.test(name));
            if (imageEntries.length < 2) {
                throw new Error("The EPUB contains only " + imageEntries.length + " manga page images; refusing to publish an incomplete or empty book.");
            }
            console.log("Validated EPUB manga images: " + imageEntries.length);
        }
        console.log("EPUB created: " + outputPath + " (" + stat.size + " bytes)");
    } catch (error) {
        try {
            const popup = context.pages().find(page => page.url().includes("/popup.html"));
            if (popup) {
                const message = await popup.locator("#errorMessageText").innerText({ timeout: 1500 }).catch(() => "");
                if (message.trim()) console.error("WebToEpub reported:", message.trim());
            }
        } catch { /* preserve the original error */ }
        throw error;
    } finally {
        await context.close();
        fs.rmSync(profileDir, { recursive: true, force: true });
    }
}

main().catch(error => {
    console.error("::error::" + (error && error.message ? error.message : String(error)));
    process.exitCode = 1;
});
