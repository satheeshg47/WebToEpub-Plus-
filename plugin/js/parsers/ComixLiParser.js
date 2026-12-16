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
        // Comix renders its reader pages with JavaScript. A plain fetch returns
        // the shell HTML, not the images, so render the chapter in an isolated
        // background tab and extract the visible page images from that tab.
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
                    const pageSelector = ".rpage-page";
                    const started = Date.now();
                    let pageCount = 0;
                    while (Date.now() - started < 60000) {
                        pageCount = document.querySelectorAll(pageSelector).length;
                        if (pageCount > 0) break;
                        await sleep(500);
                    }
                    if (pageCount === 0) {
                        throw new Error("Comix reader pages did not appear. The chapter may be unavailable or require normal site access.");
                    }

                    async function extractPage(pageNumber) {
                        const page = document.querySelector(
                            pageSelector + "[data-page=\"" + pageNumber + "\"]"
                        );
                        if (!page) return null;
                        page.scrollIntoView({ behavior: "instant", block: "center" });

                        const deadline = Date.now() + 20000;
                        while (Date.now() < deadline) {
                            if (page.classList.contains("is-loading")) {
                                await sleep(250);
                                continue;
                            }

                            const canvas = page.querySelector("canvas");
                            if (canvas && canvas.width > 10 && canvas.height > 10) {
                                try {
                                    const data = canvas.toDataURL("image/jpeg", 0.92);
                                    if (data.length > 5000) return data;
                                } catch (_) {
                                    // Try the image element when the canvas is tainted.
                                }
                            }

                            const img = page.querySelector("img");
                            if (img && img.complete && img.naturalWidth > 10) {
                                try {
                                    const canvasCopy = document.createElement("canvas");
                                    canvasCopy.width = img.naturalWidth;
                                    canvasCopy.height = img.naturalHeight;
                                    const context = canvasCopy.getContext("2d");
                                    context.drawImage(img, 0, 0);
                                    const data = canvasCopy.toDataURL("image/jpeg", 0.92);
                                    if (data.length > 5000) return data;
                                } catch (_) {
                                    // A cross-origin image can taint the canvas.
                                }

                                if (!img.src.startsWith("blob:") && !img.src.startsWith("data:")) {
                                    try {
                                        const response = await fetch(img.src, { credentials: "include" });
                                        if (response.ok) {
                                            const blob = await response.blob();
                                            const data = await new Promise((resolve, reject) => {
                                                const reader = new FileReader();
                                                reader.onload = () => resolve(reader.result);
                                                reader.onerror = reject;
                                                reader.readAsDataURL(blob);
                                            });
                                            if (typeof data === "string" && data.length > 5000) return data;
                                        }
                                    } catch (_) {
                                        // Fall back to the source URL; WebToEpub will fetch it normally.
                                    }
                                    return img.src;
                                }
                            }
                            await sleep(250);
                        }
                        return null;
                    }

                    const images = [];
                    const failedPages = [];
                    for (let pageNumber = 1; pageNumber <= pageCount; pageNumber++) {
                        const image = await extractPage(pageNumber);
                        if (image) images.push(image);
                        else failedPages.push(pageNumber);
                    }
                    if (failedPages.length > 0) {
                        throw new Error("Could not extract Comix reader pages: " + failedPages.join(", "));
                    }
                    return {
                        title: document.querySelector("h1")?.textContent?.trim() || document.title,
                        images
                    };
                }
            });

            let extracted = results?.[0]?.result;
            if (!extracted || !Array.isArray(extracted.images) || extracted.images.length === 0) {
                throw new Error("Comix returned no readable chapter images.");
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
