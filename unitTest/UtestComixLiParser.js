"use strict";

module("ComixLiParser");

test("registers the Comix domain aliases without claiming unrelated hosts", function (assert) {
    let parser = parserFactory.fetchByUrl("https://comix.li/title/0krjl-super-gene");
    assert.ok(parser instanceof ComixLiParser);
    assert.ok(parserFactory.fetchByUrl("https://comix.to/title/0krjl-super-gene") instanceof ComixLiParser);
    assert.ok(parserFactory.fetchByUrl("https://comix.st/title/0krjl-super-gene") instanceof ComixLiParser);
    assert.ok(parserFactory.fetchByUrl("https://comix.ws/title/0krjl-super-gene") instanceof ComixLiParser);
    assert.strictEqual(parserFactory.fetchByUrl("https://example.com/title/test"), null);
});

test("orders Comix chapters from oldest to newest", function (assert) {
    let done = assert.async();
    let dom = new DOMParser().parseFromString(
        `<!doctype html><html><head><base href="https://comix.li/title/0krjl-super-gene"></head>
        <body><div class="chapter-list">
            <a href="/chapter/super-gene-chapter-2">Chapter 2</a>
            <a href="/chapter/super-gene-chapter-1">Chapter 1</a>
            <a href="/title/another-title">Another title</a>
        </div></body></html>`,
        "text/html"
    );
    new ComixLiParser().getChapterUrls(dom).then(function (chapters) {
        assert.equal(chapters.length, 2);
        assert.equal(chapters[0].title, "Chapter 1");
        assert.equal(chapters[0].sourceUrl, "https://comix.li/chapter/super-gene-chapter-1");
        assert.equal(chapters[1].title, "Chapter 2");
    }).catch(function (error) {
        assert.ok(false, error.message);
    }).finally(done);
});

test("finds Comix native chapter rows and title-route chapter URLs", function (assert) {
    let done = assert.async();
    let dom = new DOMParser().parseFromString(
        `<!doctype html><html><head><base href="https://comix.li/title/0krjl-super-gene"></head>
        <body><ul>
            <li class="mchap-item">
                <a class="mchap-row__primary" href="/title/0krjl-super-gene/5548133-chapter-34">
                    <span class="mchap-row__ch">Ch.34</span>
                    <span class="mchap-row__title">Super Gene</span>
                </a>
            </li>
        </ul></body></html>`,
        "text/html"
    );
    new ComixLiParser().getChapterUrls(dom).then(function (chapters) {
        assert.equal(chapters.length, 1);
        assert.equal(chapters[0].sourceUrl, "https://comix.li/title/0krjl-super-gene/5548133-chapter-34");
        assert.ok(chapters[0].title.includes("Ch.34") || chapters[0].title.includes("Super Gene"));
    }).catch(function (error) {
        assert.ok(false, error.message);
    }).finally(done);
});

test("supports a directly opened chapter page", function (assert) {
    let done = assert.async();
    let dom = new DOMParser().parseFromString(
        `<!doctype html><html><head><base href="https://comix.li/title/0krjl-super-gene/5548133-chapter-34"></head>
        <body><h1>Super Gene Chapter 1</h1><div class="reader"></div></body></html>`,
        "text/html"
    );
    new ComixLiParser().getChapterUrls(dom).then(function (chapters) {
        assert.equal(chapters.length, 1);
        assert.equal(chapters[0].sourceUrl, "https://comix.li/title/0krjl-super-gene/5548133-chapter-34");
    }).catch(function (error) {
        assert.ok(false, error.message);
    }).finally(done);
});

test("reads title and cover metadata from Comix initial data", function (assert) {
    let dom = new DOMParser().parseFromString(
        `<!doctype html><html><head>
            <script id="initial-data" type="application/json">
                {"queries":{"manga-detail":{"title":"Super Gene","poster":{"large":"https://cdn.comix.li/poster.jpg"}}}}
            </script>
        </head><body><h1>Fallback title</h1></body></html>`,
        "text/html"
    );
    let parser = new ComixLiParser();
    assert.equal(parser.extractTitleImpl(dom), "Super Gene");
    assert.equal(parser.findCoverImageUrl(dom), "https://cdn.comix.li/poster.jpg");
});

test("extracts images from Comix rendered reader pages in order", function (assert) {
    let dom = new DOMParser().parseFromString(
        `<!doctype html><html><head><base href="https://comix.li/title/0krjl-super-gene/5548133-chapter-34"></head>
        <body>
            <div class="rpage-page" data-page="1"><img src="/pages/1.webp"></div>
            <div class="rpage-page" data-page="2"><img src="/pages/2.webp"></div>
        </body></html>`,
        "text/html"
    );
    let content = new ComixLiParser().findContent(dom);
    let images = [...content.querySelectorAll("img")];
    assert.equal(images.length, 2);
    assert.equal(images[0].src, "https://comix.li/pages/1.webp");
    assert.equal(images[1].src, "https://comix.li/pages/2.webp");
});

test("extracts lazy-loaded manga pages in their original order", function (assert) {
    let dom = new DOMParser().parseFromString(
        `<!doctype html><html><head><base href="https://comix.li/chapter/super-gene-chapter-1"></head>
        <body><div class="reading-content">
            <img data-src="/images/page-01.jpg">
            <img data-original="/images/page-02.jpg">
            <img data-lazy-src="/images/page-03.jpg">
        </div></body></html>`,
        "text/html"
    );
    let content = new ComixLiParser().findContent(dom);
    let images = [...content.querySelectorAll("img")];
    assert.equal(images.length, 3);
    assert.equal(images[0].src, "https://comix.li/images/page-01.jpg");
    assert.equal(images[1].src, "https://comix.li/images/page-02.jpg");
    assert.equal(images[2].src, "https://comix.li/images/page-03.jpg");
});
