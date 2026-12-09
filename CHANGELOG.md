# Changelog

## Unreleased

- Screenshots copy standard CSS properties only, never custom properties (`--name`). Computed values already have `var()` resolved, yet every custom property was copied onto every element: over a thousand each on a Nuxt UI page, which made copying and drawing the copy take seconds.
- Screenshots no longer wait for pictures off the screen. The screenshot library waited up to 30 seconds for every picture on the page to load, and a picture further down that loads only when scrolled to never does; on a store home page the screenshot sat at 0% for half a minute. Luh now waits, for 5 seconds at most, only for pictures on the screen that are still loading.
- Screenshots copy only what is on the screen. An element wholly off the screen keeps its box, so nothing on screen moves, but nothing inside it is copied and its pictures are not loaded. On long pages most of the copying was for parts nobody sees.
- The screenshot percentage moves while the page is copied (0 to 80%), then while pictures and fonts load (80 to 95%). It sat at 0% for most of the wait.
- The window opens above the picked element's outline. The outline was put in the top layer after the window, so it drew over it.
- The window opens tall enough to show everything without scrolling, as far as the screen allows. Beside a large pick it opened at 320px and scrolled.

## 0.5.1

- Frames are drawn blank in screenshots, with their own box kept, as cross-origin frames already were. A same-origin frame's words were drawn unscrubbed, private areas included.
- A same-origin frame no longer throws off the pairing of copied elements with the page, which could scramble public words near it (a price "2.00" drawn as "0.00" in Xs).
- If the copy ever falls out of step with the page, no screenshot is produced rather than one redacted in the wrong places. The check allows the screenshot library's own stand-ins (a drawn canvas, a poster or a video frame copied as a picture), so pages with charts, maps, signature pads and videos still get screenshots, blurred or hidden where private.
- A blank frame is drawn with the frame element's own styles only; nothing of the framed page's root (background, border, shadow) is drawn.
- A video with no source and no poster (such as a camera preview) no longer stalls the screenshot forever; a blank box of its size stands in.
- The browser tests fail when tesseract is missing, rather than skipping the OCR checks.

## 0.5.0

- Private by default: typed fields are hidden in screenshots unless `maskInputs: false`.
- `data-luh="blur"` and `data-luh="hide"` mark private areas, inherited by children; the attribute name is the `privacyAttribute` setting.
- `redact: { blur, hide }` selector lists cover markup a host cannot change.
- `pages` rules turn Luh off on matching pages, or blur every screenshot there whole. `pageMode()` is exported.
- Redaction is painted into the picture's pixels in the browser, after the page copy's private words are scrambled; a failed redaction produces no screenshot. The preview is the picture that is sent.
- `blurStrength` (default 12, minimum 6) and `hideColor` settings.
- Picked and selected words leave out private areas; the page title is left out when it repeats a private area's words.
- The window says how many private areas were covered, and each picture has a **Blur** action that opens the editor with Blur chosen.
- The library's own `[data-luh]` marker no longer matches `data-luh="blur"` or `"hide"`.
- Browser tests check the sent PNG by pixels and OCR.

## 0.4.2

- Picking another target keeps every image in the draft, including screenshots taken before the pick. Images leave only when the person removes them.

## 0.4.1

- Optional `pickLabel` adds a window action to point at another part of the page. The draft's text, kind and images stay in the window, and cancelling or denied permission returns to it.

## 0.4.0

- Comment mode turns off after an accepted send by default. `deactivateOnSubmit: false` retains continuous picking.
- Pending or refused sends keep the mode and draft. A late acknowledgement does not deactivate a newer draft.

## 0.3.0

- Light, dark and automatic palettes update across picker, note window and image editor while preserving host CSS tokens.
- Stable shadow parts and the public detached `luh-surface` host support host-owned control and layout styles.
- Typed SVG factories replace icons across the optional trigger, note window and drawing tools.
- An optional styleable trigger opens ordinary feedback; existing host buttons remain independent.
- Styling examples cover plain websites, Tailwind and Nuxt UI, with verified browser part styling.
- Attribution names 135 Main Community Church.

## 0.2.0

- Standalone package builds ESM JavaScript, declaration types and a browser registration entry.
- Hosts configure access, name collection, screenshots, drawing and element picking.
- Language dictionaries merge base and exact locales with final label overrides.
- Typed open, close, sent and change events expose lifecycle details.
- Public API tests cover delivery failures, permissions, names, feature switches and lifecycle isolation.
- A standalone demo and GitHub installation instructions support independent adoption.

## 0.1.0

- Initial framework-free note window, element picker, optional screenshot capture and image editor.
- One host delivery hook, configurable kinds, context, translated words and CSS theme tokens.
