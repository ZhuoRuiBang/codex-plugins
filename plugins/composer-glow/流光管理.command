#!/bin/zsh -f
set -eu
umask 077
fail() { print -ru2 -- "$1"; exit 1; }
[[ $EUID == $UID && $UID != 0 ]] || fail '请使用当前 Mac 的登录用户运行。'
plugin=${0:A:h}
cd -- "$plugin/资源" || fail '请保留完整的输入框流光插件。'
unset NODE_OPTIONS NODE_PATH ELECTRON_RUN_AS_NODE
export PATH=/usr/bin:/bin:/usr/sbin:/sbin
(( $# <= 1 )) || fail '请使用「流光管理.command --help」查看可用操作。'
run_node() {
  local candidate
  for candidate in /Applications/{ChatGPT,Codex}.app/Contents/Resources/node \
                   /usr/local/bin/node /opt/homebrew/bin/node "$HOME/.volta/bin/node"; do
    if [[ -x "$candidate" ]] && "$candidate" -e 'process.exit(parseInt(process.versions.node) >= 20 ? 0 : 1)'; then
      exec "$candidate" "$@"
    fi
  done
  fail '输入框流光需要 Node.js 20 或更高版本。'
}
case ${1:-} in
  # Codex 从已安装的包启动此入口，stdout 只传输 MCP 消息。
  mcp)
    cd -- "$plugin"
    run_node ./server.cjs ;;
  ''|install|enable)
    action=plugin-sync
    if [[ ${1:-} == enable ]]; then action=plugin-enable; fi
    # 从安装缓存运行时仅启用辅助程序，绝不递归安装插件。
    if [[ "$plugin" == "$HOME/.codex/plugins/cache/glow-local/composer-glow"/<->.<->.<-> ]]; then
      exec /bin/zsh -f ./resident.zsh "$action"
    fi
    # 只有尚未导入市场的本地安装包需要自己注册来源。
    root=${plugin:h:h}
    [[ "$plugin" == "$root/plugins/composer-glow" ]] || fail '请从完整的插件安装目录运行。'
    export CODEX_HOME="$HOME/.codex"
    for name in ChatGPT Codex; do
      cli="/Applications/$name.app/Contents/Resources/codex-cli/bin/codex"
      [[ -x "$cli" ]] && break
    done
    [[ -x "$cli" ]] || fail '找不到 Codex 桌面版安装器。'
    [[ -f "$root/.agents/plugins/marketplace.json" ]] || fail '请保留完整插件目录，包括隐藏的 .agents 文件夹。'
    print '正在安装输入框流光插件、本机辅助程序和登录项。卸载插件时会一并清理流光设置。'
    cd -- "$HOME"
    source_path=$("$cli" plugin marketplace list --json | /usr/bin/jq -r '.marketplaces[] | select(.name=="glow-local") | .root') || fail '无法读取已有插件来源。'
    if [[ -z "$source_path" ]]; then
      "$cli" plugin marketplace add "$root" --json >/dev/null || fail '无法添加本机流光来源。'
    elif [[ "$source_path" != "$root" ]]; then
      fail "本机流光来源已指向其他目录，请从原目录安装。$source_path"
    fi
    version=$(/usr/bin/jq -er '.version' "$root/plugins/composer-glow/plugin.json")
    [[ $version == <->.<->.<-> ]] || fail '无法识别插件版本。'
    "$cli" plugin add composer-glow@glow-local --json >/dev/null || fail '安装插件失败。'
    installed="$CODEX_HOME/plugins/cache/glow-local/composer-glow/$version"
    [[ -d "$installed" && ${installed:A} == "$installed" ]] || fail '未找到已安装版本。'
    for file in 流光管理.command 资源/resident.zsh; do
      [[ -f "$installed/$file" && ! -L "$installed/$file" && -O "$installed/$file" ]] &&
        cmp -s "$installed/$file" "$plugin/$file" || fail '已安装版本和安装包不一致。'
    done
    /bin/zsh -f "$installed/流光管理.command" "${1:-install}"
    print '输入框流光已安装。首次安装后请保存工作，按 ⌘Q 再点一次官方图标。'
    exit 0 ;;
  disable|status|uninstall) exec /bin/zsh -f ./resident.zsh "$1" ;;
  start) exec /bin/zsh -f ./launch.zsh manual ;;
  --help)
    print 'Codex 自动运行插件内置的流光管理。首次从本地文件夹安装也可以双击此文件。'
    print '  status      查看常驻状态'
    print '  install     安装或更新插件，保留已有暂停状态'
    print '  enable      恢复自动加载'
    print '  panel       打开备用面板'
    print '  disable     暂停自动加载，保留配色和插件卸载检查'
    print '  start       手动启动流光'
    print '  uninstall   确认后卸载插件和辅助程序，并清除流光设置'
    print '  --no-open   只显示本机面板地址'
    exit 0 ;;
  panel) shift ;;
  --no-open) ;;
  *) fail '操作无效，请使用「流光管理.command --help」查看可用操作。' ;;
esac
for file in settings.cjs controls.cjs preferences.cjs appearance.js 管理面板.html effects.cjs composer-glow.css flow.css resident.zsh; do
  [[ -f "$file" && -r "$file" && -s "$file" && ! -L "$file" ]] || fail "缺少可用的 $file，请保留完整的流光安装包。"
done
run_node ./settings.cjs "$@"
