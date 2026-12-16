// Ai generated + GPT-6
"use strict";

for (let host of ["comix.li", "comix.to", "comix.st", "comix.ws"]) {
    parserFactory.register(host, () => new ComixLiParser());
}

class ComixLiParser extends Parser {
    constructor() {
        super();
        // Manga pages are image-heavy; keep requests sequential and polite.
        this.minimumThrottle = 1500;
    }

    async getChapterUrls(dom) {
        let currentUrl = new URL(dom.baseURI);
        if (/^\/title\/[^/]+\/\d+-chapter-/i.test(currentUrl.pathname) ||
            /\/(chapter|read|episode)\//i.test(currentUrl.pathname)) {
            return [{
                sourceUrl: currentUrl.href,
                title: this.findChapterTitle(dom) || "Chapter"
            }];
        }

        let chapters = [];
        let seen = new Set();
        const addChapter = (hrefValue, titleValue) => {
            try {
                let href = new URL(hrefValue, dom.baseURI);
                let host = href.hostname.replace(/^www\./i, "");
                if (!/^comix\.(li|to|st|ws)$/i.test(host)) {
                    return false;
                }
                let chapterId = href.pathname.match(/\/(\d+)-chapter-/i)?.[1];
                let uniqueKey = chapterId || href.href;
                if (seen.has(uniqueKey)) {
                    return false;
                }
                let title = (titleValue || "").trim();
                if (!title) {
                    title = href.pathname.split("/").filter(Boolean).pop().replace(/[-_]/g, " ");
                }
                if (!/chapter|ch\.?\s*\d|episode|ep\.?\s*\d/i.test(title + " " + href.pathname)) {
                    return false;
                }
                seen.add(uniqueKey);
                chapters.push({ sourceUrl: href.href, title: title });
                return true;
            } catch (_) {
                return false;
            }
        };

        let nativeChapterLinks = [...dom.querySelectorAll(".mchap-item .mchap-row__primary")];
        let chapterLinks = nativeChapterLinks.length > 0 ? nativeChapterLinks :
            [...dom.querySelectorAll(
                ".chapter-list a, .chapters a, .chapter-listing a, " +
                ".chapter-item a, li.chapter a, a.chapter-link, " +
                "a[href*='/chapter/'], a[href*='/chapters/'], " +
                "a[href*='/read/'], a[href*='chapter']"
            )];
        for (let link of chapterLinks) {
            addChapter(link.getAttribute("href"),
                link.textContent || link.getAttribute("title") || "");
        }

        // Comix paginates long chapter lists. Read each rendered page in a
        // temporary tab so all chapter rows are collected, not just page one.
        if (typeof chrome !== "undefined" && chrome.tabs?.create && chrome.scripting?.executeScript &&
            /^\/title\/[^/]+\/?$/i.test(currentUrl.pathname)) {
            let tab = await chrome.tabs.create({ url: "about:blank", active: false });
            try {
                const titleUrl = new URL(dom.baseURI);
                const firstPageAlreadyRead = chapters.length > 0;
                const firstPageToRead = firstPageAlreadyRead ? 2 : 1;
                for (let pageNumber = firstPageToRead; pageNumber <= 100; pageNumber++) {
                    let pageUrl = new URL(titleUrl.href);
                    if (pageNumber === 1) {
                        pageUrl.searchParams.delete("page");
                    } else {
                        pageUrl.searchParams.set("page", String(pageNumber));
                    }
                    await this.navigateComixTab(tab.id, pageUrl.href);
                    let result = await chrome.scripting.executeScript({
                        target: { tabId: tab.id },
                        func: async () => {
                            const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
                            const deadline = Date.now() + 10000;
                            while (Date.now() < deadline) {
                                const items = [...document.querySelectorAll(".mchap-item")];
                                if (items.length > 0) {
                                    return items.map(item => {
                                        const link = item.querySelector(".mchap-row__primary");
                                        if (!link) return null;
                                        return {
                                            href: link.href,
                                            title: link.textContent || link.getAttribute("title") || ""
                                        };
                                    }).filter(Boolean);
                                }
                                await sleep(300);
                            }
                            return [];
                        }
                    });
                    let rows = result?.[0]?.result || [];
                    if (rows.length === 0) {
                        if (pageNumber === 1 && chapters.length === 0) {
                            throw new Error("Comix chapter list did not load. Check whether the title page is accessible in the browser.");
                        }
                        break;
                    }
                    let pageAdded = 0;
                    for (let row of rows) {
                        if (addChapter(row.href, row.title)) pageAdded++;
                    }
                    if (pageNumber > 1 && pageAdded === 0) {
                        break;
                    }
                }
            } finally {
                await chrome.tabs.remove(tab.id).catch(() => {});
            }
        }

        // Comix presents newest chapters first; EPUB chapters should read oldest first.
        chapters.reverse();
        return chapters;
    }

