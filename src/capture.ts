import { NAME } from "./name";
import { pageMode, redactImage, regions, scrub, treatment, type Privacy } from "./privacy";

// The page screenshot, drawn in the browser by modern-screenshot from the
// page as it is, with the library's own windows and the site's `ignore`
// elements left out. Taken only when the person asks for it.
//
// The picture shows the screen, so only what is on it is copied in full. An
// element wholly off the screen keeps its own box (the library copies its
// width and height as pixels, so nothing on screen moves) but none of what is
// inside it, and its pictures are not loaded. On a long page most of the
// copying, and of the photos inlined, was for parts nobody sees.

/** The mark drawn on pictures: an annotation red, haloed so it shows on any page. */
export const MARK_COLOR = "#e5484d";

type Box = { left: number; top: number; width: number; height: number };
type Size = { width: number; height: number };

// Font rules are immutable assets within this document; keep their embedded
// bytes between captures, without caching any page pixels or private words.
const embeddedFonts = new Map<string, string>();

/** A screenshot with its private areas already painted over, and how many there were. */
export interface Capture {
  blob: Blob;
  redacted: number;
  wholePage: boolean;
}

export async function captureScreen(
  ignore: string,
  privacy: Privacy,
  progress: (percent: number) => void = () => {},
): Promise<Capture | null> {
  const root = document.documentElement;
  try {
    const mode = pageMode(privacy.pages);
    if (mode === "off") return null;
    const wholePage = mode === "blur";
    const viewport = { width: window.innerWidth, height: window.innerHeight };
    // Measured from the page itself, at the moment of capture.
    const areas = regions(privacy, (element) => Boolean(element.closest(ignore)));
    const { away, total } = offScreen(root, viewport);
    const { createContext, destroyContext, domToBlob } = await import("modern-screenshot");
    // Font embedding must use the same metrics as the measured page.
    await document.fonts?.ready;
    // The library waits for every picture on the page to load before copying,
    // for as long as its fetch timeout. A picture further down that loads only
    // when scrolled to never does, and held the screenshot for 30 seconds. The
    // pictures on the screen are waited for here instead; the library's own
    // wait is cut to a moment, and its fetches keep their full timeout.
    await mediaOnScreen(viewport);
    // Each clone is paired with the live element it came from: the filter
    // records an element just before it is cloned, and cloning finishes
    // children before their parent, so a stack holds the pairs in step.
    const originals: Element[] = [root];
    // A same-origin frame's clone is reported twice: once as the frame's page
    // root, then again after the frame's own styles are copied onto it.
    const frames = new WeakMap<Node, HTMLIFrameElement>();
    // Children each element has passed to the library so far, and the blank
    // videos left out among them, by the position their stand-ins take.
    const kept = new Map<Element, number>();
    const blanks = new Map<Element, { index: number; video: HTMLVideoElement }[]>();
    let placeholderIndex = 0;
    const context = await createContext(root, {
      filter: (node) => {
        // Nothing inside a frame is drawn: a same-origin frame is captured
        // blank, as a cross-origin one is. Its words are measured nowhere,
        // so drawing them could leak private ones.
        if (node.ownerDocument !== document) return false;
        // Nothing inside an element that is wholly off the screen is copied.
        const owner = node.parentNode instanceof ShadowRoot ? node.parentNode.host : node.parentNode;
        if (owner && away.has(owner as Element)) return false;
        // The element whose children are being cloned: its own clone is not yet reported.
        const parent = originals[originals.length - 1]!;
        const index = kept.get(parent) ?? 0;
        if (node.nodeType === Node.ELEMENT_NODE) {
          const element = node as Element;
          // Hidden subtrees have no layout or pixels to capture. The library's
          // temporary style sandbox must not be cloned into its own picture.
          if (element === context.sandbox || getComputedStyle(element).display === "none") return false;
          // A video with no source and no poster has nothing to draw, and the
          // library would wait forever for it to seek: a blank box stands in.
          if (element instanceof HTMLVideoElement && !element.currentSrc && !element.poster) {
            blanks.set(parent, [...(blanks.get(parent) ?? []), { index, video: element }]);
            return false;
          }
          originals.push(element);
        }
        kept.set(parent, index + 1);
        return true;
      },
      timeout: 1,
      includeStyleProperties: standardProperties(),
      width: window.innerWidth,
      height: window.innerHeight,
      scale: Math.min(window.devicePixelRatio || 1, 2),
      backgroundColor: getComputedStyle(document.body).backgroundColor,
      type: "image/png",
      // Copying the page is most of the work: 0 to 80. Loading its pictures and fonts: 80 to 95.
      progress: (current, count) => progress(80 + (count === 0 ? 10 : Math.round((current / count) * 10))),
      features: { restoreScrollPosition: true },
      onCloneNode: () => progress(80),
      onEmbedNode: () => progress(95),
      onCloneEachNode: (node) => {
        pair(node);
        return paced(node);
      },
    });
    let copied = 0;
    let shown = performance.now();
    // Every 50 ms of copying, the percentage moves and the browser gets to paint it.
    const paced = (node: Node): Promise<void> | void => {
      if (node.nodeType !== Node.ELEMENT_NODE) return;
      copied++;
      const now = performance.now();
      if (now - shown < 50) return;
      shown = now;
      progress(Math.min(80, Math.round((copied / total) * 80)));
      return new Promise((resolve) => setTimeout(resolve, 0));
    };
    const pair = (node: Node) => {
        // Element checks go by node type: a frame's clone belongs to the
        // frame's own window, where this window's classes do not match.
        if (node.nodeType !== Node.ELEMENT_NODE) return;
        const clone = node as Element;
        const known = frames.get(clone);
        if (known) return drawBlank(clone as HTMLElement, known, ignore);
        const original = originals.pop();
        // A clone that cannot stand for its original means the pairs slipped;
        // no picture is sent rather than one scrubbed in the wrong places.
        if (!original || !standsFor(clone, original)) throw new Error(OUT_OF_STEP);
        blanks.get(original)?.forEach(({ index, video }, inserted) => {
          const standIn = clone.ownerDocument.createElement("div");
          drawBlank(standIn, video, ignore);
          clone.insertBefore(standIn, clone.childNodes[index + inserted] ?? null);
        });
        if (original instanceof HTMLIFrameElement) {
          frames.set(clone, original);
          return drawBlank(clone as HTMLElement, original, ignore);
        }
        if (!(original instanceof HTMLElement) || !(node instanceof HTMLElement)) return;
        // Left out, but keeping its box so nothing around it moves.
        if (original.matches(ignore)) node.style.opacity = "0";
        if (node instanceof HTMLInputElement && node.type === "password") {
          node.value = "";
          node.setAttribute("value", "");
        }
        // Private words never reach the picture, even before the paint over them.
        const kind = wholePage && original === root ? "blur" : treatment(original, privacy);
        const parent = original.parentElement;
        if (kind && (!parent || treatment(parent, privacy) !== kind)) scrub(node, kind);
        if (away.has(original)) unload(node);
        else if (node instanceof HTMLImageElement && original instanceof HTMLImageElement) {
          inlineLoadedImage(original, node);
        }
        const style = getComputedStyle(original);
        if (node.matches("input, textarea")) {
          const placeholder = getComputedStyle(original, "::placeholder");
          const name = `${NAME}-placeholder-${placeholderIndex++}`;
          node.classList.add(name);
          context.svgStyleElement?.appendChild(
            document.createTextNode(
              `.${name}::placeholder { color: ${placeholder.color}; -webkit-text-fill-color: ${placeholder.webkitTextFillColor}; opacity: ${placeholder.opacity}; }`,
            ),
          );
        }
        const verticalGutter =
          original.offsetWidth -
          original.clientWidth -
          parseFloat(style.borderLeftWidth) -
          parseFloat(style.borderRightWidth);
        const horizontalGutter =
          original.offsetHeight -
          original.clientHeight -
          parseFloat(style.borderTopWidth) -
          parseFloat(style.borderBottomWidth);
        // Hide only phantom SVG scrollbars. Removing a real scrollbar also
        // removes its layout space and shifts centred or wrapping content.
        if (["auto", "scroll", "overlay"].includes(node.style.overflowX) && horizontalGutter < 1)
          node.style.overflowX = "hidden";
        if (["auto", "scroll", "overlay"].includes(node.style.overflowY) && verticalGutter < 1)
          node.style.overflowY = "hidden";
    };
    // The library makes its style sandbox on first use and loads it while
    // copying. With the pauses above, that load could land mid-copy, when the
    // sandbox has no page yet; made and loaded here first, it never does.
    context.sandbox = await sandbox();
    context.timeout = FETCH_TIMEOUT;
    context.fontCssTexts = new Map(embeddedFonts);
    try {
      const shot = await domToBlob(context);
      // Every recorded element has had its clone: any left over means a scrub may have missed.
      if (originals.length > 0) throw new Error(OUT_OF_STEP);
      const blob = await redactImage(shot, areas, privacy, viewport, wholePage);
      if (!blob) return null;
      progress(100);
      return { blob, redacted: areas.length, wholePage };
    } finally {
      context.fontCssTexts.forEach((css, rule) => embeddedFonts.set(rule, css));
      destroyContext(context);
    }
  } catch {
    return null;
  }
}

