// Ai generated + GPT-6
"use strict";

parserFactory.register("comix.li", () => new ComixLiParser());

class ComixLiParser extends Parser {
    constructor() {
        super();
        // Manga pages are image-heavy; keep requests sequential and polite.
        this.minimumThrottle = 1500;
    }

    async getChapterUrls(dom) {
        let chapterLinks = [...dom.querySelectorAll(
            ".chapter-list a, .chapters a, .chapter-listing a, " +
            ".chapter-item a, li.chapter a, a.chapter-link, " +
            ".mchap-item .mchap-row__primary, " +
            "a[href*='/chapter/'], a[href*='/chapters/'], " +
            "a[href*='/read/'], a[href*='chapter']"
        )];

        let chapters = [];
        let seen = new Set();
        for (let link of chapterLinks) {
            let href;
            try {
                href = new URL(link.getAttribute("href"), dom.baseURI);
            } catch (_) {
                continue;
            }
            if (href.hostname !== new URL(dom.baseURI).hostname ||
                href.pathname === new URL(dom.baseURI).pathname ||
                seen.has(href.href)) {
                continue;
            }
            let title = (link.textContent || link.getAttribute("title") || "").trim();
            if (!title) {
                title = href.pathname.split("/").filter(Boolean).pop().replace(/[-_]/g, " ");
            }
            if (!/chapter|ch\.?\s*\d|episode|ep\.?\s*\d/i.test(title + " " + href.pathname)) {
                continue;
            }
            seen.add(href.href);
            chapters.push({ sourceUrl: href.href, title: title });
        }

        // A chapter URL can also be supplied directly instead of the title page.
        if (chapters.length === 0 && /chapter|read|episode/i.test(new URL(dom.baseURI).pathname)) {
            chapters.push({
                sourceUrl: dom.baseURI,
                title: this.findChapterTitle(dom) || "Chapter"
            });
        }
        return chapters;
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
        if (!globalThis.chrome?.tabs?.create || !globalThis.chrome?.scripting?.executeScript) {
            throw new Error("Comix.li chapter extraction requires the WebToEpub browser extension context.");
        }

        let tab = await chrome.tabs.create({ url: "about:blank", active: false });
        try {
            await new Promise((resolve, reject) => {
                let timeout = setTimeout(() => {
                    chrome.tabs.onUpdated.removeListener(onUpdated);
                    reject(new Error("Timed out while opening the Comix chapter."));
                }, 90000);
                let onUpdated = (tabId, changeInfo) => {
                    if (tabId === tab.id && changeInfo.status === "complete") {
                        clearTimeout(timeout);
                        chrome.tabs.onUpdated.removeListener(onUpdated);
                        resolve();
                    }
                };
                chrome.tabs.onUpdated.addListener(onUpdated);
                chrome.tabs.update(tab.id, { url }).catch(error => {
                    clearTimeout(timeout);
                    chrome.tabs.onUpdated.removeListener(onUpdated);
                    reject(error);
                });
            });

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
                            pageSelector + '[data-page="' + pageNumber + '"]'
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

    extractTitleImpl(dom) {
        return dom.querySelector("h1") ||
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