    async navigateComixTab(tabId, url) {
        return new Promise((resolve, reject) => {
            let timeout = setTimeout(() => {
                chrome.tabs.onUpdated.removeListener(onUpdated);
                reject(new Error("Timed out while opening a Comix title or chapter page."));
            }, 90000);
            let onUpdated = (updatedTabId, changeInfo) => {
                if (updatedTabId === tabId && changeInfo.status === "complete") {
                    clearTimeout(timeout);
                    chrome.tabs.onUpdated.removeListener(onUpdated);
                    resolve();
                }
            };
            chrome.tabs.onUpdated.addListener(onUpdated);
            chrome.tabs.update(tabId, { url }).catch(error => {
                clearTimeout(timeout);
                chrome.tabs.onUpdated.removeListener(onUpdated);
                reject(error);
            });
        });
    }
    findContent(dom) {
        let pages = [...dom.querySelectorAll(".rpage-page")];
        if (pages.length > 0) {
            let pageContent = dom.createElement("div");
            pageContent.className = Parser.WEB_TO_EPUB_CLASS_NAME;
            for (let page of pages) {
                let image = page.querySelector("img");
                if (image) {
                    pageContent.appendChild(image);
                    continue;
                }
                let canvas = page.querySelector("canvas");
                if (canvas && canvas.width > 10 && canvas.height > 10) {
                    try {
                        let dataUrl = canvas.toDataURL("image/png");
                        if (dataUrl && dataUrl.length > 20000) {
                            let renderedImage = dom.createElement("img");
                            renderedImage.src = dataUrl;
                            pageContent.appendChild(renderedImage);
                        }
                    } catch (_) {
                        // A cross-origin or non-rendered canvas cannot be exported.
                    }
                }
            }
            if (pageContent.querySelector("img")) {
                return pageContent;
            }
        }

        let selectors = [
            ".reading-content", ".chapter-content", ".chapter-images",
            ".reader-container", ".reader-content", "#readerarea",
            "#chapter-images", ".comic-pages", ".pages"
        ];
        let content = null;
        for (let selector of selectors) {
            content = dom.querySelector(selector);
            if (content && content.querySelector("img")) {
                break;
            }
            content = null;
        }

        if (!content) {
            let images = [...dom.querySelectorAll(
                "img[data-src], img[data-original], img[data-lazy-src], " +
                "img[data-url], .reader img, .chapter img"
            )];
            if (images.length === 0) {
                return null;
            }
            content = dom.createElement("div");
            content.className = Parser.WEB_TO_EPUB_CLASS_NAME;
            dom.body.appendChild(content);
            for (let image of images) {
                content.appendChild(image);
            }
        }

        for (let image of content.querySelectorAll("img")) {
            let source = image.getAttribute("data-src") ||
                image.getAttribute("data-original") ||
                image.getAttribute("data-lazy-src") ||
                image.getAttribute("data-url") ||
                image.getAttribute("src");
            if (source && !source.startsWith("data:")) {
                try {
                    image.src = new URL(source, dom.baseURI).href;
                } catch (_) {
                    // Ignore malformed or non-URL placeholders.
                }
            }
            image.removeAttribute("loading");
        }
        return content;
    }