const OUT_OF_STEP = "Screenshot clones out of step with the page";

// Boxes whose size comes from what is inside them: an inline box, an element
// with no box of its own, and table parts, whose column widths are shared
// with every row. Their insides are always copied.
const SIZED_BY_INSIDES = new Set([
  "inline",
  "contents",
  "table",
  "inline-table",
  "table-row",
  "table-row-group",
  "table-header-group",
  "table-footer-group",
  "table-column",
  "table-column-group",
  "table-cell",
  "table-caption",
  "ruby",
  "ruby-text",
]);

/**
 * The elements wholly off the screen whose insides need not be copied, and
 * about how many elements will be copied, for the percentage.
 */
export function offScreen(root: Element, viewport: Size) {
  const away = new Set<Element>();
  let total = 0;
  const walk = (element: Element) => {
    total++;
    for (const child of element.children) {
      if (isAway(child, viewport)) {
        away.add(child);
        total++;
      } else walk(child);
    }
  };
  walk(root);
  return { away, total: Math.max(total, 1) };
}

function isAway(element: Element, viewport: Size) {
  // Shapes inside a drawing are measured with the drawing.
  if (element instanceof SVGElement && element.ownerSVGElement) return false;
  const box = element.getBoundingClientRect();
  if (box.width === 0 || box.height === 0 || visible(box, viewport)) return false;
  const style = getComputedStyle(element);
  if (SIZED_BY_INSIDES.has(style.display)) return false;
  // Something inside that spills out of the box, perhaps onto the screen, is kept.
  const spills =
    element.scrollHeight > element.clientHeight + 1 || element.scrollWidth > element.clientWidth + 1;
  return !(spills && (style.overflowX === "visible" || style.overflowY === "visible"));
}

