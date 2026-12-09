// Real-browser proof that private areas are unreadable in the picture Luh
// sends: Chromium draws the page, and the sent PNG is checked twice, by its
// pixels and by OCR (tesseract, required). A public line on the same page
// must stay readable, so an empty OCR result can never pass by accident.
import { execFileSync } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { chromium, type Browser, type Page } from "playwright-core";
import { createServer, type ViteDevServer } from "vite";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

let server: ViteDevServer;
let browser: Browser;
let base: string;
const folder = mkdtempSync(join(tmpdir(), "luh-privacy-"));

beforeAll(async () => {
  // Without OCR the word checks would prove nothing, so a missing tesseract fails the run.
  try {
    execFileSync("tesseract", ["--version"], { stdio: "ignore" });
  } catch {
    throw new Error("tesseract is required for the browser tests: install it (Arch: tesseract tesseract-data-eng; Debian: tesseract-ocr)");
  }
  server = await createServer({
    root: join(import.meta.dirname, "fixture"),
    configFile: false,
    logLevel: "error",
    server: { port: 0, host: "127.0.0.1" },
  });
  await server.listen();
  const address = server.httpServer!.address();
  base = `http://127.0.0.1:${typeof address === "object" && address ? address.port : 0}`;
  browser = await chromium.launch();
}, 60_000);

afterAll(async () => {
  await browser?.close();
  await server?.close();
});

async function openPage(path: string) {
  const page = await browser.newPage({ viewport: { width: 900, height: 600 }, colorScheme: "light" });
  await page.goto(`${base}/${path}`);
  await page.waitForFunction(() => Boolean(window.luh));
  return page;
}

/** Opens the window, takes the screenshot, sends, and returns what was sent. */
async function send(page: Page) {
  await page.evaluate(() => window.luh.open());
  await page.locator("luh-surface textarea").fill("Looks off");
  await page.locator('luh-surface [part~="screenshot"]').click();
  await page.locator("luh-surface .cm-image").first().waitFor();
  const covered = await page.locator('luh-surface [part~="covered"]').textContent();
  await page.locator('luh-surface [part~="send"]').click();
  await page.waitForFunction(() => window.luhSent !== null);
  const sent = await page.evaluate(() => window.luhSent!);
  return { ...sent, covered };
}

/** Dark pixels inside each element's box: ink left from its words. */
function ink(page: Page, png: string, ids: string[]) {
  return page.evaluate(
    async ({ png, ids }) => {
      const image = await createImageBitmap(await (await fetch(`data:image/png;base64,${png}`)).blob());
      const scale = image.width / window.innerWidth;
      const canvas = new OffscreenCanvas(image.width, image.height);
      const context = canvas.getContext("2d")!;
      context.drawImage(image, 0, 0);
      const count = (box: DOMRect) => {
        const data = context.getImageData(box.left * scale, box.top * scale, box.width * scale, box.height * scale).data;
        let dark = 0;
        for (let i = 0; i < data.length; i += 4)
          if (0.2126 * data[i]! + 0.7152 * data[i + 1]! + 0.0722 * data[i + 2]! < 60) dark++;
        return dark;
      };
      return Object.fromEntries(ids.map((id) => [id, count(document.getElementById(id)!.getBoundingClientRect())]));
    },
    { png, ids },
  );
}

/** The colour drawn at the middle of each side of each element's border box, inset half a pixel. */
function borders(page: Page, png: string, ids: string[]) {
  return page.evaluate(
    async ({ png, ids }) => {
      const image = await createImageBitmap(await (await fetch(`data:image/png;base64,${png}`)).blob());
      const scale = image.width / window.innerWidth;
      const canvas = new OffscreenCanvas(image.width, image.height);
      const context = canvas.getContext("2d")!;
      context.drawImage(image, 0, 0);
      const at = (x: number, y: number) => [...context.getImageData(Math.floor(x * scale), Math.floor(y * scale), 1, 1).data.slice(0, 3)];
      return Object.fromEntries(
        ids.map((id) => {
          const box = document.getElementById(id)!.getBoundingClientRect();
          const middle = { x: box.left + box.width / 2, y: box.top + box.height / 2 };
          return [id, [at(box.left + 0.5, middle.y), at(box.right - 0.5, middle.y), at(middle.x, box.top + 0.5), at(middle.x, box.bottom - 0.5)]];
        }),
      );
    },
    { png, ids },
  );
}

function ocr(png: string, name: string) {
  const file = join(folder, `${name}.png`);
  writeFileSync(file, Buffer.from(png, "base64"));
  const words = execFileSync("tesseract", [file, "stdout"], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });
  return { file, words, squashed: words.toUpperCase().replace(/[^A-Z0-9]/g, "") };
}

