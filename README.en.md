<p align="center">
  <img src="plugins/composer-glow/assets/glow.svg" width="72" height="72" alt="">
</p>

<h1 align="center">Composer Glow</h1>

<p align="center"><strong>Lightweight animations for Codex on macOS</strong><br>
See which panes have running tasks at a glance.</p>

<p align="center">
  <a href="#install">Install</a> ·
  <a href="#lightweight-design">Performance</a> ·
  <a href="#startup-animation">Startup</a> ·
  <a href="#send-effects">Send</a> ·
  <a href="#thread-loading">Loading</a> ·
  <a href="#customization">Style</a> ·
  <a href="README.md" lang="zh-CN">中文</a>
</p>

Two lights travel around **the composer in each busy pane**. The **window border** pulses as long as any pane has a running task. Both borders settle into a still gradient when the last task finishes or stops.

## Lightweight design

**Composer Glow renders animations outside the Codex main process.** A [dedicated worker](使用说明.md#查看发送动效的绘制模式) draws startup and send particles when available. Otherwise, the UI thread handles the drawing.

Messages go out without waiting for animations. The send worker stops drawing when idle and is released when you hide the window. If macOS reports a memory pressure warning while effects are running, Composer Glow checks again after half a second. A persistent warning or critical pressure pauses all effects and skips the minimum loading time. Your settings take effect again once memory pressure returns to normal and stays there.

## Startup animation

Six streams of light trace the icon together as Codex loads. When the window is ready, the icon scatters into sparks that light up the edges. Click, press a key, or scroll to skip the intro.

[![Six strokes trace the startup icon together before sparks reach the window edges](docs/media/startup.webp)](docs/media/startup.webp?raw=true)

## Send effects

Sparks gather at the send button as you type or paste and scatter as you delete. When you send, the light travels to the new message bubble or queue entry. The clip shows **Energy Burst** (the default), **Classic Beam**, and **Star Jump** at half speed.

[![An energy burst, a beam, and a trail of stars through two portals travel from the send button to the message bubble](docs/media/send.webp)](docs/media/send.webp?raw=true)

## Thread loading

By default, the animation appears after 150 ms. Set **对话加载 → 最短显示** to keep it on screen for at least **0.5–3 seconds**. If loading takes longer, the animation continues until the thread is ready. You can keep typing while you wait.

Composer Glow skips the animation and minimum wait when you return to a running task or when Codex opens a thread directly from cache.

The clip shows **Stardust**, **Message Shimmer**, **Aurora Orbit** (the default), and **Code Rain**, in that order.

[![A loading animation plays above the composer while the thread opens](docs/media/loading.webp)](docs/media/loading.webp?raw=true)

## Customization

All effects and borders share a two-color palette. Choose one of six presets or save your own. Adjust each border’s thickness separately and set the direction and speed curve of the lights around the composer.

[![The preview on the left responds as the settings panel on the right switches colors, changes border widths and speed, and saves a custom palette](docs/media/customize.webp)](docs/media/customize.webp?raw=true)

<p align="center"><sub>The first three clips come from the plugin’s preview pages. The fourth shows the actual settings panel in an isolated demo.</sub></p>

<details>
<summary>Try the first three demos in your browser before installing</summary>

[Download the repository ZIP](https://github.com/ZhuoRuiBang/codex-plugins/archive/refs/heads/main.zip) and extract it with its folder structure intact. Open any of these files under `plugins/composer-glow/资源/` in a browser.

- [Startup](plugins/composer-glow/资源/启动预览.html) — Select **A 六笔齐绘** and drag the timeline to see the six strokes and final burst.
- [Send](plugins/composer-glow/资源/发送预览.html) — Select **星空跃** (Star Jump), type a message, and press Return.
- [Loading](plugins/composer-glow/资源/对话加载预览.html) — Switch effects, colors, or themes. Adjust **最短显示** and click **快速切换** to see when the messages appear.

</details>

## Install

You’ll need **Codex for macOS** with support for Git plugin marketplaces. First use installs a [local helper and a macOS login item](#privacy-and-local-helper).

Start a new Codex thread and paste this request.

```text
Use Codex plugin commands to install
and enable composer-glow@glow-local
from the main branch of GitHub repo
ZhuoRuiBang/codex-plugins without
quitting Codex or changing my settings
(ask first if the source differs).
```

Look for **Composer Glow · Codex 流光** or its earlier name **输入框流光**. Both use the same ID, `composer-glow@glow-local`. Already installed? [Update in place](#updates).

<details>
<summary>Install from the marketplace or terminal</summary>

In **Plugins → Add → Add marketplace**, enter `https://github.com/ZhuoRuiBang/codex-plugins.git` as the source. Set the Git ref to `main` and leave sparse paths blank. Under **Personal → 本机流光**, search for `Composer Glow` or `输入框流光`. Check that the source is `glow-local` and install the plugin.

For a terminal install, run the commands below. If you already have this marketplace, verify its source and run only the second line.

```sh
codex plugin marketplace add https://github.com/ZhuoRuiBang/codex-plugins.git --ref main
codex plugin add composer-glow@glow-local
```

</details>

## First launch

1. Type `@` in a new thread, select the plugin, and ask **“Check my glow status.”**
2. Once automatic loading is enabled, save your work, quit Codex with **⌘Q**, and reopen it from the official app icon in the Dock. The window may reopen once during setup.
3. Open a thread and click the cyan and purple ring in the upper right. Send a message to see the borders in motion.

If the ring is missing, select the plugin in a new thread and ask **“Reload Composer Glow.”** If you still don’t see it, ask for the plugin status and follow the recovery instructions.

## Settings guide

The settings panel uses Chinese labels. You can also select the plugin with `@` and ask in English.

> Use the Sea Salt palette, set the speed to 210 pixels per second, and switch the send effect to Star Jump (星空跃).

| Control | What it changes |
| --- | --- |
| 流光<br>静态<br>隐藏 | Animate the borders, keep them still, or hide them. macOS Reduce Motion also turns off animation. |
| 发射效果<br>对话加载 | Choose how messages travel and how threads load. |
| 最短显示 | Choose **自动** (Auto) or a minimum of 0.5 to 3 seconds in half-second steps. Longer loads keep playing until the thread is ready. |
| 自定义 → 新增 | Save your own color pair alongside the six presets. |
| 输入框粗细 | Adjust the composer border. Speed and direction affect only this border. |
| 外圈粗细 | Adjust the thickness of the window border. |

## Compatibility

- Keep Codex in `/Applications` and use the default `~/.codex` configuration directory. You’ll need Git, `/usr/bin/jq`, and Node.js 20 or later. The plugin tries the app’s bundled Node.js first.
- Tested on an Intel Mac running macOS 15.4.1. Apple silicon hasn’t been verified yet. Windows, Linux, web, and mobile clients are unsupported.
- This is an independent plugin. Codex updates may affect the styling or the position of the ring.

## Privacy and local helper

- **Local helper.** The first time Codex loads the plugin tools, the plugin installs a helper and adds a macOS login item. The helper watches for Codex launches and applies styles over a local anonymous debugging pipe. It leaves the app bundle intact and opens no network debugging port.
- **Text and settings.** The typing effect counts changes in text length in the current page. It doesn’t save or upload what you type. Appearance settings stay in `~/Library/Application Support/ComposerGlowCSS/`. When you follow `main`, the plugin may contact GitHub for updates at startup and on normal quit.
- **Pause or uninstall.** Choose **隐藏** to hide the borders immediately. Ask the plugin to **“Pause automatic loading”** to disable it from the next launch and keep your settings. Uninstalling from Plugins removes the helper, login item, and saved settings. The marketplace stays available.

## Updates

Open the ring menu and click **检查版本** (Check version), then **立即更新** (Update now). Compatible visual changes can load without a restart. If you see **收起后更新**, close the panel and reopen it to check the version. For **下次启动生效**, save your work, quit with **⌘Q**, and reopen Codex. **Uninstalling erases your settings.**

<details>
<summary>Automatic updates and older versions</summary>

- When you follow `main`, quitting Codex normally triggers a background check and download. The next launch picks up downloaded updates. Closing a window or force-quitting skips the exit check. Pinned versions, local sources, and paused installations skip automatic checks.
- Version 1.4.7 and later support **立即更新**. You can update from 1.5.9 to 1.5.10 while Codex is open. If you’re upgrading from 1.5.8 or earlier and see **下次启动生效**, quit and reopen Codex once.
- On 1.4.6 or earlier, ask Codex to verify that `glow-local` follows this repository’s `main` branch, refresh the marketplace, and update `composer-glow@glow-local` in place.

</details>

## Changelog

| Version | Highlights |
| --- | --- |
| [v1.5.10](https://github.com/ZhuoRuiBang/codex-plugins/tree/v1.5.10) | Fixed missing launch and border animations for queued messages. All three effects move more smoothly as you scroll, the composer shrinks, or the app briefly stalls. On large bubbles, the two lights travel faster around the edges and meet at the top center. |
| [v1.5.9](https://github.com/ZhuoRuiBang/codex-plugins/tree/v1.5.9) | Send effects aim at the visible part of a message bubble. The classic beam follows the bubble as you scroll or the composer shrinks, reducing interruptions during brief stalls. Composer Glow rechecks memory pressure warnings after half a second. |
| [v1.5.8](https://github.com/ZhuoRuiBang/codex-plugins/tree/v1.5.8) | Send effects can travel down toward new messages below the viewport. Running tasks skip the loading animation and minimum display time. Effects pause under memory pressure and resume automatically. Improved recovery from failed saves and interrupted updates. |
| [v1.5.7](https://github.com/ZhuoRuiBang/codex-plugins/tree/v1.5.7) | All four thread-loading animations now support a minimum display time of 0.5 to 3 seconds. Auto keeps the default Codex timing. |
| [v1.5.6](https://github.com/ZhuoRuiBang/codex-plugins/tree/v1.5.6) | Version checks now work after updates to the README or demo images. The panel gives separate messages for timeouts, connection problems, and release mismatches. |
| [v1.5.5](https://github.com/ZhuoRuiBang/codex-plugins/tree/v1.5.5) | Renamed 输入框流光 to Composer Glow · Codex 流光 and kept existing settings. Both READMEs now include separate demos for startup, sending, thread loading, and customization. |
| [v1.5.4](https://github.com/ZhuoRuiBang/codex-plugins/tree/v1.5.4) | Balanced the spacing around Check version and removed an extra gap in narrow windows. |
| [v1.5.3](https://github.com/ZhuoRuiBang/codex-plugins/tree/v1.5.3) | Fixed skipped startup and exit animations. All six strokes now start together once the window appears. |
| [v1.5.2](https://github.com/ZhuoRuiBang/codex-plugins/tree/v1.5.2) | Added Star Jump, four thread-loading effects, and automatic recovery on slow launches. |

More documentation in Chinese · [User guide](使用说明.md) · [Developer guide](开发说明.md) · [Release process](RELEASE.md)