/** A hidden, empty page the library reads default styles from, made as it makes it. */
async function sandbox() {
  const frame = document.createElement("iframe");
  frame.width = "0";
  frame.height = "0";
  frame.style.visibility = "hidden";
  frame.style.position = "fixed";
  const loaded = new Promise((resolve) => {
    frame.addEventListener("load", resolve, { once: true });
    setTimeout(resolve, 1000);
  });
  frame.srcdoc = '<!DOCTYPE html><meta charset="UTF-8"><title></title><body>';
  document.body.appendChild(frame);
  await loaded;
  return frame;
}

/**
 * Every CSS property but custom properties (--name). Computed values already
 * have var() resolved, so a copy never needs them, yet the library copied
 * each one onto every element: a site built with a design system has
 * hundreds on the root, inherited everywhere (over a thousand on Nuxt UI),
 * which made most of the copying, and of drawing the copy, slow.
 */
function standardProperties() {
  return Array.from(getComputedStyle(document.documentElement)).filter((name) => !name.startsWith("--"));
}

// How long a picture or font the copy needs may take to download: the library's own default.
const FETCH_TIMEOUT = 30_000;
// How long to wait for a picture on the screen that is still loading.
const MEDIA_TIMEOUT = 5_000;

/** Waits for the pictures on the screen that are still loading, for a few seconds at most. */
async function mediaOnScreen(viewport: Size) {
  const loading = Array.from(document.querySelectorAll("img")).filter(
    (image) => !image.complete && visible(image.getBoundingClientRect(), viewport),
  );
  await Promise.all(
    loading.map(
      (image) =>
        new Promise((resolve) => {
          image.addEventListener("load", resolve, { once: true });
          image.addEventListener("error", resolve, { once: true });
          setTimeout(resolve, MEDIA_TIMEOUT);
        }),
    ),
  );
}

// A transparent pixel: what an off-screen picture shows instead of its photo.
const NOTHING = "data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7";

/** An off-screen element's copy: its box only, with no picture to load. */
function unload(clone: HTMLElement) {
  clone.style.visibility = "hidden";
  clone.style.backgroundImage = "none";
  if (clone instanceof HTMLImageElement) {
    clone.removeAttribute("srcset");
    clone.src = NOTHING;
  }
}

// What modern-screenshot 4.7 draws in an element's place: a drawn canvas, a
// poster or a video frame as a picture, and a same-origin frame as its page's
// root. Any other kind change means the pairs slipped. A new stand-in in a
// later version stops the picture rather than misplacing a scrub.
const STAND_INS: Record<string, readonly string[]> = {
  canvas: ["img"],
  video: ["img", "canvas"],
  iframe: ["html"],
};

