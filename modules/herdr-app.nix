{
  config,
  inputs,
  lib,
  pkgs,
  ...
}:

let
  # herdr アプリの設定フォルダ。herdr 自身も同じフォルダに書く (AGENTS.md、*.d.ts、view.json、
  # shared.json、data/ など) ので、フォルダごとではなく、自分のファイルだけを 1 つずつ配る
  src = "${config.home.homeDirectory}/dotfiles/config/herdr-app";
  link = path: config.lib.file.mkOutOfStoreSymlink "${src}/${path}";

  # herdr が設定画面から書き換えるファイルと、自分のレイアウト、テーマ
  files = [
    "settings.json"
    "keys.json"
    "themes/catppuccin-macchiato.json"
    "layouts/workbench.json"
  ];

  # 自分の mod。フォルダごと配る (herdr は mod のフォルダに jsconfig.json と gpui-kit.d.ts を書く。
  # これらは .gitignore で外す)
  mods = [
    "quiet-toast"
    "resize-mode"
    "usage"
    "space-list"
    "agent-list"
    "tree"
    "pane-header"
    "space-picker"
  ];

  # tree の mod が選んだファイルを出す。普通の pane で `herdr-wtr` を起動する
  wtr = inputs.self.packages.${pkgs.stdenv.hostPlatform.system}.wtr;
  # wtr が HTML を開かせるブラウザーは、herdr の中のものに絞る (--terminal-browser)
  herdr-wtr = pkgs.writeShellScriptBin "herdr-wtr" ''
    exec ${lib.getExe' wtr "wtr"} --state "$HOME/.config/herdr-app/data/wtr/state.json" \
      --terminal-browser ${lib.getExe herdr-terminal-browser} "$@"
  '';

  # herdr の中で terminal-browser の代わりに呼ぶもの (引数は同じ)。
  # terminal-browser は環境変数で外側の端末を判断し、herdr が引き継ぐ Ghostty の変数を見て Ghostty の窓を探して
  # 失敗する (herdr 用の判定は別の製品の herdr 向け)。そこで Ghostty の変数を外す。
  # `ls --json` は、herdr のターミナルと同じ tty で動く browser だけに絞る
  herdr-terminal-browser = pkgs.writeShellApplication {
    name = "herdr-terminal-browser";
    runtimeInputs = [ pkgs.jq ];
    text = ''
      tb() { env -u TERM_PROGRAM -u GHOSTTY_RESOURCES_DIR terminal-browser "$@"; }
      if [[ "''${1:-}" != ls ]] || [[ " $* " != *" --json "* ]]; then
        tb "$@"
        exit
      fi
      ttys=$(hc ls | jq -r '.terminals[].address' | while read -r t; do
        pid=$(hc get "$t" 2>/dev/null | jq -r '.pid // empty' || true)
        if [[ "$pid" =~ ^[0-9]+$ ]]; then echo "/dev/$(ps -o tty= -p "$pid" | tr -d ' ')"; fi
      done)
      tb "$@" | jq --arg ttys "$ttys" '($ttys | split("\n")) as $t | .browsers |= map(select(.tty as $x | $t | index($x)))'
    '';
  };
in
{
  home.packages = [
    wtr
    herdr-wtr
  ];

  # dotfiles のファイルを直接指すので、switch なしで編集がその場で反映される
  xdg.configFile =
    lib.genAttrs (map (f: "herdr-app/${f}") files) (name: {
      source = link (lib.removePrefix "herdr-app/" name);
    })
    // lib.genAttrs (map (m: "herdr-app/mods/${m}") mods) (name: {
      source = link (lib.removePrefix "herdr-app/" name);
    })
    // {
      # ツリーの mod が使うファイルのアイコンの表 (yazi の [icon])。data/ には herdr も書くので、
      # フォルダではなく、このファイルだけを配る
      "herdr-app/data/yazi-icons.json".source =
        inputs.self.packages.${pkgs.stdenv.hostPlatform.system}.yazi-icons;
    };
}
