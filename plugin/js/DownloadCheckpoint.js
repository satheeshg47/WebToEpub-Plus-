/*
    Persistent checkpoints for interrupted EPUB downloads.
    Chapter DOM and image bytes are stored in IndexedDB so a download can
    resume when the extension tab is reopened.
*/
"use strict";

class DownloadCheckpoint { // eslint-disable-line no-unused-vars
    static openDatabase() {
        return new Promise((resolve, reject) => {
            const request = indexedDB.open(DownloadCheckpoint.DB_NAME, 1);
            request.onupgradeneeded = () => {
                const db = request.result;
                if (!db.objectStoreNames.contains("jobs")) {
                    db.createObjectStore("jobs", {keyPath: "id"});
                }
                if (!db.objectStoreNames.contains("pages")) {
                    db.createObjectStore("pages", {keyPath: ["jobId", "sourceUrl"]});
                }
                if (!db.objectStoreNames.contains("images")) {
                    db.createObjectStore("images", {keyPath: ["jobId", "index"]});
                }
            };
            request.onsuccess = () => resolve(request.result);
            request.onerror = () => reject(request.error);
        });
    }

    static requestResult(request) {
        return new Promise((resolve, reject) => {
            request.onsuccess = () => resolve(request.result);
            request.onerror = () => reject(request.error);
        });
    }

    static transactionDone(transaction) {
        return new Promise((resolve, reject) => {
            transaction.oncomplete = () => resolve();
            transaction.onerror = () => reject(transaction.error);
            transaction.onabort = () => reject(transaction.error || new Error("Checkpoint transaction aborted."));
        });
    }

    static jobId(url) {
        return new URL(url).href;
    }

    static async summary(url) {
        const db = await DownloadCheckpoint.openDatabase();
        try {
            const tx = db.transaction(["jobs", "pages"], "readonly");
            const job = await DownloadCheckpoint.requestResult(
                tx.objectStore("jobs").get(DownloadCheckpoint.jobId(url))
            );
            if (!job) {
                return null;
            }
            const pages = await DownloadCheckpoint.requestResult(tx.objectStore("pages").getAll());
            await DownloadCheckpoint.transactionDone(tx);
            const pageCount = pages.filter(page => page.jobId === job.id).length;
            return pageCount ? {
                chapterCount: pageCount,
                totalChapters: job.totalChapters || pageCount,
                updatedAt: job.updatedAt
            } : null;
        } finally {
            db.close();
        }
    }

    static async savePage(parser, webPage) {
        const db = await DownloadCheckpoint.openDatabase();
        try {
            const id = DownloadCheckpoint.jobId(parser.state.chapterListUrl);
            const readTx = db.transaction("jobs", "readonly");
            const previousJob = await DownloadCheckpoint.requestResult(readTx.objectStore("jobs").get(id));
            await DownloadCheckpoint.transactionDone(readTx);
            const collector = parser.imageCollector;
            const previousImageCount = previousJob?.imageCount || 0;
            const newImages = collector.imageInfoList.slice(previousImageCount);
            const pageRecord = {
                jobId: id,
                sourceUrl: webPage.sourceUrl,
                title: webPage.title,
                html: webPage.rawDom.documentElement.outerHTML,
                savedAt: Date.now()
            };
            const imageRecords = newImages.map(info => ({
                jobId: id,
                index: info.index,
                wrappingUrl: info.wrappingUrl,
                sourceUrl: info.sourceUrl,
                dataOrigFileUrl: info.dataOrigFileUrl,
                mediaType: info.mediaType,
                isCover: info.isCover,
                isOutsideGallery: info.isOutsideGallery,
                arraybuffer: info.arraybuffer,
                height: info.height,
                width: info.width
            }));
            const jobRecord = {
                id,
                chapterListUrl: parser.state.chapterListUrl,
                parserName: parser.constructor.name,
                imageCount: collector.imageInfoList.length,
                packedIndexes: collector.imagesToPack.map(info => info.index),
                totalChapters: parser.state.webPages.size,
                updatedAt: Date.now()
            };
            const tx = db.transaction(["jobs", "pages", "images"], "readwrite");
            tx.objectStore("pages").put(pageRecord);
            for (const image of imageRecords) {
                tx.objectStore("images").put(image);
            }
            tx.objectStore("jobs").put(jobRecord);
            await DownloadCheckpoint.transactionDone(tx);
        } finally {
            db.close();
        }
    }

