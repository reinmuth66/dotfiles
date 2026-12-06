# ログインシェルは bash のまま、対話の端末のときだけ Nix の zsh に切り替える。
# ~/.bashrc の最後から読まれる。scp や `ssh <host> 'cmd'` のような端末の無い接続は bash のまま。
# 抜け道: NO_ZSH=1 で ssh すると bash のまま入れる。

if [ -z "${NO_ZSH:-}" ]; then
  case $- in
  *i*)
    if [ -t 0 ] && [ -t 1 ]; then
      _zsh="$HOME/.nix-profile/bin/zsh"
      [ -x "$_zsh" ] || _zsh="${XDG_STATE_HOME:-$HOME/.local/state}/nix/profile/bin/zsh"
      if [ -x "$_zsh" ]; then
        SHELL="$_zsh"
        export SHELL
        exec "$_zsh" -l
      fi
      unset _zsh
    fi
    ;;
  esac
fi
