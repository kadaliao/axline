# 14. Local text recognition for sparse windows

- **Status:** planned
- **Priority:** P1. It carries "text, not pixels" into the windows where accessibility
  shows nothing, with no model key and nothing leaving the Mac.
- **Depends on:** (05) helps: once Chromium accessibility is on, fewer windows are
  sparse, and what is left is what this plan is for. (01) for the measurements.
- **Size:** one session for the text lines (steps 1 to 5). The screenshot options
  (step 6) are a separate commit and can ship on their own.

## Why

- Canvas apps, games, custom-drawn views (some Electron, Qt and Java apps) and text
  inside images expose few or no elements. They still show text: button captions, menu
  entries drawn on a canvas, a game's score, a chat message rendered as an image.
- For such windows axline has two answers today, and both cost the caller:
  - with a vision key, `click_visual` and `read_visual` send a screenshot to a remote
    vision model, which takes seconds per call;
  - without one, the caller has to take a `screenshot` (an image in its context), work
    out a screen point with the formula in the reply, and send `click_at`.
- The sparse line in `renderHead` (`driver.ts`) always says "use click_visual /
  read_visual", but `mcp.ts` registers those tools only when a vision key is set
  (`hasVision`). Without a key, the caller is pointed at tools it doesn't have.
- Apple's Vision framework recognizes text and its bounding boxes on the device
  ([`VNRecognizeTextRequest`](https://developer.apple.com/documentation/vision/vnrecognizetextrequest)).
  It needs no model download, no key and no network. axline already captures windows in
  process (`captureWindow` in `main.swift`), so the image never has to leave the helper.

## What others do

- **Peekaboo** ([openclaw/Peekaboo](https://github.com/openclaw/Peekaboo), MIT),
  `peekaboo see --ocr` ([docs/commands/see.md](https://github.com/openclaw/Peekaboo/blob/main/docs/commands/see.md)):
  - adds the recognized text to the accessibility element map as `staticText` rows with
    bounds and a confidence;
  - keeps accessibility as the authority: OCR rows are marked non-actionable and are
    refused as element targets, so a deliberate click on one has to go by coordinates;
  - runs recognition locally, with no AI provider and without activating the target app;
  - keeps the "accessibility incomplete" warning in the result, so recognized text never
    makes a partial read look complete;
  - in `ObservationOCRService.swift`, uses the accurate recognition level with a fallback
    to the fast one, and filters observations by a minimum confidence;
  - `see --menubar` uses the same text recognition to read menu bar popovers.
- **native-devtools-mcp**
  ([vectora-foundry/native-devtools-mcp](https://github.com/vectora-foundry/native-devtools-mcp),
  MIT): its `find_text` searches the accessibility tree first and falls back to Vision
  text recognition when that finds nothing. For icons and toggles that have no text it
  adds template matching (`load_image` + `find_image`).
- **macbeth** ([wende/macbeth](https://github.com/wende/macbeth), MIT): ScreenCaptureKit
  window capture plus local Vision text recognition, as the fallback for content that
  macOS doesn't expose as useful accessibility data.
- **ghost-os** ([ghostwright/ghost-os](https://github.com/ghostwright/ghost-os), MIT)
  takes the other route: a local vision model (ShowUI-2B, 3.0 GB in its `ghost doctor`
  output) finds elements in screenshots. That is grounding, not text, and is out of
  scope here.

None of them was benchmarked for this plan; their READMEs and docs were read on
2026-12-14. Recognition speed and accuracy on axline's windows have to be measured (step 1).

## Current state in axline

- `screenshot(maxSide:)` in `main.swift` finds the observed window in the window list,
  captures it with ScreenCaptureKit (`captureWindow`, macOS 14 and later) or
  `/usr/sbin/screencapture`, writes a PNG to the temporary folder, and returns the window
  frame in points and the image size in pixels. It needs Screen Recording.
- The MCP `screenshot` tool (`mcp.ts`) returns that PNG, at most 1,280 px on its longer
  side, with the pixel-to-point formula. `click_visual` and `read_visual` use
  `VISION_MAX` (1,280 by default, `vision.ts`).
- `findText` in `main.swift` searches only the accessibility tree.
- Refs are numbers per `AXUIElement` (`refNumbers`), and `live` maps refs to `Target`s
  that each hold an `AXUIElement`. Nothing in the registry can stand for a piece of text
  that has no element.
- `renderHead` adds the sparse line when fewer than 5 elements have a label.
- `axline doctor` says Screen Recording is "needed only for click_visual / read_visual",
  which is already wrong (the `screenshot` tool needs it too).
- `mac/Package.swift` targets macOS 13; Vision is available there.

## Plan

1. **Measure first.** A debug request in the helper (`{"cmd":"ocr"}`) captures the
   observed window and returns the recognized lines with boxes and confidence. Run it on
   five sparse windows (a canvas app, a game or Chess, a sparse Electron window, an
   image-heavy web page, Preview showing a scanned PDF) and record, for each: time to
   capture, time to recognize at the accurate and fast levels, number of lines, and how
   many of the visible captions came out right. English and Chinese text both. Pick the
   level, the image size and a minimum confidence from these numbers, and put them in
   the pull request.
2. **Text lines in `observe`.** When a window is sparse (the same rule `renderHead`
   uses) and Screen Recording is granted, the helper recognizes the window's text and
   lists each line as an element:

       app: Chess | window: Game 1
       (accessibility info is sparse here: 12 lines below were read from the window image)
       e140 Text "New Game" [ocr]
       e141 Text "White to move" [ocr]

   - The exact wording is a prompt; try it on the built-in agent's planner and on one
     small model before settling on it. Candidates: a state mark (`[ocr]`), a role of its
     own (`OCR`), or plain `Text` lines with only the head line saying where they came
     from. Keep `docs/concepts.md`, the MCP instructions and the planner prompt in step.
   - Order lines top to bottom, then left to right, so they read like the window.
     Cap the number of lines (start with the 400-element budget's remainder).
   - Recognize once per reply, not on every poll. `settle` in `screen.ts` compares
     `shape()` across quiet reads every 50 ms; recognition on each of them would cost
     more than the read. Run it on the final observation of a settle (and on an explicit
     `observe`), and leave text lines out of `shape()`. A canvas that changed then shows
     up in the change reply, which compares full lines.
   - `AXLINE_OCR=0` turns it off; `AXLINE_OCR=always` adds text lines to every window, for
     testing. Without Screen Recording, the sparse line says that turning it on would
     let axline read the window's text.
3. **Refs for text lines.** A text line needs a ref that stays the same while the same
   text is in the same place, or every reply would be a full screen.
   - Give text lines their own key in the registry: the text and its box rounded to a
     few points, mapped to a number from the same counter, so they never collide with
     element refs. `Target` then needs an optional element (or a separate small table).
   - `press{ref}` on a text line is a real click at the middle of its box (the same
     path as web content, `realClick`), and the reply says `"via":"click"`. `find_text`
     and `click_at` work as before.
   - Peekaboo refuses text rows as targets, because a caption's middle isn't always the
     control (a label beside a checkbox). axline accepts them, because saving the caller an
     image and arithmetic is the point. The change reply is the check, and `press`
     results on text lines say so. Record in the pull request how often a press on a
     text line hit the wrong thing in step 1's windows.
4. **`find_text` falls back to text recognition** when the tree has no hit, as
   native-devtools-mcp does. Its hits are marked as read from the image, and a hit that
   is on screen as a text line names that line's ref.
5. **The sparse line and the agent.**
   - `renderHead` mentions `click_visual` / `read_visual` only when they exist, which
     means passing it whether vision is configured. Fix this first: it is wrong today.
   - The planner prompt (`policy.ts`) gets one line on text lines.
   - The local finish check (`confirmed`, `proofOf`, `unseenClaim` in `agent.ts`) is
     not loosened: text lines don't count as proof at first, because a misread could
     confirm a goal. Add tests to `agent.test.ts` for that. Revisit with numbers from
     step 1 if it costs turns.
   - `axline doctor` says what Screen Recording is for: the screenshot tool, text
     recognition and the vision tools.
6. **Screenshot options** (separate commit). The MCP `screenshot` tool gets optional
   fields:
   - `format: "jpeg"` and `max` (longest side in pixels). Orca's `--screenshot-format
     jpeg` and `--screenshot-max-edge` do the same; Orca fills a white background behind
     JPEGs because window corners are transparent (`ScreenshotEncoding.swift`). Measure
     the bytes of a 1,280 px PNG and JPEG of three windows before choosing a default.
   - `marks: true` draws each listed element's ref on the image at its frame (elements
     already carry `f`), plus text lines from step 2. ghost-os (`ghost_annotate`) and
     Peekaboo (`see --annotate`) do this so a vision-capable caller picks a mark instead
     of computing a point; the caller then acts on the ref with no coordinate math.
     Peekaboo places labels outside the element where there is room, scoring candidate
     spots so labels don't cover dense UI; start simpler (a small label at each frame's
     top-left corner) and look at a dense window before doing more.
   - The formula line stays for `click_at`.

## Out of scope

- Grounding models (ghost-os's ShowUI-2B, Peekaboo's model analysis). `click_visual`
  remains the way to find something that has no text.
- Template matching for icons (native-devtools-mcp's `find_image`).
- Text recognition on windows that aren't sparse, by default.

## Done when

- In at least three of step 1's sparse windows, `observe` lists text lines with refs,
  and `press` on one does what clicking that caption does. Before and after numbers:
  turns, tokens and whether a screenshot was needed, for one task per window, with and
  without a vision key.
- A caller without a vision key is never told to use `click_visual` or `read_visual`.
- Unit tests cover: text-line refs staying stable across two reads of the same window,
  text lines left out of `shape()`, and the finish check ignoring text lines.
- Concepts, MCP, configuration (`AXLINE_OCR`) and troubleshooting are updated in both
  languages, with changelog entries; the MCP instructions and planner prompt match.

## Notes

- Capturing needs Screen Recording; reading the tree doesn't. Many MCP users grant only
  Accessibility, so the sparse line must keep working without it.
- ScreenCaptureKit captures a window's own content (`desktopIndependentWindow`), so a
  window covered by others should still be read without raising it, which fits plan 06.
  It has to be on screen: `captureWindow` asks for on-screen windows only, so minimized
  windows have no image. Check the covered case in step 1.
- Recognized text is screen content like any other: it stays local, and plan 12's
  redaction applies to it.