    static async restore(parser, pagesToFetch) {
        const db = await DownloadCheckpoint.openDatabase();
        try {
            const id = DownloadCheckpoint.jobId(parser.state.chapterListUrl);
            const tx = db.transaction(["jobs", "pages", "images"], "readonly");
            const job = await DownloadCheckpoint.requestResult(tx.objectStore("jobs").get(id));
            if (!job || job.parserName !== parser.constructor.name) {
                await DownloadCheckpoint.transactionDone(tx);
                return 0;
            }
            const allPages = await DownloadCheckpoint.requestResult(tx.objectStore("pages").getAll());
            const allImages = await DownloadCheckpoint.requestResult(tx.objectStore("images").getAll());
            await DownloadCheckpoint.transactionDone(tx);
            const savedPages = allPages.filter(page => page.jobId === id);
            const savedImages = allImages.filter(image => image.jobId === id)
                .sort((a, b) => a.index - b.index);
            if (savedPages.length === 0) {
                return 0;
            }

            const collector = parser.imageCollector;
            collector.imageInfoList = savedImages.map(record => {
                const info = new ImageInfo(
                    record.wrappingUrl,
                    record.index,
                    record.sourceUrl,
                    record.dataOrigFileUrl
                );
                info.mediaType = record.mediaType;
                info.isCover = record.isCover;
                info.isOutsideGallery = record.isOutsideGallery;
                info.arraybuffer = record.arraybuffer;
                info.height = record.height;
                info.width = record.width;
                info.queuedForFetch = false;
                return info;
            });
            collector.urlIndex = new Map();
            for (const info of collector.imageInfoList) {
                if (info.wrappingUrl) collector.urlIndex.set(info.wrappingUrl, info.index);
                if (info.sourceUrl) collector.urlIndex.set(info.sourceUrl, info.index);
                if (info.dataOrigFileUrl) collector.urlIndex.set(info.dataOrigFileUrl, info.index);
            }
            const imagesByIndex = new Map(collector.imageInfoList.map(info => [info.index, info]));
            collector.imagesToPack = (job.packedIndexes || [])
                .map(index => imagesByIndex.get(index))
                .filter(info => info != null);
            collector.imagesToFetch = [];
            collector.bitmapIndex = new Map();
            for (const info of collector.imagesToPack) {
                collector.bitmapIndex.set(ImageCollector.calculateHash(info.arraybuffer), info.index);
            }
            collector.coverImageInfo = collector.imageInfoList.find(info => info.isCover) || null;

            const savedByUrl = new Map(savedPages.map(page => [page.sourceUrl, page]));
            let restoredCount = 0;
            for (const webPage of pagesToFetch) {
                const saved = savedByUrl.get(webPage.sourceUrl);
                if (!saved) continue;
                const dom = new DOMParser().parseFromString(saved.html, "text/html");
                util.setBaseTag(webPage.sourceUrl, dom);
                webPage.rawDom = dom;
                webPage.checkpointRestored = true;
                parser.updateLoadState(webPage);
                ++restoredCount;
            }
            for (const webPage of pagesToFetch) {
                if (webPage.parser && webPage.parser !== parser) {
                    webPage.parser.imageCollector.copyState(parser.imageCollector);
                }
            }
            return restoredCount;
        } finally {
            db.close();
        }
    }

    static async clear(url) {
        const db = await DownloadCheckpoint.openDatabase();
        try {
            const id = DownloadCheckpoint.jobId(url);
            const tx = db.transaction(["jobs", "pages", "images"], "readwrite");
            tx.objectStore("jobs").delete(id);
            const pageStore = tx.objectStore("pages");
            const imageStore = tx.objectStore("images");
            const pages = await DownloadCheckpoint.requestResult(pageStore.getAll());
            const images = await DownloadCheckpoint.requestResult(imageStore.getAll());
            for (const page of pages) {
                if (page.jobId === id) pageStore.delete([id, page.sourceUrl]);
            }
            for (const image of images) {
                if (image.jobId === id) imageStore.delete([id, image.index]);
            }
            await DownloadCheckpoint.transactionDone(tx);
        } finally {
            db.close();
        }
    }
}

DownloadCheckpoint.DB_NAME = "WebToEpubDownloadCheckpoints";
