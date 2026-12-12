{ lib, pkgs, ... }:

let
  # ワークスペース 1〜10 へ移るキー (alt を押している間は QWERTY)。数字はレイヤーの先にあり押しづらいので、下の段に置く。
  # sketchybar が空のワークスペースにこのキーを出すので、config/sketchybar/items/aerospace.lua の WORKSPACE_KEYS と揃える
  workspaceKeys = [
    "z"
    "x"
    "c"
    "v"
    "b"
    "n"
    "m"
    "comma"
    "period"
    "slash"
  ];
  workspaces = map toString (lib.range 1 (builtins.length workspaceKeys));
  bindWorkspaces =
    prefix: command:
    builtins.listToAttrs (
      lib.zipListsWith (
        key: ws: lib.nameValuePair "${prefix}-${key}" "${command} ${ws}"
      ) workspaceKeys workspaces
    );
in
{
  programs.aerospace = {
    enable = true;

    launchd.enable = true;

    settings = {
      config-version = 2;

      enable-normalization-flatten-containers = true;
      enable-normalization-opposite-orientation-for-nested-containers = true;

      default-root-container-layout = "tiles";
      default-root-container-orientation = "auto";

      # モニタ移動時、マウスカーソルをフォーカス先のモニタ中央に移動する
      on-focused-monitor-changed = [ "move-mouse monitor-lazy-center" ];

      # 空でも維持しておくワークスペース
      persistent-workspaces = workspaces;

      focus-follows-mouse.enabled = false;

      # タイル管理の対象から外すアプリ
      on-window-detected = [
        {
          "if" = {
            app-id = "com.zmk-battery-center.app";
          };
          run = "layout floating";
        }
        {
          "if" = {
            app-id = "com.spotify.client";
          };
          run = "move-node-to-workspace F";
        }
      ];

      exec-on-workspace-change = [
        "/bin/bash"
        "-c"
        "${pkgs.sketchybar}/bin/sketchybar --trigger aerospace_workspace_change FOCUSED_WORKSPACE=$AEROSPACE_FOCUSED_WORKSPACE PREV_WORKSPACE=$AEROSPACE_PREV_WORKSPACE"
      ];

      key-mapping.preset = "qwerty";

      # ウィンドウ間のギャップ
      gaps = {
        inner.horizontal = 4;
        inner.vertical = 4;
        outer.left = 4;
        outer.bottom = 4;
        outer.top = 4;
        outer.right = 4;
      };

      # 'main' モード: 通常時のキーバインド
      # alt-g は Raycast Notes が使う (Raycast の中で設定)
      mode.main.binding = {
        # レイアウト切り替え
        alt-p = "layout tiles horizontal vertical";
        alt-semicolon = "layout accordion horizontal vertical";

        # フォーカス移動
        alt-j = "focus left";
        alt-k = "focus down";
        alt-i = "focus up";
        alt-l = "focus right";

        # ウィンドウ移動
        alt-shift-j = "move left";
        alt-shift-k = "move down";
        alt-shift-i = "move up";
        alt-shift-l = "move right";

        # ウィンドウを指定方向のノードと共通コンテナにまとめる
        alt-ctrl-j = "join-with left";
        alt-ctrl-k = "join-with down";
        alt-ctrl-i = "join-with up";
        alt-ctrl-l = "join-with right";

        # リサイズ
        alt-u = "resize smart +10";
        alt-o = "resize smart -10";
        alt-y = "balance-sizes";

        # フルスクリーン切り替え
        alt-f = "fullscreen";

        # Spotify のワークスペース
        alt-h = "workspace F";

        # 直前のワークスペースに戻る
        alt-tab = "workspace-back-and-forth";

        # サービスモードへ切り替え
        alt-shift-semicolon = "mode service";
      }
      # ワークスペース切り替え
      // bindWorkspaces "alt" "workspace"
      # ウィンドウを別ワークスペースへ移動し、そのままそのワークスペースへ切り替え
      // bindWorkspaces "alt-shift" "move-node-to-workspace --focus-follows-window";

      # 'service' モード: 設定リロードやレイアウトリセットなどの補助操作
      mode.service.binding = {
        esc = [
          "reload-config"
          "mode main"
        ];
        r = [
          "flatten-workspace-tree"
          "mode main"
        ];
        f = [
          "layout floating tiling"
          "mode main"
        ];
        backspace = [
          "close-all-windows-but-current"
          "mode main"
        ];
      };
    };
  };
}
