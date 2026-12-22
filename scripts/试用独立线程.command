#!/bin/zsh -f
set -eu
export PATH=/usr/bin:/bin:/usr/sbin:/sbin
cd -- "${0:A:h:h}/plugins/composer-glow/资源"
print 'Composer Glow · Codex 流光 | 独立线程试用版'
print '仅本次加载本地代码，沿用当前配色和速度。下次从官方图标打开即可恢复正式版。'
print '请保存工作，按 ⌘Q 完全退出 Codex。'
read -r '?退出后回到这里按回车启动，按 Control+C 取消。'
print '发送后把鼠标放在右上角流光圆环上，可查看上次发送使用的绘制模式。'
exec /bin/zsh -f ./launch.zsh --once
