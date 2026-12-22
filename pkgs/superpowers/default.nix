# superpowers の Claude Code プラグイン。src は flake input (タグ固定)。
# hooks/ (SessionStart で using-superpowers を毎回会話に入れるフック) と、
# 会話の始めに必ず使えと説明する using-superpowers の SKILL.md を外す。ほかの skill は説明文で呼ばれる。
# using-superpowers/references/ は executing-plans が参照するので残す
{
  runCommand,
  src,
}:

runCommand "superpowers-plugin" { } ''
  cp -r ${src} $out
  chmod -R u+w $out
  for p in hooks skills/using-superpowers/SKILL.md; do
    if [ ! -e "$out/$p" ]; then
      echo "$p が無い。upstream の構成が変わったので、外すものを見直す" >&2
      exit 1
    fi
    rm -r "$out/$p"
  done
''