function standsFor(clone: Element, original: Element) {
  return clone.localName === original.localName || (STAND_INS[original.localName]?.includes(clone.localName) ?? false);
}

/**
 * Draws a clone as its original's own box with nothing inside: the original's
 * styles in full and nothing of what the clone was (for a same-origin frame,
 * its page's root with background, classes and pseudo-elements). Nothing
 * around it moves.
 */
function drawBlank(clone: HTMLElement, original: Element, ignore: string) {
  clone.replaceChildren();
  for (const name of clone.getAttributeNames()) clone.removeAttribute(name);
  const style = getComputedStyle(original);
  for (const name of style) clone.style.setProperty(name, style.getPropertyValue(name));
  // Frames and videos are replaced elements; a stand-in needs a block box to keep the size.
  if (style.display === "inline") clone.style.display = "inline-block";
  clone.style.overflow = "hidden";
  if (original.matches(ignore)) clone.style.opacity = "0";
}

/** Reuses decoded pixels instead of downloading each photo again to inline it. */
function inlineLoadedImage(original: HTMLImageElement, clone: HTMLImageElement) {
  if (!original.complete || !original.naturalWidth || !original.naturalHeight) return;
  try {
    const canvas = document.createElement("canvas");
    // Keep the source's aspect ratio and enough pixels for its displayed size.
    const scale = Math.min(
      2,
      Math.max(original.width / original.naturalWidth, original.height / original.naturalHeight) *
        Math.min(window.devicePixelRatio || 1, 2),
    );
    canvas.width = Math.max(1, Math.ceil(original.naturalWidth * scale));
    canvas.height = Math.max(1, Math.ceil(original.naturalHeight * scale));
    const context = canvas.getContext("2d");
    if (!context) return;
    context.drawImage(original, 0, 0, canvas.width, canvas.height);
    const source = canvas.toDataURL("image/png");
    clone.srcset = "";
    clone.src = source;
  } catch {
    // Cross-origin pixels may be protected; the library's normal CORS fetch remains.
  }
}

/** Bounds clipped to the screen, in CSS pixels, or null when off screen. */
export function visible(bounds: DOMRect | Box, size: Size): Box | null {
  const left = Math.max(0, bounds.left);
  const top = Math.max(0, bounds.top);
  const width = Math.min(size.width, bounds.left + bounds.width) - left;
  const height = Math.min(size.height, bounds.top + bounds.height) - top;
  return width > 0 && height > 0 ? { left, top, width, height } : null;
}

async function draw(
  blob: Blob,
  viewport: Size,
  paint: (image: ImageBitmap, scale: number) => HTMLCanvasElement | null,
): Promise<Blob | null> {
  try {
    const image = await createImageBitmap(blob);
    const canvas = paint(image, image.width / viewport.width);
    image.close();
    return canvas
      ? await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/png"))
      : null;
  } catch {
    return null;
  }
}

/** Just the picked part, cut from the screenshot. */
export function cropTo(blob: Blob, bounds: DOMRect, viewport: Size) {
  return draw(blob, viewport, (image, scale) => {
    const box = visible(bounds, viewport);
    if (!box) return null;
    const canvas = document.createElement("canvas");
    canvas.width = Math.ceil(box.width * scale);
    canvas.height = Math.ceil(box.height * scale);
    canvas
      .getContext("2d")
      ?.drawImage(
        image,
        box.left * scale,
        box.top * scale,
        box.width * scale,
        box.height * scale,
        0,
        0,
        canvas.width,
        canvas.height,
      );
    return canvas;
  });
}

/** The whole screen with the picked part outlined, as Marker.io and Jam send it. */
export function outline(blob: Blob, bounds: DOMRect, viewport: Size) {
  return draw(blob, viewport, (image, scale) => {
    const canvas = document.createElement("canvas");
    canvas.width = image.width;
    canvas.height = image.height;
    const context = canvas.getContext("2d");
    if (!context) return null;
    context.drawImage(image, 0, 0);
    const box = visible(bounds, viewport);
    if (!box) return canvas;
    const gap = 3 * scale;
    const rect = [
      box.left * scale - gap,
      box.top * scale - gap,
      box.width * scale + gap * 2,
      box.height * scale + gap * 2,
    ] as const;
    context.lineJoin = "round";
    context.strokeStyle = "rgba(255, 255, 255, 0.9)";
    context.lineWidth = 6 * scale;
    context.strokeRect(...rect);
    context.strokeStyle = MARK_COLOR;
    context.lineWidth = 3 * scale;
    context.strokeRect(...rect);
    return canvas;
  });
}
