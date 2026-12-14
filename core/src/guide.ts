// `axline guide`: the guide for agents, which the skill (skills/axline/SKILL.md) tells them to print. It is the MCP
// server's instructions, from the same function mcp.ts sends, plus what an agent needs when the server isn't there or
// can't work. A prompt too: keep it short and in step with docs/mcp.md and docs/troubleshooting.md.
import { instructions } from "./instructions.ts";
import { VERSION } from "./version.ts";

export const SETUP_PART = `Setup and troubleshooting:
- No observe or act tool among yours: the axline MCP server isn't connected to you. Ask the user to run
  \`axline setup\` (it lists the clients), then \`axline setup <client>\`, and to start a new session. It changes their
  client's config, so don't run it without asking.
- An error about Accessibility permission: macOS checks the app that started you (the terminal, for a command-line
  agent; Claude Desktop or Cursor themselves). The user grants it in System Settings > Privacy & Security >
  Accessibility, then reopens that app; \`axline doctor\`, run from there, says what is missing. screenshot also needs
  Screen Recording, in the same place.
- click_visual, read_visual and run_task appear only when their model keys are set.
- \`axline --version\` names the build that runs. Don't call \`ocu\`: that name may be another program.`;

export const guide = (hasVision: boolean) =>
  `axline ${VERSION}: the axline MCP server's instructions, then setup and troubleshooting.\n\n` +
  `${instructions(hasVision)}\n\n${SETUP_PART}\n`;
