#!/bin/zsh -f
set -eu
setopt pipefail
umask 077
export PATH=/usr/bin:/bin:/usr/sbin:/sbin
fail() { print -ru2 -- "$1"; exit 1; }
[[ $EUID == $UID && $UID != 0 ]] || fail '请使用当前 Mac 登录用户，无需 sudo。'
action=${1:-}
[[ $action == (plugin-enable|plugin-sync|plugin-pause|plugin-cleanup|disable|status|panel-status) ]] || fail '请在 Codex 插件中心管理「Composer Glow · Codex 流光」。'
# 首次加载新版工具时同步运行文件。只有用户主动恢复才撤销已有暂停。
sync_only=0
if [[ $action == plugin-sync ]]; then
  sync_only=1
  action=plugin-enable
fi
src=${0:A:h}
exec 9<"$0"
lockf -s -t 0 9 || fail '另一个常驻管理操作尚未结束，请稍后再试。'

label=local.codex.composer-glow-css
domain="gui/$UID"
job="$domain/$label"
agents="$HOME/Library/LaunchAgents"
support="$HOME/Library/Application Support"
base="$support/ComposerGlowCSS"
plugin_id='composer-glow@glow-local'
plugin_cache="$HOME/.codex/plugins/cache/glow-local/composer-glow"
binding="$base/.plugin-owner"
paused="$base/.plugin-paused"
plugin_version=''
plist="$agents/$label.plist"
runtime=(watch.js launch.zsh startup.cjs glow.cjs resident.zsh
         appearance.js preferences.cjs controls.cjs release.cjs
         effects.cjs intro.js composer-glow.css flow.css flow.js loading.css loading.js charge.css charge.js beam.js trails.js hybrid.js flight.js send.js
         toolbar.js toolbar.css panel.js palettes.js palettes.css curve.js curve.css)
legacy_files=(启动流光.command)
managed_files=("${legacy_files[@]}" ready.pid 状态.txt .glow-reload .glow-pressure 外观.json 外圈.json 发射.json 对话加载.json 加载时长.json 自定义配色.json .plugin-paused .plugin-owner .ui-ready "${runtime[@]}")
ready="$base/ready.pid"
stateFile="$base/状态.txt"
owned_file() { [[ -f "$1" && ! -L "$1" && -O "$1" ]]; }
owns_installation() {
  owned_file "$base/.owner" && [[ "$(<"$base/.owner")" == "$label" ]]
}
lock_installation() {
  # 插件和进程内浮层使用不同的脚本副本，第二把锁让两条管理路径互斥。
  exec 8<"$1"
  lockf -s -t 0 8 || fail '另一个流光管理操作尚未结束，请稍后再试。'
}
for dir in "$HOME/Library" "$support" "$agents" "$base"; do
  [[ ! -L "$dir" && ( ! -e "$dir" || ( -d "$dir" && -O "$dir" && ${dir:A} == "$dir" ) ) ]] ||
    fail "目录归属或路径异常，已停止。$dir"
