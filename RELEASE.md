# 发布输入框流光

每个版本保留一个 `vX.Y.Z` 分支，`main` 始终指向最新稳定版。用户添加市场时，Git 引用留空或填写 `main` 就能跟随稳定版。填写 `v1.3.0` 则跟随该版本分支，后续发布不会移动它。

## 发布新版本

以 `1.3.1` 为例，在仓库根目录从最新的稳定版开始。

```sh
git fetch origin main
git switch --no-track -c v1.3.1 origin/main
```

1. 完成功能修改，把 `plugins/composer-glow/plugin.json` 和 `plugins/composer-glow/.codex-plugin/plugin.json` 中的 `version` 都改为 `1.3.1`。
2. 复查并提交改动，保持工作区干净。发布前让版本分支只存在于本地。
3. 执行 `./scripts/publish.zsh`。脚本校验插件名、版本号和分支，随后一次性创建远端版本分支，并将 `main` 快进至同一提交。任一分支被拒绝时，两者都不会更新。

脚本会拒绝已存在的版本分支、低于或等于稳定版的版本号，以及未包含远端 `main` 最新提交的分支。已发布版本需要修复时，请递增版本号并创建新分支。要恢复旧功能，也应基于最新 `main` 提交修复，再发布更高版本。
