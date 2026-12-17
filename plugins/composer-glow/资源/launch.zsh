#!/bin/zsh -f
set -eu
cd -- "${0:A:h}"
fail() { print -u2 -r -- "$1"; exit 1; }
[[ $EUID == $UID && $UID != 0 ]] || fail '请使用当前 Mac 的登录用户运行。'
mode=${1:-}
target=${2:-}
case "$mode" in
  --once) (( $# == 1 )) || fail '启动参数不正确。' ;;
  --prepare|--reopen)
    [[ $# == 2 && ( "$target" == ChatGPT || "$target" == Codex ) ]] || fail '客户端名称不正确。'
    ;;
  *) fail '启动参数不正确。' ;;
esac
scripts=(./glow.cjs ./appearance.js ./controls.cjs ./preferences.cjs ./release.cjs ./effects.cjs ./flow.js ./charge.js ./flight.js ./send.js ./toolbar.js ./panel.js ./palettes.js ./curve.js)
for file in "${scripts[@]}" ./resident.zsh ./composer-glow.css ./flow.css ./charge.css ./toolbar.css ./palettes.css ./curve.css; do
  [[ -f "$file" && -O "$file" && -r "$file" && -s "$file" && ! -L "$file" ]] ||
    fail "流光文件不可用，请保留完整目录。$file"
done

# 等待期间和整个流光会话共用一把文件锁。进程结束后系统自动释放。
exec 8<./glow.cjs
if /usr/bin/lockf -s -t 0 8; then
  :
elif (( $? == 75 )); then
  [[ "$mode" != --once ]] || fail '已有流光启动器在等待或运行，未重复启动。'
  exit 75
else
  fail '无法取得会话锁，请检查当前系统是否支持 lockf。'
fi

clients=()
for name in ChatGPT Codex; do
  info="/Applications/$name.app/Contents/Info.plist"
  [[ -x "/Applications/$name.app/Contents/MacOS/$name" && -r "$info" ]] || continue
  [[ "$(/usr/bin/plutil -extract CFBundleIdentifier raw "$info")" == com.openai.codex ]] || continue
  [[ "$(/usr/bin/plutil -extract CFBundleExecutable raw "$info")" == "$name" ]] || continue
  clients+=("$name")
done
(( ${#clients} )) || fail '在「应用程序」中找不到兼容的 ChatGPT.app 或 Codex.app。'
if [[ -z "$target" ]]; then
  target="$clients[1]"
else
  (( ${clients[(Ie)$target]} )) || fail '指定的客户端不可用。'
fi

process_running() {
  local name executable processes
  # 从客户端内运行时，按名称查找可能漏掉上级进程。只比对本用户的程序路径。
  processes=$(/bin/ps -U "$UID" -ww -o comm=) || fail '无法确认本机运行状态，已取消启动。'
  [[ -n "$processes" ]] || fail '系统未返回进程列表，已取消启动。'
  for name in "$@"; do
    executable="/Applications/$name.app/Contents/MacOS/$name"
    [[ $'\n'"$processes"$'\n' == *$'\n'"$executable"$'\n'* ]] && return 0
  done
  return 1
}
unset NODE_OPTIONS NODE_PATH ELECTRON_RUN_AS_NODE
runtime=""
for candidate in /Applications/{ChatGPT,Codex}.app/Contents/Resources/node \
                 /usr/local/bin/node /opt/homebrew/bin/node "$HOME/.volta/bin/node"; do
  if [[ -x "$candidate" ]] && "$candidate" -e 'process.exit(Number(process.versions.node.split(".")[0]) >= 20 ? 0 : 1)'; then
    runtime="$candidate"
    break
  fi
done
[[ -n "$runtime" ]] || fail '需要 Node.js 20 或更高版本。'

if [[ "$mode" == --prepare ]]; then
  # 共享一次 Node 启动，逐个解析脚本并保留出错文件名，不执行脚本。
  "$runtime" -e '
    const { readFileSync } = require("node:fs");
    const { wrap } = require("node:module");
    const { Script } = require("node:vm");
    for (const filename of process.argv.slice(1)) {
      const source = readFileSync(filename, "utf8");
      new Script(wrap(source), { filename });
    }
  ' "${scripts[@]}"
  /bin/zsh -n ./resident.zsh
  exit 0
fi
if process_running "${clients[@]}"; then
  [[ "$mode" != --once ]] || fail '请先按 ⌘Q 完全退出 Codex，再从备用面板启动。'
  fail '已有客户端运行，取消重复打开。'
fi
exec "$runtime" ./glow.cjs "$target"
