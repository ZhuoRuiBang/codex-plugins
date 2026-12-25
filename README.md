<p align="center">
  <img src="plugins/composer-glow/assets/glow.svg" width="72" height="72" alt="">
</p>

<h1 align="center">Composer Glow · Codex&nbsp;流光</h1>

<p align="center"><strong>为 macOS 版 Codex 设计的轻量流光插件</strong><br>
一眼看出哪个分栏还在忙。</p>

<p align="center">
  <a href="#安装">安装</a> ·
  <a href="#轻量化设计">轻量化</a> ·
  <a href="#启动动画">启动</a> ·
  <a href="#发射效果">发射</a> ·
  <a href="#对话加载">加载</a> ·
  <a href="#客制化">客制化</a> ·
  <a href="README.en.md" lang="en">English</a>
</p>

每个正在执行任务的分栏，**输入框**边缘都会有两束光游走。只要还有一个分栏在忙，**窗口外圈**就持续呼吸。最后一个任务完成或停止后，两圈光都静下来。

## 轻量化设计

**Codex 主进程无需逐帧绘制动画。** 启动和发送时，插件优先用[独立线程绘制粒子](使用说明.md#查看发送动效的绘制模式)，不可用时由页面主线程接手。

消息发送无需等待动画。发送动效的绘制线程在空闲时停止绘制，窗口隐藏时释放。运行中收到 macOS 内存压力警告时，流光会在半秒后复查。警告持续或压力严重时，流光会暂停所有特效并取消加载等待。内存压力稳定恢复后，原有设置自动生效。

## 启动动画

Codex 加载时，六束粒子同时描出图标。主界面就绪后，图标化成碎光散向窗口四边。点击、按键或滚动都能跳过开场。

[![启动预览中，六笔同时描绘图标，碎光触边后窗口外圈亮起](docs/media/startup.webp)](docs/media/startup.webp?raw=true)

## 发射效果

输入或粘贴时，光点汇入发送按钮，删除时散开。发送时，流光从按钮飞向新消息气泡或排队项。下图半速展示 **能量弹**（默认）、**经典光束** 和 **星空跃**。

[![能量弹、经典光束和星空跃依次从发送按钮飞向新消息气泡](docs/media/send.webp)](docs/media/send.webp?raw=true)

## 对话加载

默认等待超过 150 毫秒才显示动画。想让动画多停留一会儿，可以在「对话加载」下把「最短显示」设为 **0.5～3 秒**。加载更久时，动画会持续到对话就绪。等待期间仍可输入。

切回运行中的任务，或 Codex 直接打开缓存对话时，插件会跳过加载动画和最短等待。

下图依次展示 **星尘聚合**、**消息显影**、**极光星轨**（默认）和 **代码雨**。

[![对话加载预览中，动效出现在消息区，输入框保持可用](docs/media/loading.webp)](docs/media/loading.webp?raw=true)

## 客制化

所有动效和边框共用两种颜色。可选六组预设，也可保存自己的配色。输入框和窗口外圈能分别调节粗细，输入框流光还可调整方向和速度曲线。

[![右侧面板切换日落和海盐配色、调节边框和速度曲线并保存自定义配色，左侧同步显示效果](docs/media/customize.webp)](docs/media/customize.webp?raw=true)

<p align="center"><sub>前三段录自插件预览页。第四段在独立演示环境中录制，使用插件的实际设置面板。</sub></p>

<details>
<summary>在浏览器里试试启动、发射和加载动效</summary>

[下载仓库 ZIP](https://github.com/ZhuoRuiBang/codex-plugins/archive/refs/heads/main.zip) 并解压，保留目录结构。用浏览器打开 `plugins/composer-glow/资源/` 里的任一页面，无需安装插件。

- [启动预览.html](plugins/composer-glow/资源/启动预览.html)　选择「A 六笔齐绘」，拖动时间轴查看进场和退场。
- [发送预览.html](plugins/composer-glow/资源/发送预览.html)　选「星空跃」，输入一句话，按回车试发。
- [对话加载预览.html](plugins/composer-glow/资源/对话加载预览.html)　切换四种效果、配色和明暗主题。拖动「最短显示」后点「快速切换」，查看正文何时出现。

</details>

## 安装

适用于支持 Git 插件市场的 **macOS 版 Codex**。首次启用会添加本机辅助程序和登录项，详见[本机行为与隐私](#本机行为与隐私)。

在 Codex 新建对话，复制这句话发送即可。

```text
请用 Codex 插件命令从 GitHub 仓库
ZhuoRuiBang/codex-plugins 的 main 分支
安装并启用 composer-glow@glow-local，
保留设置，不退出 Codex，
若同名市场指向其他来源，请先问我。
```

插件原名「输入框流光」。如果市场仍显示旧名，认准 `composer-glow@glow-local` 即可。已安装的用户可以[直接更新](#更新)，无需重新安装。

<details>
<summary>手动安装 · 插件市场或终端</summary>

在 **插件 → 添加 → 添加市场** 填入 `https://github.com/ZhuoRuiBang/codex-plugins.git`，Git 引用填 `main`，稀疏路径留空。在「个人 → 本机流光」里搜索 `Composer Glow` 或「输入框流光」，确认来源为 `glow-local` 后安装。

也可以在终端运行以下命令。已添加该市场时，先核对来源，再执行第二行。

```sh
codex plugin marketplace add https://github.com/ZhuoRuiBang/codex-plugins.git --ref main
codex plugin add composer-glow@glow-local
```

</details>

## 首次启用

1. 在新对话里输入 `@` 选择插件，发送「查看流光状态」。
2. 确认自动加载已开启后，保存工作，按 **⌘Q** 完全退出 Codex，再点 Dock 中的官方图标。窗口可能自动重开一次。
3. 进入对话，点右上角的青紫圆环。试着发送一条消息，观察输入框和外圈。[找不到圆环？](使用说明.md#找不到圆环时)

## 调整外观

点右上角圆环可在「流光」「静态」「隐藏」之间切换，改动自动保存在本机。开启系统「减少动态效果」后，流光会保持静止。

也可以用 `@` 选中插件，试试下面这句话。

> 换成海盐色，速度调到每秒 210 像素，发送效果用星空跃。

[自定义配色](使用说明.md#保存自己的配色) · [调整速度曲线](使用说明.md#调整速度曲线) · [查看所有设置](使用说明.md#调整外观)

## 兼容性

- 将 Codex 放在「应用程序」中，使用默认配置目录 `~/.codex`。需要 Git、`/usr/bin/jq` 和 Node.js 20 或更高版本。插件优先使用客户端内置的 Node.js。
- 已在 Intel Mac 的 macOS 15.4.1 上实测。Apple 芯片机型尚未实测。暂不支持 Windows、Linux、网页和移动端。
- 这是独立开发的插件。Codex 更新可能影响样式或圆环位置。

## 本机行为与隐私

- **辅助程序**　首次加载插件工具时，插件会安装辅助程序并添加 macOS 登录项。它负责监听 Codex 启动，通过本机匿名调试管道加载样式，不改写应用包，也不开放网络调试端口。
- **输入与设置**　输入动效在当前页面临时统计字数变化，不保存或上传输入文字。配色等设置保存在本机。跟随 `main` 时，启动和正常退出时可能联网检查更新。[查看本机文件](使用说明.md#本机文件)
- **暂停与卸载**　选「隐藏」可立即隐藏边框。向插件发送「暂停自动加载」可从下次启动起停用并保留设置。在插件中心卸载会清除辅助程序、登录项和设置，保留市场来源。[卸载详情](使用说明.md#暂停与卸载)

## 更新

在圆环设置中点「检查版本」→「立即更新」。兼容的动效和样式可热更新。若提示「收起后更新」，收起设置再打开核对版本。若提示「下次启动生效」，保存工作后按 **⌘Q** 退出并从官方图标重开。**请勿卸载后再更新，卸载会清除设置。**

<details>
<summary>自动更新与旧版升级</summary>

- 跟随 `main` 时，正常退出 Codex 会触发后台检查和预下载，下次启动优先加载。只关闭窗口或强制退出不会触发退出检查。固定版本、本地目录和暂停自动加载时跳过自动检查。
- v1.4.7 及以上支持「立即更新」。从 v1.5.9 升级到 v1.5.10 支持热更新。从 v1.5.8 或更早版本升级时，若提示「下次启动生效」，请完全退出并重开一次 Codex。
- v1.4.6 及更早版本可[手动检查更新](使用说明.md#手动检查更新)。若窗口版本未变，请[核对同步状态](使用说明.md#确认更新是否生效)。

</details>

## 更新日志

| 版本 | 主要变化 |
| --- | --- |
| [v1.5.10](https://github.com/ZhuoRuiBang/codex-plugins/tree/v1.5.10) | 修复排队消息有时缺少发射和绕边流光的问题。三种发射效果在滚动、输入框收起或短暂卡顿时更连贯。大气泡的两束流光加快绕行，在顶部中央汇合。 |
| [v1.5.9](https://github.com/ZhuoRuiBang/codex-plugins/tree/v1.5.9) | 修正气泡部分可见时的发射方向。经典光束在滚动和输入框收起时跟随气泡，减少短暂卡顿导致的中断。运行中收到内存压力警告后，半秒内恢复正常即可继续播放。 |
| [v1.5.8](https://github.com/ZhuoRuiBang/codex-plugins/tree/v1.5.8) | 翻看历史消息时，光迹可向下飞向新气泡。运行中的任务跳过加载动画和最短等待。内存紧张时自动暂停特效，压力缓解后恢复。修复设置保存失败和更新中断后的恢复问题。 |
| [v1.5.7](https://github.com/ZhuoRuiBang/codex-plugins/tree/v1.5.7) | 四种对话加载动画都可设置最短显示时间，每档 0.5 秒，最长可设 3 秒。默认跟随 Codex，加载更久时等到正文就绪。 |
| [v1.5.6](https://github.com/ZhuoRuiBang/codex-plugins/tree/v1.5.6) | 单独更新 README 或演示图后，仍能正确识别稳定版。检查超时、连接失败和版本不一致时分别提示原因。 |
| [v1.5.5](https://github.com/ZhuoRuiBang/codex-plugins/tree/v1.5.5) | 「输入框流光」更名为「Composer Glow · Codex 流光」，保留原有设置。中英文首页分别演示启动、发射、对话加载和客制化。 |
| [v1.5.4](https://github.com/ZhuoRuiBang/codex-plugins/tree/v1.5.4) | 「检查版本」上下各留 8 px，修复窄窗口下的额外留白。 |
| [v1.5.3](https://github.com/ZhuoRuiBang/codex-plugins/tree/v1.5.3) | 窗口显示后再开始六笔齐绘，修复进场或碎光退场被跳过的问题。 |
| [v1.5.2](https://github.com/ZhuoRuiBang/codex-plugins/tree/v1.5.2) | 新增星空跃和四种对话加载动效，改进慢启动时的自动恢复。 |

[使用说明](使用说明.md) · [开发说明](开发说明.md) · [发布流程](RELEASE.md)
