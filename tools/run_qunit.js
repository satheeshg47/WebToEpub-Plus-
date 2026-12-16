"use strict";

const { spawn } = require("child_process");
const { chromium } = require("playwright");

async function main() {
    const server = spawn(
        process.execPath,
        [require.resolve("http-server/bin/http-server"), ".", "-p", "8080", "-s"],
        { stdio: "ignore" }
    );
    let browser;

    try {
        let ready = false;
        for (let attempt = 0; attempt < 30; attempt++) {
            try {
                let response = await fetch("http://127.0.0.1:8080/unitTest/Tests.html");
                if (response.ok) {
                    ready = true;
                    break;
                }
            } catch (_) {
                // The local test server is still starting.
            }
            await new Promise(resolve => setTimeout(resolve, 1000));
        }
        if (!ready) {
            throw new Error("QUnit test server did not start.");
        }

        browser = await chromium.launch({ headless: true });
        const page = await browser.newPage();
        const pageErrors = [];
        page.on("pageerror", error => pageErrors.push(error.message));

        await page.goto(
            "http://127.0.0.1:8080/unitTest/Tests.html?filter=ComixLiParser&ci=1",
            { waitUntil: "load" }
        );
        await page.waitForFunction(
            () => window.__qunitResult !== undefined,
            null,
            { timeout: 60000 }
        );

        const result = await page.evaluate(() => window.__qunitResult);
        console.log("Comix.li QUnit results:", JSON.stringify(result));
        if (pageErrors.length > 0) {
            console.error("Browser errors:", pageErrors.join("\n"));
        }
        if (!result || result.failed > 0 || pageErrors.length > 0) {
            throw new Error("Comix.li QUnit tests failed.");
        }
    } finally {
        if (browser) {
            await browser.close();
        }
        server.kill();
    }
}

main().catch(error => {
    console.error(error);
    process.exitCode = 1;
});