const SECRETS = ["SALARY", "85000", "SECRET", "4417", "JANE", "EXAMPLE", "PHONE", "7095550199", "CUTOFF", "4242"];

describe("private areas in the sent screenshot", () => {
  it("leaves a marked element, a hidden area, a selector and a typed field unreadable", async () => {
    const page = await openPage("index.html");
    const sent = await send(page);
    expect(sent.screenshot).toBeTruthy();
    // The window showed exactly the picture that was sent.
    expect(sent.preview).toBe(sent.screenshot);
    expect(sent.covered).toContain("5 private areas covered");
    const dark = await ink(page, sent.screenshot!, ["public", "marked", "hidden", "email", "phone", "clip", "beside"]);
    expect(dark.public).toBeGreaterThan(200);
    for (const id of ["marked", "hidden", "email", "phone", "clip"]) expect(dark[id], id).toBe(0);
    // Cut-off words are covered only where they are drawn: the words beside stay sharp.
    expect(dark.beside).toBeGreaterThan(100);
    const read = ocr(sent.screenshot!, "marked");
    console.info(`OCR of ${read.file}:\n${read.words}`);
    expect(read.squashed).toContain("PUBLICCONTROLWORDS");
    expect(read.squashed).toContain("BESIDE");
    for (const secret of SECRETS) expect(read.squashed, secret).not.toContain(secret);
    await page.close();
  }, 60_000);

  it("blurs the whole screenshot on a blurred page and sends no picked words", async () => {
    const page = await openPage("blurred.html");
    const sent = await send(page);
    expect(sent.covered).toContain("whole screenshot is blurred");
    const dark = await ink(page, sent.screenshot!, ["public", "marked"]);
    expect(dark.public).toBe(0);
    const read = ocr(sent.screenshot!, "blurred");
    console.info(`OCR of ${read.file}:\n${read.words}`);
    for (const secret of ["PUBLIC", "CONTROL", ...SECRETS]) expect(read.squashed, secret).not.toContain(secret);
    await page.close();
  }, 60_000);

  it("keeps public words beside same-origin frames readable and draws no word from inside a frame", async () => {
    const page = await openPage("framed.html");
    // Both frames are readable from the page, so the screenshot library walks into them.
    expect(await page.evaluate(() => [...document.querySelectorAll("iframe")].every((frame) => frame.contentDocument?.body?.textContent?.trim()))).toBe(true);
    const sent = await send(page);
    expect(sent.screenshot).toBeTruthy();
    const read = ocr(sent.screenshot!, "framed");
    console.info(`OCR of ${read.file}:\n${read.words}`);
    expect(read.squashed).toContain("PUBLICCONTROLWORDS");
    expect(read.squashed).toContain("PRICE200EACH");
    expect(read.squashed).toContain("AFTERFRAMEWORDS");
    for (const secret of ["SALARY", "FRAMED", "7171", "HIDDEN", "5151", "MARY", "4040404", "INLINE", "6161", "TYPED", "3131"])
      expect(read.squashed, secret).not.toContain(secret);
    const dark = await ink(page, sent.screenshot!, ["public", "price", "after", "wrapped", "same", "plain", "inline"]);
    for (const id of ["public", "price", "after"]) expect(dark[id], id).toBeGreaterThan(200);
    // Frames are drawn blank, as a cross-origin frame is: no word from inside one, private or not.
    for (const id of ["wrapped", "same", "plain", "inline"]) expect(dark[id], id).toBe(0);
    // Each blank frame keeps the frame's own box, its default size and inset border included: nothing around it moves.
    const lines = await borders(page, sent.screenshot!, ["same", "plain", "inline"]);
    for (const [id, sides] of Object.entries(lines))
      for (const side of sides) expect(Math.min(...side), `${id} border`).toBeLessThan(200);
    await page.close();
  }, 60_000);

  it("draws public canvases and video posters, and covers private ones", async () => {
    const page = await openPage("media.html");
    // The screenshot library clones a drawn canvas and a poster video as pictures.
    await page.waitForFunction(() => [...document.querySelectorAll("video")].every((video) => video.poster && !video.currentSrc));
    const sent = await send(page);
    expect(sent.screenshot).toBeTruthy();
    expect(sent.covered).toContain("4 private areas covered");
    const read = ocr(sent.screenshot!, "media");
    console.info(`OCR of ${read.file}:\n${read.words}`);
    for (const words of ["PUBLICCONTROLWORDS", "CHART200", "POSTERWORDS", "AFTERMEDIAWORDS"]) expect(read.squashed, words).toContain(words);
    for (const secret of ["SIGNED", "8181", "SECRET", "4417", "CLIP", "6262", "JANE"]) expect(read.squashed, secret).not.toContain(secret);
    const dark = await ink(page, sent.screenshot!, ["public", "chart", "clip", "after", "signature", "pad", "hidden", "blurred"]);
    for (const id of ["public", "chart", "clip", "after"]) expect(dark[id], id).toBeGreaterThan(200);
    for (const id of ["signature", "pad", "hidden", "blurred"]) expect(dark[id], id).toBe(0);
    await page.close();
  }, 60_000);

  it("takes the picture on a page with forms, drawings, media, components and pictures", async () => {
    const page = await openPage("realistic.html");
    await page.waitForFunction(() => customElements.get("x-card") && [...document.images].every((image) => image.complete));
    const sent = await send(page);
    expect(sent.screenshot).toBeTruthy();
    const read = ocr(sent.screenshot!, "realistic");
    console.info(`OCR of ${read.file}:\n${read.words}`);
    for (const words of ["PUBLICCONTROLWORDS", "AFTERPAGEWORDS", "SHADOWWORDS", "SLOTTEDWORDS"]) expect(read.squashed, words).toContain(words);
    for (const secret of ["BLURRED", "1212", "HUNTER", "FRAMED", "7171"]) expect(read.squashed, secret).not.toContain(secret);
    // A video with nothing to draw keeps its box: the words beside it stay where they are.
    const dark = await ink(page, sent.screenshot!, ["public", "after", "beside-video"]);
    for (const id of ["public", "after"]) expect(dark[id], id).toBeGreaterThan(200);
    expect(dark["beside-video"]).toBeGreaterThan(50);
    await page.close();
  }, 60_000);

  it("copies only what is on the screen of a long page, and the percentage moves while it does", async () => {
    const page = await openPage("long.html");
    await page.waitForFunction(() => [...document.images].every((image) => image.complete || image.loading === "lazy"));
    // Every percentage the Screenshot button shows while the picture is taken.
    await page.evaluate(() => {
      const shown: string[] = ((window as unknown as { shown: string[] }).shown = []);
      new MutationObserver(() => {
        const text = window.luh.surface.shadowRoot!.querySelector('[part~="screenshot"]')?.textContent ?? "";
        if (/\d+%/.test(text)) shown.push(text.match(/\d+%/)![0]);
      }).observe(window.luh.surface.shadowRoot!, { subtree: true, childList: true, characterData: true });
    });
    const started = Date.now();
    const sent = await send(page);
    // A picture below the screen that never loads is not waited for (the library waited 30 seconds).
    expect(Date.now() - started).toBeLessThan(15_000);
    const read = ocr(sent.screenshot!, "long");
    for (const words of ["PUBLICCONTROLWORDS", "TOPOFCOLUMNWORDS"]) expect(read.squashed, words).toContain(words);
    // The column keeps its height without the rows below the screen, so its top line stays where it is.
    const dark = await ink(page, sent.screenshot!, ["public", "column-top"]);
    for (const id of ["public", "column-top"]) expect(dark[id], id).toBeGreaterThan(200);
    const shown = await page.evaluate(() => (window as unknown as { shown: string[] }).shown.map((each) => parseInt(each)));
    expect(shown.some((percent) => percent > 0 && percent < 80), shown.join(" ")).toBe(true);
    // The rows below the screen are left out; the column they are in, which reaches the screen, is copied.
    // A string, so the test runner leaves the page's own import alone.
    const away = await page.evaluate(`(async () => {
      const { offScreen } = await import("/@fs${join(import.meta.dirname, "../src/capture.ts")}");
      const { away } = offScreen(document.documentElement, { width: innerWidth, height: innerHeight });
      return ["far", "rows", "column", "column-top", "public"].filter((id) => away.has(document.getElementById(id)));
    })()`);
    expect(away).toEqual(["far", "rows"]);
    await page.close();
  }, 60_000);

  it("does not open on an off page", async () => {
    const page = await openPage("off.html");
    await page.evaluate(() => window.luh.open());
    expect(await page.evaluate(() => window.luh.isOpen)).toBe(false);
    expect(await page.evaluate(() => window.luh.allowed)).toBe(false);
    await page.close();
  });

  it("reads the same page clearly with privacy off, so the checks above can fail", async () => {
    const page = await openPage("index.html");
    await page.evaluate(() => {
      document.querySelectorAll("[data-luh]").forEach((each) => each.removeAttribute("data-luh"));
      window.luh.configure({ redact: {}, maskInputs: false });
    });
    const sent = await send(page);
    const dark = await ink(page, sent.screenshot!, ["marked", "hidden", "email"]);
    for (const id of ["marked", "hidden", "email"]) expect(dark[id], id).toBeGreaterThan(200);
    const read = ocr(sent.screenshot!, "control");
    expect(read.squashed).toContain("SALARY85000");
    await page.close();
  }, 60_000);
});
