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
        return (await HttpClient.wrapFetch(url, { parser: this })).responseXML;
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
