#!/bin/zsh -f
set -eu
umask 077
fail() { print -ru2 -- "$1"; exit 1; }
[[ $EUID == $UID && $UID != 0 ]] || fail '请使用当前 Mac 的登录用户运行。'
[[ $# == 1 ]] || fail '请在 Codex 插件中心安装并启用「Composer Glow · Codex 流光」。'

cd -- "${0:A:h}"
[[ "$1" == mcp ]] || fail '请在 Codex 插件中心管理「Composer Glow · Codex 流光」。'
# Codex 通过标准输入输出与插件通信。保留 stdout 给 MCP 消息。
[[ ! -t 0 ]] || fail '请在 Codex 中选择「Composer Glow · Codex 流光」。'

unset NODE_OPTIONS NODE_PATH ELECTRON_RUN_AS_NODE
export PATH=/usr/bin:/bin:/usr/sbin:/sbin
for candidate in /Applications/{ChatGPT,Codex}.app/Contents/Resources/node \
                 /usr/local/bin/node /opt/homebrew/bin/node \
                 "$HOME/.local/share/mise/shims/node" "$HOME/.volta/bin/node"; do
  if [[ -x "$candidate" ]] && "$candidate" -e 'process.exit(parseInt(process.versions.node) >= 20 ? 0 : 1)'; then
    exec "$candidate" ./server.cjs
  fi
done
fail 'Composer Glow 需要 Node.js 20 或更高版本。'
