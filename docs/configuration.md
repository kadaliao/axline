# Configuration

**English** · [简体中文](configuration.zh-CN.md)

axline is configured with environment variables. `axline doctor` checks which keys answer and
suggests a working vision setup. It prints variable names, never key values.

Each `AXLINE_*` variable below was called `OCU_*` up to 0.7.2. The old names are still
read when the new one isn't set; the new one wins when both are (see
[moving from ocu](troubleshooting.md#moving-from-ocu-to-axline)).

Under MCP, set these in the server's `env` config, or let the server borrow them from
your login shell (see [MCP setup](mcp.md#model-keys-under-gui-apps)).

- [Planner](#planner)
- [Jev and fast models](#jev-and-fast-models)
- [Vision models](#vision-models)
- [Action cache](#action-cache)
- [Helper and MCP server](#helper-and-mcp-server)
- [Safety](#safety)
- [Install and debugging](#install-and-debugging)

## Planner

Needed for `axline run` and the MCP `run_task` tool. Any OpenAI-compatible chat API works.

| Variable | Default | Meaning |
| --- | --- | --- |
| `AXLINE_API_KEY` | `DEEPSEEK_API_KEY` | Planner API key |
| `AXLINE_BASE_URL` | `https://api.deepseek.com` | Planner base URL (`/chat/completions` is appended) |
| `AXLINE_MODEL` | `deepseek-chat` | Planner model |

## Jev and fast models

All optional. See [built-in agent](agent.md#models) for how they work together.

| Variable | Default | Meaning |
| --- | --- | --- |
| `TYPESAFE_API_KEY` | – | Turns on Jev as the done judge |
| `AXLINE_JEV` | on | `0` turns Jev off even when the key is set |
| `AXLINE_JEV_PRESS` | off | `1` also lets Jev pick presses |
| `AXLINE_JEV_MODEL` | `jev-latest` | Jev model |
| `TYPESAFE_BASE_URL` | `https://api.typesafe.ai` | Jev API base |
| `AXLINE_JEV_DONE_MIN` | `0.9` | How sure the done judge must be before the planner is asked again |
| `AXLINE_JEV_DONE_WAIT_MS` | `300` | How long the done judge may take after the planner has answered |
| `AXLINE_JEV_SEQ` | `2` | How many presses in a row Jev may pick in press mode |
| `AXLINE_PLANNER_GRACE_MS` | `400` | In press mode, how long to wait for the planner before taking Jev's presses |
| `AXLINE_FAST_MIN_CONF` | `0.8` | Minimum confidence for a Jev press or a fast-server step |
| `AXLINE_FAST_TIMEOUT_MS` | `3000` | Timeout for Jev and fast-model requests |
| `AXLINE_FAST_MODEL` | – | A fast chat model (for example `jev@latest` on aihubmix) that proposes one step, or replies `defer` |
| `AXLINE_FAST_BASE_URL` | `https://aihubmix.com/v1` | Base URL for `AXLINE_FAST_MODEL` |
| `AXLINE_FAST_API_KEY` | `AIHUBMIX_API_KEY` | Key for `AXLINE_FAST_MODEL` |
| `AXLINE_FAST_URL` | – | Your own decision server. axline POSTs `{goal, observation}` and expects `{step, confidence}` within 1.5 s |

When more than one fast option is set, Jev press mode comes first, then `AXLINE_FAST_MODEL`,
then `AXLINE_FAST_URL`.

## Vision models

Used by the screenshot fallback (`click_visual`, `read_visual`) in both the agent and the
MCP server. Needs Screen Recording permission.

| Variable | Default | Meaning |
| --- | --- | --- |
| `AXLINE_VISION_API_KEY` | `STEPFUN_API_KEY` | Vision API key |
| `AXLINE_VISION_BASE_URL` | `https://api.stepfun.com/v1` | Vision base URL |
| `AXLINE_VISION_MODEL` | `step-gui` | Model that locates elements (`click_visual`) |
| `AXLINE_VISION_READ_MODEL` | `step-1o-turbo-vision` | Model that answers questions (`read_visual`) |
| `AXLINE_VISION_COORDS` | normalized | Locating expects coordinates from 0 to 1000. Set `pixels` for models that return image pixels |
| `AXLINE_VISION_MAX` | `1280` | Longest side of screenshots sent to vision models. The helper scales while capturing |

Measured choices:

- **StepFun `step-gui`** (default): 0–2 pt error on Calculator's buttons.
- **Qwen `qwen3-vl-plus`** through aihubmix: 0.4–0.5 pt error, about 3.3 s per locate.
  In the same run, `step-gui` timed out once.

  ```sh
  export AXLINE_VISION_BASE_URL=https://aihubmix.com/v1
  export AXLINE_VISION_API_KEY=$AIHUBMIX_API_KEY
  export AXLINE_VISION_MODEL=qwen3-vl-plus
  export AXLINE_VISION_READ_MODEL=qwen3-vl-plus
  ```

`axline doctor` tries StepFun, aihubmix and DashScope (`DASHSCOPE_API_KEY`) with whichever
keys you have, and prints the exports for the first one that answers.

## Action cache

| Variable | Default | Meaning |
| --- | --- | --- |
| `AXLINE_CACHE` | on | `0` turns the [action cache](agent.md#action-cache) off. The benchmark turns it off unless this is `1` |
| `AXLINE_CACHE_FILE` | `~/.cache/axline/actions.json` | Where the cache is kept |

## Helper and MCP server

| Variable | Default | Meaning |
| --- | --- | --- |
| `AXLINE_OVERLAY` | on | `0` turns off the overlay: the moving cursor, click ripple and orange glow around the target |
| `AXLINE_MAC_BIN` | next to `axline`, else `mac/.build/release/axline-mac` | Path to the `axline-mac` helper |
| `AXLINE_CALL_TIMEOUT_MS` | `20000` | How long to wait for the helper to answer one request |
| `AXLINE_SHELL_ENV` | on | `0` stops the MCP server from borrowing keys from your login shell |

## Safety

Read by the helper when it starts, so restart the MCP host or the command after changing
them. See [refusals](concepts.md#refusals) for what axline refuses by itself.

| Variable | Default | Meaning |
| --- | --- | --- |
| `AXLINE_DENY_APPS` | – | Apps axline must never read or use, comma-separated: names as in the Dock or bundle ids, matched whole, ignoring case. For example `1Password,Keychain Access,com.apple.Passwords` |
| `AXLINE_ALLOW_SYSTEM_KEYS` | off | `1` lets `key` and `menu` send the shortcuts and menu items that lock the screen, log out, open Force Quit, empty the Trash, sleep, restart or shut down. Set it only for a task that needs exactly that |

## Install and debugging

| Variable | Default | Meaning |
| --- | --- | --- |
| `AXLINE_HOME` | `~/.local/share/axline` | Where `install.sh` puts the binaries |
| `AXLINE_SETTLE_LOG` | off | Any value prints, for every wait for the screen, how long it took and when the change first showed |