    async fetchChapter(url) {
        // Comix uses a continuous vertical reader with progressively loaded images.
        // Do not depend on a particular page wrapper or progress-counter selector.
        if (typeof chrome === "undefined" || !chrome.tabs?.create || !chrome.scripting?.executeScript) {
            throw new Error("Comix.li chapter extraction requires the WebToEpub browser extension context.");
        }

        let tab = await chrome.tabs.create({ url: "about:blank", active: false });
        try {
            await this.navigateComixTab(tab.id, url);
            let results = await chrome.scripting.executeScript({
                target: { tabId: tab.id },
                func: async () => {
                    const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
                    const started = Date.now();
                    const timeoutMs = 8 * 60 * 1000;
                    const found = new Map();
                    const absoluteTop = element => element.getBoundingClientRect().top + window.scrollY;
                    const sourceOf = image =>
                        image.getAttribute("data-src") ||
                        image.getAttribute("data-original") ||
                        image.getAttribute("data-lazy-src") ||
                        image.getAttribute("data-url") ||
                        image.currentSrc || image.src || "";

                    function scanReader() {
                        for (const image of document.images) {
                            const width = image.naturalWidth || 0;
                            const height = image.naturalHeight || 0;
                            if (width < 180 || height < 180 || width * height < 90000) continue;
                            const source = sourceOf(image);
                            if (!source || source === "about:blank") continue;
                            if (!found.has(source)) found.set(source, { source, top: absoluteTop(image) });
                        }
                        for (const canvas of document.querySelectorAll("canvas")) {
                            if (canvas.width < 180 || canvas.height < 180 || canvas.width * canvas.height < 90000) continue;
                            try {
                                const data = canvas.toDataURL("image/jpeg", 0.92);
                                if (data.length > 5000 && !found.has(data)) found.set(data, { source: data, top: absoluteTop(canvas) });
                            } catch (_) { /* Cross-origin canvases cannot be exported. */ }
                        }
                        for (const element of document.querySelectorAll("body *")) {
                            const rect = element.getBoundingClientRect();
                            if (rect.width < 180 || rect.height < 180 || rect.width * rect.height < 90000) continue;
                            const background = getComputedStyle(element).backgroundImage;
                            const match = background && background.match(/^url\(["']?(.*?)["']?\)$/);
                            if (match && match[1] && !found.has(match[1])) {
                                found.set(match[1], { source: match[1], top: absoluteTop(element) });
                            }
                        }
                    }

                    const readyDeadline = Date.now() + 60000;
                    while (Date.now() < readyDeadline) {
                        scanReader();
                        if (found.size > 0) break;
                        await sleep(500);
                    }
                    if (found.size === 0) throw new Error("No manga page images appeared in the Comix reader.");

                    let stableBottomPasses = 0;
                    let previousCount = -1;
                    let previousHeight = -1;
                    let iterations = 0;
                    while (Date.now() - started < timeoutMs && iterations < 3000) {
                        iterations++;
                        scanReader();
                        const scrolling = document.scrollingElement || document.documentElement;
                        const height = Math.max(scrolling.scrollHeight, document.body?.scrollHeight || 0);
                        const viewport = Math.max(window.innerHeight || 700, 500);
                        const currentY = window.scrollY || scrolling.scrollTop || 0;
                        const atBottom = currentY + viewport >= height - 8;
                        if (atBottom) {
                            await sleep(1400);
                            scanReader();
                            const nextHeight = Math.max(scrolling.scrollHeight, document.body?.scrollHeight || 0);
                            if (found.size === previousCount && nextHeight === previousHeight) stableBottomPasses++;
                            else stableBottomPasses = 0;
                            previousCount = found.size;
                            previousHeight = nextHeight;
                            if (stableBottomPasses >= 5) break;
                            window.scrollTo(0, nextHeight);
                        } else {
                            stableBottomPasses = 0;
                            window.scrollTo(0, Math.min(currentY + Math.floor(viewport * 0.78), height));
                            await sleep(650);
                        }
                    }
                    scanReader();
                    if (Date.now() - started >= timeoutMs) throw new Error("Timed out waiting for progressively loaded Comix manga images.");

                    const ordered = [...found.values()].sort((a, b) => a.top - b.top);
                    const images = [];
                    for (const item of ordered) {
                        let source = item.source;
                        if (source.startsWith("blob:")) {
                            try {
                                const response = await fetch(source);
                                if (!response.ok) throw new Error("Blob fetch failed");
                                const blob = await response.blob();
                                source = await new Promise((resolve, reject) => {
                                    const reader = new FileReader();
                                    reader.onload = () => resolve(reader.result);
                                    reader.onerror = reject;
                                    reader.readAsDataURL(blob);
                                });
                            } catch (_) {
                                throw new Error("A temporary Comix image could not be saved before its reader tab closed.");
                            }
                        }
                        if (source.startsWith("data:") || /^https?:\/\//i.test(source)) images.push(source);
                    }
                    if (images.length === 0) throw new Error("Comix reader yielded no usable manga images.");
                    return {
                        title: document.querySelector("h1")?.textContent?.trim() || document.title,
                        images,
                        reachedBottom: stableBottomPasses >= 5
                    };
                }
            });

            let extracted = results?.[0]?.result;
            if (!extracted || !Array.isArray(extracted.images) || extracted.images.length < 2 || !extracted.reachedBottom) {
                let count = extracted?.images?.length || 0;
                throw new Error("Comix chapter extraction was incomplete (" + count + " usable images). Reader did not finish loading.");
            }

            let dom = new DOMParser().parseFromString("<!doctype html><html><head></head><body></body></html>", "text/html");
            let base = dom.createElement("base");
            base.href = url;
            dom.head.appendChild(base);
            dom.title = extracted.title || "Comix chapter";
            if (extracted.title) {
                let heading = dom.createElement("h1");
                heading.textContent = extracted.title;
                dom.body.appendChild(heading);
            }
            let content = dom.createElement("div");
            content.className = "reading-content";
            for (let source of extracted.images) {
                let image = dom.createElement("img");
                image.src = source;
                content.appendChild(image);
            }
            dom.body.appendChild(content);
            return dom;
        } finally {
            await chrome.tabs.remove(tab.id).catch(() => {});
        }
    }

    findMangaDetail(dom) {
        let initialData = dom.querySelector("script#initial-data");
        if (!initialData) {
            return null;
        }
        try {
            let data = JSON.parse(initialData.textContent || "{}");
            for (let [key, value] of Object.entries(data.queries || {})) {
                if (key.includes("manga") && key.includes("detail") && value && typeof value === "object") {
                    return value;
                }
            }
        } catch (_) {
            // Fall back to the visible title and cover if embedded data changes.
        }
        return null;
    }

    extractTitleImpl(dom) {
        let detail = this.findMangaDetail(dom);
        return detail?.title ||
            dom.querySelector("h1") ||
            dom.querySelector("meta[property='og:title']")?.getAttribute("content") ||
            dom.title;
    }

    findChapterTitle(dom) {
        let title = dom.querySelector(
            ".chapter-title, .reading-title, .chapter-header h1, h1"
        );
        return title ? title.textContent.trim() : null;
    }

    findCoverImageUrl(dom) {
        let poster = this.findMangaDetail(dom)?.poster;
        if (poster && typeof poster === "object" && (poster.large || poster.medium)) {
            return poster.large || poster.medium;
        }
        let cover = dom.querySelector(
            ".manga-cover img, .comic-cover img, .cover img, " +
            "img[alt*='cover' i]"
        );
        if (!cover) {
            return null;
        }
        return cover.getAttribute("data-src") ||
            cover.getAttribute("data-original") ||
            cover.getAttribute("src");
    }

    extractAuthor(dom) {
        let author = dom.querySelector(
            ".manga-author, .comic-author, [rel='author'], " +
            "a[href*='/author/']"
        );
        return author ? author.textContent.trim() : super.extractAuthor(dom);
    }

    removeUnwantedElementsFromContentElement(element) {
        util.removeChildElementsMatchingSelector(
            element,
            "script, noscript, .ads, .advertisement, .page-ad"
        );
        super.removeUnwantedElementsFromContentElement(element);
    }
}
