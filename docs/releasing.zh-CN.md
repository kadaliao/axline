# 发布流程

[English](releasing.md) · **简体中文**

给维护者看的。一次发布 = 一个 git tag + 一个 GitHub Release，Release 里放两个单文件可执行的压缩包：Apple 芯片用的（`macos-arm64`）和 Intel 用的（`macos-x86_64`），外加它们的 `checksums.txt`。推送 tag 会构建它们并建一个草稿 Release，由你来发布。版本号遵循[语义化版本](https://semver.org/lang/zh-CN/)；1.0 之前，次版本号可能改动屏幕格式或工具行为，改了什么写在 CHANGELOG 里。

## 检查清单

1. **测量。** 跑覆盖这次改动的基准测试，并在同一台机器、同一天跑一遍上一个版本做对比（见[基准测试](benchmarks.zh-CN.md)）。数字有变化就替换 `docs/benchmarks.md` 和 `docs/benchmarks.zh-CN.md` 里的旧数字，这两页只保留最新一次测量。做了新的对比还要重画那张图（`bun docs/assets/vs-chart.ts`）。
2. **改版本号**，只改 `core/package.json`（`"version"`）这一处：`axline --version`、`axline doctor` 和 MCP 服务都从这里读，发布工作流和 `release.sh` 也会拒绝不等于 `v` 加这个版本号的 tag。
3. **更新 CHANGELOG。** 在 `CHANGELOG.md` 和 `CHANGELOG.zh-CN.md` 里，把 *Unreleased* / *未发布* 改成新版本号和日期，再加一个空的 *Unreleased* / *未发布*，并在文末补上对比链接。
4. **检查。**

   ```sh
   (cd core && bun test && bun run typecheck)
   bun scripts/check-docs.ts
   ```

5. **提交并打 tag。**

   ```sh
   git commit -am "release: v0.9.0"
   git tag v0.9.0
   git push origin master v0.9.0
   ```

6. **等草稿出来。** 推送 tag 会启动发布工作流（`.github/workflows/release.yml`）：

   ```sh
   gh run watch "$(gh run list --workflow release.yml --limit 1 --json databaseId --jq '.[0].databaseId')"
   ```

   它先在 Linux 上核对 tag 和 `core/package.json`，tag 不对几秒钟就会失败。然后在一台托管的 Apple 芯片 Mac 上跑 CI 的检查和 `scripts/release.sh`：构建两个压缩包，检查每个可执行文件的架构、签名和最低 macOS 版本，运行 `axline --version` 并做一次 MCP 握手（x86_64 的在 Rosetta 下运行，前提是 runner 装了 Rosetta），再写出 `checksums.txt`。这些输出在任务摘要里能看到。最后它建一个**草稿** Release，带上压缩包、校验和，说明里先填好 CHANGELOG 里这个版本的那一节。什么都不会发布出去，Homebrew tap 也只跟已发布的 Release。等不到 macOS runner 的话，见[下文](#等不到-macos-runner)。
7. **发布前先在干净路径里试装：**

   ```sh
   cd "$(mktemp -d)" && gh release download v0.9.0 -R kadaliao/axline
   shasum -a 256 -c checksums.txt
   tar xzf axline-v0.9.0-macos-arm64.tar.gz
   env -u AXLINE_HOME -u OCU_HOME HOME="$PWD" sh axline-v0.9.0-macos-arm64/install.sh
   "$PWD/.local/share/axline/axline" --version
   "$PWD/.local/share/axline/axline" doctor
   ```

   `HOME` 指向这个临时文件夹，安装脚本建的链接（`~/.local/bin/axline`，以及给旧的 ocu 安装建的那些）都留在里面，不会动到你自己的安装。想试从 ocu 升级的情况，先在 `$PWD/.local/share/ocu` 里放一份旧安装。装了 Rosetta 的话，x86_64 的压缩包也能这样试，用 `arch -x86_64` 运行，第一次启动要等 20 秒左右。说明里写清楚有没有在 Intel Mac 上试过。
8. **发布。** 在 Release 页面上改好草稿的说明，然后在页面上发布，或者运行 `gh release edit v0.9.0 --draft=false`。

   Release 说明（英文）包括：一两句话说明这个版本主要做了什么；如果是提速版本，附上实测数字；最近一次和 agent-desktop 的对比（合计数字，加上[基准测试](benchmarks.zh-CN.md#和-agent-desktop-对比)的链接）；用户能感知的改动；对 MCP 调用方的行为变化；已知限制；以及安装命令（工作流已经加上了）。
9. **更新 Homebrew。** `gh workflow run bump.yml -R kadaliao/homebrew-tap` 让 `axline` 的 formula 马上跟到新版本（不跑也会每 6 小时自动更新一次）。第一个带 x86_64 压缩包的版本还要把 formula 改成两种芯片都支持，步骤见[计划 08](plans/08-distribution.md#switching-the-formula)。

## 等不到 macOS runner

GitHub 托管的 macOS runner 有时不够用：这个仓库的第一次 CI 等了 15 分钟，被取消了。这时 `build` 任务显示 *Waiting for a runner to pick up this job*，草稿也不会出来。它的 30 分钟超时从 runner 接手才开始算；在队列里等满 24 小时，GitHub 会把任务丢掉。可以：

- 等着：runner 空出来会自己开始，草稿晚一点出来没有坏处；
- 取消（`gh run cancel <run id>`），过一会儿重跑（`gh run rerun <run id>`）。重跑会更新它之前建的草稿，已经发布的 Release 它不会碰；
- 改在自己的 Mac 上构建（见下一节）。

不打 tag 也能试这个工作流：运行 `gh workflow run release.yml`，它会跑检查和两个构建，把压缩包作为这次运行的产物保留 3 天，不建 Release。

## 在本机构建

工作流跑的就是 `scripts/release.sh`，它在任何装了 Xcode 命令行工具和 Bun、能联网的 Mac 上都能跑（它从 npm 下载每种芯片的 Bun 运行时，所以压缩包不受你自己的 `bun` 是怎么编译的影响）：

```sh
./scripts/release.sh v0.9.0
# -> dist/axline-v0.9.0-macos-arm64.tar.gz、dist/axline-v0.9.0-macos-x86_64.tar.gz、
#    dist/checksums.txt
```

每个压缩包里有 `axline`（用 Bun 编译的 core，运行时不需要装 Bun）、`axline-mac`、`install.sh`、中英文 README 和许可证。tag 和 `core/package.json` 对不上的话，脚本在构建之前就会停下；某个可执行文件架构不对、签名校验不过，或者要求的 macOS 比 helper 的（`mac/Package.swift`）新，脚本也会停下。你的 Mac 能跑的架构它都会运行一遍，跑不了的会说出来。然后自己建草稿，再从第 7 步接着做：

```sh
gh release create v0.9.0 dist/*.tar.gz dist/checksums.txt \
  --draft --verify-tag --title v0.9.0 --notes-file notes.md
```
