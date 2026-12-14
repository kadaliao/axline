// The MCP server's instructions: the loop, how to pick an action, what to do when stuck. A prompt that models depend
// on (see AGENTS.md): mcp.ts sends it at initialize, and `axline guide` prints it for agents that load a skill, so the
// two can't drift. hasVision: the stuck line names click_visual / read_visual only when those tools are registered.
import { setting } from "./env.ts";

/** Whether a vision key is set, so click_visual and read_visual are registered (mcp.ts) and named (here). */
export const visionConfigured = (env: Record<string, string | undefined> = process.env) =>
  !!(setting("AXLINE_VISION_API_KEY", env) ?? env.STEPFUN_API_KEY);

export const instructions = (hasVision: boolean) => `Drive macOS apps through their accessibility tree. The loop:
1. observe{app:"<name>"} once. Always name the app: the frontmost app is usually your own host.
2. act on refs. Refs are stable: an element keeps its ref as long as it is on screen, so a ref stays usable
   until a reply marks it gone. Each act reply says what changed:
   - "did not change": the screen is as before; all refs still hold.
   - "changed: ... Only these lines changed": a short list, every other ref is unchanged and still valid:
       + e45 Button "C"                       new element
       ~ e3 Text "7"   (was: Text "0")        same element, new label, value or state
       - e2 Button "AC"                       gone: don't use e2 any more
   - otherwise the full screen (another window, a big change, and every few replies): use only refs in it.
   State follows the label: [checked], [selected], [mixed], [disabled]; = "..." is a field's current value.
   A SecureTextField is a password field: its text is never shown, [filled] when it holds some. Type into it only with its ref.
   A "dialog open" line under the window means a sheet or alert is up: its controls are listed first; deal with it first.
3. Batch predictable steps with act{..., then:[...]} (e.g. typing a number on a keypad).
Picking an action:
- Text fields: set_value{ref,text} (or type{text,ref}); press return with key{key:"return"} if needed.
- Commands are often faster through menu{path:[...]} or a shortcut key{key:"cmd+n"} than through buttons.
- Long pages: find_text{text} searches the whole window, including off-screen content.
- Lists: a "showing N of M rows" line means rows are hidden: scroll{ref,direction} it, or find_text.
- Rows and file items (files in Finder or an open/save panel, mails): press{ref} is a single click: it selects the item (in Finder's
  column view that shows a folder's contents); press{ref, extend:true} adds it to the selection. open{ref} is a double click: it opens
  the file or goes into the folder.
- Repeated keys: key{key:"down", repeat:5} instead of listing the same key many times.
- Finder sizes: select the folder and use cmd+i; with many files selected, use cmd+ctrl+i (one summary window), not cmd+i (one window per file).
- Open things with open_app / open_url instead of clicking around Finder or the Dock.
- Slow work (export, download, page load): wait{text} (or ref+state) returns once it holds. Don't poll with observe or sleep.
When stuck:
- Watch "other windows of this app": an action may open several windows at once. Close extras in one batch or with a "close all" shortcut instead of one per step.
- "did not change" means the action had no effect: pick a different element, try the menu or a shortcut. Don't repeat the same action.
- "unknown ref": that element is no longer on screen; pick one from the latest reply.
- Element missing or the list is sparse (canvas, games, some web views): ${hasVision ? "click_visual{target} / read_visual{question}, or " : ""}screenshot, then click_at{x,y} with the screen point it tells you how to compute.
- Errors about Accessibility permission or a locked screen: stop and tell the user; retrying won't help.
- An error starting "refused:" says what was refused and why; nothing was done. Follow what it says; don't retry it.
Finish by checking the result in the latest reply rather than assuming the action worked.`;