done
installed=0
if [[ -d "$base" ]]; then
  existing=("$base"/*(DN))
  if [[ -e "$base/.owner" || -L "$base/.owner" ]]; then
    owns_installation || fail "安装标记异常，已保留原目录。$base"
    lock_installation "$base/.owner"
    owns_installation || fail '安装目录已变更，请重新打开流光管理。'
    installed=1
  elif [[ $action == plugin-enable && ${#existing} != 0 ]]; then
    fail "同名目录不属于此安装器，已保留。$base"
  fi
  for file in "${managed_files[@]}"; do
    [[ -e "$base/$file" || -L "$base/$file" ]] || continue
    (( installed )) && owned_file "$base/$file" || fail "文件归属异常，已停止。$base/$file"
  done
fi
bound=0
if owned_file "$binding"; then
  [[ "$(<"$binding")" == "$plugin_id "<->.<->.<-> ]] || fail '插件归属不明，已保留本机设置。'
  bound=1
fi
# 仅部分旧安装包含灵动磁。先核对旧版实际加载的资源，避免删除用户的同名文件。
if [[ $action == (plugin-enable|plugin-cleanup) ]] && (( installed && bound )) &&
   owned_file "$base/magnet.js" && owned_file "$base/effects.cjs" &&
   /usr/bin/grep -Fq "'magnet.js'" "$base/effects.cjs"; then
  legacy_files+=(magnet.js)
  managed_files+=(magnet.js)
fi
if owned_file "$paused"; then
  [[ "$(<"$paused")" == "$plugin_id" && $bound == 1 ]] || fail '暂停标记异常，已保留文件。'
fi

# 仅查询本机固定来源。读取错误、禁用或更新均不能被当成卸载。
plugin_state() {
  local name result
  for name in ChatGPT Codex; do
    cli="/Applications/$name.app/Contents/Resources/codex-cli/bin/codex"
    [[ -x "$cli" ]] && break
  done
  [[ -x "$cli" ]] || fail '无法核对 Codex 插件状态，已保留文件。'
  client=$name
  export CODEX_HOME="$HOME/.codex"
  result=$("$cli" plugin list --marketplace glow-local --json) || fail '插件列表暂时不可用。'
  plugin_info=$(print -r -- "$result" | /usr/bin/jq -er --arg id "$plugin_id" '
    if (.installed|type) != "array" then error("invalid plugin list") else
      [.installed[] | select(.pluginId==$id)] |
      if length==0 then "absent"
      elif length!=1 or .[0].installed!=true then error("ambiguous plugin")
      elif .[0].enabled==true then .[0].version else "disabled" end
    end') || fail '无法确认插件状态，已保留文件。'
}

if [[ $action == (plugin-enable|plugin-pause|disable) ]]; then
  [[ "$src" == "$plugin_cache"/<->.<->.<->/资源 && "$src" == "${src:A}" ]] ||
    fail '请从已安装的流光插件管理辅助程序。'
  plugin_version=${src:h:t}
  version_pattern='^(0|[1-9][0-9]{0,8})([.](0|[1-9][0-9]{0,8})){2}$'
  [[ "$plugin_version" =~ $version_pattern ]] || fail '插件版本号不正确，已取消操作。'
  plugin_state
  [[ "$plugin_info" == "$plugin_version" ]] || fail '插件已停用、移除或更新，已取消操作。'
fi
if [[ "$src" == "$base" ]]; then
  (( installed )) || fail '当前安装已移除，请在 Codex 插件中心检查「Composer Glow · Codex 流光」。'
  # 插件卸载清理时会移除辅助程序目录。
  cd -- "$HOME"
fi

validate_plist() {
  local file="$1" arg i=0
  owned_file "$file" && [[ "$(plutil -extract Label raw "$file")" == "$label" ]] || return 1
  for arg in /usr/bin/osascript -l JavaScript "$base/watch.js" "$base"; do
    [[ "$(plutil -extract "ProgramArguments.$i" raw "$file")" == "$arg" ]] || return 1
    (( ++i ))
  done
  ! plutil -extract ProgramArguments.5 raw "$file" &>/dev/null &&
    ! plutil -extract Program raw "$file" &>/dev/null
}
if [[ -e "$plist" || -L "$plist" ]]; then
  validate_plist "$plist" || fail '同名启动配置不匹配，已保留原文件。'
fi
loaded=0
same_job() {
  [[ -f "$plist" && "$1" == *"path = $plist"* && "$1" == *"program = /usr/bin/osascript"* &&
     "$1" == *"$base/watch.js"* ]]
}
if details=$(launchctl print "$job" 2>/dev/null); then
  same_job "$details" || fail '同名任务来源不明，已停止。'
  loaded=1
else
  launchctl print "$domain" &>/dev/null || fail '当前图形登录会话不可用。'
fi

watcher_pid() {
  launchctl print "$job" 2>/dev/null | awk '$1=="pid" && $2=="=" && $3~/^[0-9]+$/ {print $3}'
}
ready_pid() {
  local id
  owned_file "$ready" || return 1
  id=$(<"$ready")
  [[ $id == <-> && $id == "$(watcher_pid)" ]] || return 1
  print -r -- "$id"
}
if [[ $action == (status|panel-status) ]]; then
  pid=''
  if (( loaded )); then pid=$(ready_pid) || pid=''; fi
  if [[ $action == panel-status ]]; then
    has_install=false
    enabled=false
    running=false
    if (( installed )); then has_install=true; fi
    if (( loaded )) || [[ -f "$plist" ]]; then enabled=true; fi
    if [[ -n "$pid" ]]; then running=true; fi
    if [[ -f "$paused" ]]; then enabled=false; running=false; fi
    managed=false
    if (( bound )); then managed=true; fi
    printf '{"installed":%s,"enabled":%s,"running":%s,"managed":%s}\n' "$has_install" "$enabled" "$running" "$managed"
  fi
  if [[ -f "$paused" ]]; then
    print '已暂停自动加载流光，仅保留插件移除检查。'
  elif (( loaded )); then
    if [[ -n "$pid" ]]; then
      print "流光监听正在运行，PID $pid。"
      if owned_file "$stateFile"; then print '最近处理记录'; cat "$stateFile"; print; fi
    else
      pid=$(watcher_pid) || pid=''
      print "常驻已加载，监听尚未就绪。PID ${pid:-未知}"
    fi
  elif [[ -f "$plist" ]]; then
    print '启动配置已安装，监听进程未运行。'
  elif (( installed )); then
    print '流光已安装，常驻已关闭。'
  else
    print '未安装流光常驻。'
  fi
  if (( installed )) && owned_file "$base/watch.js"; then
    osascript -l JavaScript "$base/watch.js" --status || fail '无法查询当前客户端状态。'
  fi
  exit 0
fi

stop_watcher() {
  local i
  launchctl bootout "$job" || return 1
  for (( i = 0; i < 40; ++i )); do
    if ! launchctl print "$job" &>/dev/null; then
      launchctl print "$domain" &>/dev/null || return 1
      return 0
    fi
    sleep 0.1
  done
  return 1
}
if [[ $action == plugin-pause ]]; then
  (( installed && bound )) || fail '未找到由当前插件管理的流光，已取消暂停。'
  action=disable
fi
if [[ $action == disable && $bound == 1 ]]; then
  if [[ ! -f "$paused" ]]; then
    print -r -- "$plugin_id" > "$paused"
  fi
  print '下次启动起暂停自动加载流光，已保留原配色。'
  exit 0
elif [[ $action == plugin-cleanup ]]; then
  # 只有被本插件接管的辅助程序才可自动清理。持有安装锁，再核对一次。
  [[ "$src" == "$base" && $bound == 1 && $installed == 1 ]] || exit 1
  plugin_state
  [[ "$plugin_info" == absent ]] || exit 1
  [[ -f "$HOME/.codex/config.toml" && -r "$HOME/.codex/config.toml" ]] || exit 1
  # 忽略整行和行尾的 TOML 注释。引号内的井号属于字符串，不能用来截断插件引用。
  config_ref=$(/usr/bin/awk -v id="$plugin_id" '
    index($0, id) {
      quote = ""
      first = index($0, id)
      for (i = 1; i < first; i++) {
        c = substr($0, i, 1)
        if (quote == "" && c == "#") break
        if (quote == "\"" && c == "\\") i++
        else if (quote == c) quote = ""
        else if (quote == "" && (c == "\"" || c == "\047")) quote = c
      }
      if (i >= first) { print "present"; exit }
    }
  ' "$HOME/.codex/config.toml") || exit 1
  [[ -z "$config_ref" ]] || exit 1
  [[ ! -L "$plugin_cache" && ( ! -e "$plugin_cache" || ( -d "$plugin_cache" && -r "$plugin_cache" && -x "$plugin_cache" ) ) ]] || exit 1
  versions=("$plugin_cache"/*/plugin.json(N))
  (( ! ${#versions} )) || exit 1
fi
if [[ $action == (disable|plugin-cleanup) ]]; then
  if (( ! installed && ! loaded )) && [[ ! -f "$plist" ]]; then
    print '未安装流光常驻，无需清理。'
    exit 0
  fi
  if (( loaded )); then stop_watcher || fail '监听进程未能停止，已保留配置。'; fi
  if [[ -e "$plist" || -L "$plist" ]]; then
    validate_plist "$plist" || fail '登录项已变更，已停止清理。'
    unlink "$plist" || fail '无法移除登录项，已保留运行文件。'
  fi
  if [[ $action == disable ]]; then
    print '已关闭流光常驻。运行文件和外观设置已保留。'
  else
    if (( installed )); then
      # 只清理由安装器管理的文件。最后删除标记，便于中断后再次卸载。
      [[ -d "$base" && ! -L "$base" && -O "$base" && ${base:A} == "$base" ]] &&
        owns_installation || fail '安装目录已变更，已停止清理。'
      for file in "${managed_files[@]}"; do
        target="$base/$file"
        [[ -e "$target" || -L "$target" ]] || continue
        owned_file "$target" || fail "文件归属已变更，已停止清理。$target"
        unlink "$target" || fail "无法移除文件，请稍后重新卸载。$target"
      done
      owns_installation && unlink "$base/.owner" || fail '无法安全移除安装标记。'
      existing=("$base"/*(DN))
      if (( ${#existing} )); then
        print "目录中的其他文件已保留。$base"
      else
        rmdir "$base" || print -u2 "未能移除目录，已保留。$base"
      fi
    fi
    print '已清理流光辅助程序和设置。'
  fi
  print '已保留 Codex 窗口。如仍有旧版描边，可按 ⌘Q 退出再打开。'
  exit 0
fi

for file in "${runtime[@]}"; do
  owned_file "$src/$file" && [[ -s "$src/$file" ]] || fail "缺少可用的 $file，请保留完整目录。"
done
# 仅已安装插件的启用与同步流程能到达这里。预检不会打开或重启客户端。
/bin/zsh -f "$src/launch.zsh" --prepare "$client" || fail '新版运行文件未通过预检，已保留原有配置。'
mkdir -p "$support" "$agents"
stage=$(mktemp -d "$support/.ComposerGlowCSS.XXXXXXXX")
mkdir "$stage/new" "$stage/old"
new="$stage/new/$label.plist"
changed=()
started=0
finish() {
  local code=$1 target
  trap - EXIT
  trap '' INT HUP TERM
  if (( code != 0 )); then
    print -u2 '未能开启常驻，正在恢复原有配置。'
    if (( started )) && details=$(launchctl print "$job" 2>/dev/null); then
      same_job "$details" && stop_watcher || fail "监听进程无法安全停止，已保留备份。$stage"
    fi
    for target in "${changed[@]}"; do
      if [[ -f "$stage/old/${target:t}" ]]; then
        mv -f "$stage/old/${target:t}" "$target" || fail "请保留备份。$stage"
      elif owned_file "$target"; then
        unlink "$target" || fail "请保留备份。$stage"
      fi
    done
    if (( loaded )) && ! launchctl print "$job" &>/dev/null; then
      launchctl bootstrap "$domain" "$plist" || fail "原配置无法重新加载。$stage"
    fi
  fi
  for target in "$stage"/{new,old}/*(DN.); do unlink "$target"; done
  rmdir "$stage/new" "$stage/old" "$stage"
  exit "$code"
}
trap 'finish $?' EXIT
trap 'exit 1' INT HUP TERM

# 仅在新版监听就绪后清理旧资源。提交中断时与运行文件一起恢复。
retire_legacy_file() {
  local legacy="$base/$1"
  (( installed )) || return 0
  [[ -e "$legacy" || -L "$legacy" ]] || return 0
  [[ -d "$base" && ! -L "$base" && -O "$base" && ${base:A} == "$base" ]] &&
    owns_installation && owned_file "$legacy" || fail "旧文件归属已变更，已停止清理。$1"
  cp -p "$legacy" "$stage/old/${legacy:t}"
  changed+=("$legacy")
  unlink "$legacy" || fail "无法移除旧文件。$1"
}

cat >"$new" <<'PLIST'
<?xml version="1.0" encoding="UTF-8"?>
<plist version="1.0"><dict>
  <key>Label</key><string>local.codex.composer-glow-css</string>
  <key>ProgramArguments</key><array>
    <string>/usr/bin/osascript</string><string>-l</string><string>JavaScript</string>
  </array>
  <key>LimitLoadToSessionType</key><string>Aqua</string>
  <key>RunAtLoad</key><true/>
  <key>KeepAlive</key><true/>
  <key>ThrottleInterval</key><integer>15</integer>
  <key>AbandonProcessGroup</key><true/>
</dict></plist>
PLIST
plutil -insert ProgramArguments.3 -string "$base/watch.js" "$new"
plutil -insert ProgramArguments.4 -string "$base" "$new"
validate_plist "$new" || fail '启动配置校验失败。'
print -r -- "$plugin_id $plugin_version" > "$stage/new/.plugin-owner"
targets=("$plist" "$binding")
if (( ! installed )); then
  print -r -- "$label" > "$stage/new/.owner"
  lock_installation "$stage/new/.owner"
  # 首次安装也先建立目录归属。中断后重试能认出自己的文件，仍拒绝接管未知目录。
  targets=("$base/.owner" "${targets[@]}")
fi
for file in "${runtime[@]}"; do
  cp "$src/$file" "$stage/new/$file"
  chmod 600 "$stage/new/$file"
  targets+=("$base/$file")
done
chmod 700 "$stage/new/launch.zsh"
updates=()
for target in "${targets[@]}"; do
  if [[ ! -f "$target" || ( "$target" == "$base/launch.zsh" && ! -x "$target" ) ]] ||
     ! cmp -s "$stage/new/${target:t}" "$target"; then
    updates+=("$target")
  fi
done
# .plugin-owner 在换文件时就会变更。只在监听器确认就绪、回滚点全部通过后通知窗口。
commit_ui() {
  print -r -- "$plugin_version" > "$stage/new/.ui-ready"
  local file
  for file in "${legacy_files[@]}"; do retire_legacy_file "$file"; done
  if (( ! sync_only )) && owned_file "$paused"; then
    cp -p "$paused" "$stage/old/${paused:t}"
    changed+=("$paused")
    unlink "$paused"
  fi
  mv -f "$stage/new/.ui-ready" "$base/.ui-ready"
  # 提交后即使调用方已断开，也不因输出失败回滚运行文件。
  print -r -- "$1" || true
}
if (( loaded && ! ${#updates} )) && pid=$(ready_pid); then
  commit_ui "流光常驻已开启，监听进程 PID $pid。"
  exit 0
fi
if (( loaded )); then
  stop_watcher || fail '原监听进程无法停止。'
fi
mkdir -p "$base"
# 备份后再替换，状态和 PID 必须由本次启动的进程重新写入。
for target in "$ready" "$stateFile" "${updates[@]}"; do
  if [[ -f "$target" ]]; then cp -p "$target" "$stage/old/${target:t}"; fi
  changed+=("$target")
  if [[ "$target" == "$ready" || "$target" == "$stateFile" ]]; then
    if [[ -f "$target" ]]; then unlink "$target"; fi
  else
    mv -f "$stage/new/${target:t}" "$target"
  fi
done
started=1
launchctl bootstrap "$domain" "$plist" || fail '无法加载监听进程。'
for (( i = 0; i < 32; ++i )); do
  if pid=$(ready_pid); then
    sleep 1
    if [[ "$(ready_pid)" == "$pid" ]]; then
      commit_ui "已开启流光常驻，监听进程 PID $pid。以后登录 Mac 时会自动恢复监听。"
      exit 0
    fi
  fi
  sleep 0.25
done
fail '监听进程未能持续运行，未确认就绪。'
