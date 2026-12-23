#!/bin/zsh -f
set -eu
cd -- "${0:A:h}"
fail() { print -u2 -r -- "$1"; exit 1; }
[[ $EUID == $UID && $UID != 0 ]] || fail '请使用当前 Mac 的登录用户运行。'
mode=${1:-}
target=${2:-}
case "$mode" in
  --once) (( $# == 1 )) || fail '启动参数不正确。' ;;
  --prepare|--takeover|--reopen|--ready)
    [[ $# == 2 && ( "$target" == ChatGPT || "$target" == Codex ) ]] || fail '客户端名称不正确。'
    ;;
  *) fail '启动参数不正确。' ;;
esac
# 只在普通启动的交接过程中恢复应用。附带参数让监听器跳过这次启动，
# 避免安装忙时把刚恢复的窗口再次关掉。交接给会话后不再自动重试。
restore_client() {
  trap - EXIT
  /usr/bin/open -a "/Applications/$target.app" --args --composer-glow-recovery
  exit "${1:-0}"
}
if [[ "$mode" == --ready ]]; then
  [[ ./.owner -ef /dev/fd/9 ]] || fail '安装已变更，请重新打开 Codex。'
  trap 'restore_client' EXIT
  # 安装在写入界面就绪标记之前中断时，不加载混合版本。
  if [[ -e ./.plugin-owner ]]; then
    [[ -f ./.ui-ready && ! -L ./.ui-ready && ! -L ./.plugin-owner &&
       "$(<./.plugin-owner)" == "composer-glow@glow-local $(<./.ui-ready)" ]] ||
      fail '本机流光尚未完成同步。'
  fi
fi
scripts=(./startup.cjs ./glow.cjs ./appearance.js ./controls.cjs ./preferences.cjs ./release.cjs ./effects.cjs ./intro.js ./flow.js ./loading.js ./charge.js ./beam.js ./trails.js ./hybrid.js ./flight.js ./send.js ./toolbar.js ./panel.js ./palettes.js ./curve.js)
for file in "${scripts[@]}" ./resident.zsh ./composer-glow.css ./flow.css ./loading.css ./charge.css ./toolbar.css ./palettes.css ./curve.css; do
  [[ -f "$file" && -O "$file" && -r "$file" && -s "$file" && ! -L "$file" ]] ||
    fail "流光文件不可用，请保留完整目录。$file"
done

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
                 /usr/local/bin/node /opt/homebrew/bin/node \
                 "$HOME/.local/share/mise/shims/node" "$HOME/.volta/bin/node"; do
  if [[ -x "$candidate" ]] && "$candidate" -e 'process.exit(Number(process.versions.node.split(".")[0]) >= 20 ? 0 : 1)'; then
    runtime="$candidate"
    break
  fi
done
[[ -n "$runtime" ]] || fail '需要 Node.js 20 或更高版本。'

# 只有监听器确认原客户端正常退出后才会进入。安装可能替换本脚本和监听器，
# 由这个独立进程负责重开，重新读磁盘上的启动脚本后再锁定最终的 glow.cjs。
if [[ "$mode" == --reopen && "$PWD" == "$HOME/Library/Application Support/ComposerGlowCSS" ]]; then
  process_running "${clients[@]}" && fail '已有客户端运行，取消重复打开。'
  watcher=$PPID
  update_code=0
  "$runtime" ./startup.cjs "$target" >/dev/null 2>&1 || update_code=$?
  # 接管前已核对一次。若交接期间明确停用或移除，按普通方式恢复原客户端。
  if (( update_code == 77 )); then
    process_running "${clients[@]}" || restore_client 77
    exit 77
  fi
  if [[ ! -f ./.owner || -L ./.owner || ! -O ./.owner ]] ||
     ! { exec 9<./.owner && /usr/bin/lockf -s -t 2 9; } ||
     [[ ! ./.owner -ef /dev/fd/9 || -e ./.plugin-paused || ! -x ./launch.zsh || -L ./launch.zsh || ! -O ./launch.zsh ]]; then
    # 交接期间暂停、移除或安装尚未结束时，仍把原来的客户端交还给用户。
    process_running "${clients[@]}" || restore_client
    exit 0
  fi
  # 旧监听器退出时它的结果管道也随之关闭。
  if [[ ! -f ./ready.pid || "$(<./ready.pid)" != "$watcher" ]]; then
    exec >/dev/null 2>&1
  fi
  (( update_code == 0 )) || print -r -- '未完成启动更新检查，沿用本机版本。'
  exec /bin/zsh -f ./launch.zsh --ready "$target"
fi

# 等待期间和整个流光会话共用一把文件锁。进程结束后系统自动释放。
exec 8<./glow.cjs
if /usr/bin/lockf -s -t 0 8; then
  :
elif (( $? == 75 )); then
  trap - EXIT
  [[ "$mode" != --once ]] || fail '已有流光启动器在等待或运行，未重复启动。'
  exit 75
else
  fail '无法取得会话锁，请检查当前系统是否支持 lockf。'
fi

if [[ "$mode" == (--prepare|--takeover) ]]; then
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
  if [[ "$mode" == --takeover ]]; then
    # 限时只读，不连接远端。只有明确启用时，监听器才可请求原客户端退出。
    if "$runtime" ./startup.cjs "$target" --check-enabled; then
      exit 0
    elif (( $? == 77 )); then
      exit 77
    else
      exit 78
    fi
  fi
  exit 0
fi
if process_running "${clients[@]}"; then
  trap - EXIT
  [[ "$mode" != --once ]] || fail '请先按 ⌘Q 完全退出 Codex，再重试单次启动。'
  fail '已有客户端运行，取消重复打开。'
fi
if [[ "$mode" == --ready ]]; then
  trap - EXIT
  exec "$runtime" ./glow.cjs "$target" --locked
fi
exec "$runtime" ./glow.cjs "$target"
