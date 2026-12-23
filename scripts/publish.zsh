#!/bin/zsh -f
set -eu
setopt pipefail
cd -- "${0:A:h:h}"
fail() { print -ru2 -- "$1"; exit 1; }

target=origin
if (( $# == 0 )); then
  url=https://github.com/ZhuoRuiBang/codex-plugins.git
  [[ "$(git remote get-url --all origin)" == "$url" &&
     "$(git remote get-url --push --all origin)" == "$url" ]] || fail '请确认 origin 的读写地址均为 ZhuoRuiBang/codex-plugins 的 HTTPS 地址。'
elif (( $# == 1 )) && [[ "$1" == git@ssh.github.com:ZhuoRuiBang/codex-plugins.git ]]; then
  target=$1
else
  fail '请使用仓库默认地址或指定的 SSH 发布地址。'
fi

# 从待发布的提交读取两份清单，避免读取未提交的文件。
version_of() {
  {
    git cat-file blob "${1}:plugins/composer-glow/plugin.json"
    git cat-file blob "${1}:plugins/composer-glow/.codex-plugin/plugin.json"
  } | /usr/bin/jq -ser '
    select(length == 2 and all(.[]; .name == "composer-glow") and .[0].version == .[1].version)
    | .[0].version
    | select(test("\\A(0|[1-9][0-9]{0,8})([.](0|[1-9][0-9]{0,8})){2}\\z"))
  '
}

changes=$(git status --porcelain --untracked-files=all)
[[ -z "$changes" ]] || fail '请先处理工作区和暂存区中的改动。'
release=$(git rev-parse --verify HEAD)
version=$(version_of "$release") || fail '请核对两份清单的插件名称与 X.Y.Z 版本号。'
branch="v$version"
[[ "$(git branch --show-current)" == "$branch" ]] || fail "当前版本应从 $branch 分支发布。"

refs=$(git ls-remote --heads "$target" refs/heads/main "refs/heads/$branch")
[[ "$refs" != *$'\t'"refs/heads/$branch"* ]] || fail "远端已有 $branch，请使用新版本号。"
main=$(print -r -- "$refs" | awk '$2=="refs/heads/main" {print $1}')
[[ -n "$main" ]] || fail '远端缺少 main 分支。'
git cat-file -e "${main}^{commit}" || fail '请先执行 git fetch origin main。'
git merge-base --is-ancestor "$main" "$release" || fail '请先合入远端 main 的最新改动。'
previous=$(version_of "$main") || fail '无法确认 main 上的版本。'
/usr/bin/jq -en --arg old "$previous" --arg new "$version" '
  def parts: split(".") | map(tonumber);
  ($new | parts) > ($old | parts)
' >/dev/null || fail "发布版本必须高于 $previous。"

# 远端检查与推送之间可能有另一人发布。版本分支必须仍不存在，main 必须仍是已核对的祖先。
git push --atomic --no-follow-tags --force-with-lease="refs/heads/$branch:" --force-with-lease="refs/heads/main:$main" \
  "$target" "${release}:refs/heads/$branch" "${release}:refs/heads/main"
print -r -- "已发布 $branch，main 同步至 $release。"
