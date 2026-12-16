# 发布输入框流光

每个版本保留一个 `vX.Y.Z` 分支，`main` 始终指向最新稳定版。Git 引用留空或填写 `main` 即可跟随稳定版。已发布的版本分支保持不变。

## 发布新版本

在仓库根目录从最新稳定版创建分支。将 `X.Y.Z` 替换为新版本号。即使只修复动效也要递增版本号，因为插件与辅助程序版本相同时会跳过自动同步。

```sh
git fetch origin main
git switch --no-track -c vX.Y.Z origin/main
```

1. 完成功能修改，把 `plugins/composer-glow/plugin.json` 和 `plugins/composer-glow/.codex-plugin/plugin.json` 中的 `version` 都改为 `X.Y.Z`，同步更新 README 中的版本说明。
2. 复查并提交改动，保持工作区干净。发布前让版本分支只存在于本地。
3. 向仓库负责人展示版本号、改动摘要和待更新的分支。每次发布前都要获得本次明确确认。确认前只在本地预览，不申请写入密钥或推送分支。
4. 确认后按仓库的推送地址选择命令。脚本校验插件名、版本号和分支，随后一次性创建远端版本分支，并将 `main` 快进至同一提交。任一分支被拒绝时，两者都不会更新。

| 仓库配置 | 发布命令 |
| --- | --- |
| 使用本仓库专用的 SSH 推送地址 | `./scripts/publish.zsh git@ssh.github.com:ZhuoRuiBang/codex-plugins.git` |
| `origin` 的读写地址均为本仓库的 HTTPS 地址 | `./scripts/publish.zsh` |

脚本会拒绝已存在的版本分支、低于或等于稳定版的版本号，以及未包含远端 `main` 最新提交的分支。已发布版本需要修复时，请递增版本号并创建新分支。要恢复旧功能，也应基于最新 `main` 提交修复，再发布更高版本。
