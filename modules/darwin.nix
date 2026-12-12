{
  pkgs,
  inputs,
  user,
  ...
}:

{
  homebrew = {
    enable = true;
    onActivation = {
      autoUpdate = false;
      cleanup = "none";
    };

    # 公式より古い版に固定する cask の tap (pkgs/homebrew-tap/)
    taps = [
      {
        name = "reinmuth66/pinned";
        clone_target = "file://${pkgs.callPackage ../pkgs/homebrew-tap { }}";
        trusted = true;
      }
    ];

    casks = [
      "affinity"
      "bambu-studio"
      "blender"
      "discord"
      "freecad"
      "google-drive"
      "google-chrome"
      "google-japanese-ime"
      "herdr-app"
      # 17.0.0 で二重入力が起きる (pqrs-org/Karabiner-Elements#4633) ので 16.3.0 に固定する
      "reinmuth66/pinned/karabiner-elements"
      "kicad"
      "microsoft-excel"
      "microsoft-powerpoint"
      "microsoft-teams"
      "microsoft-word"
      "raycast"
      "tailscale-app"
      "thebrowsercompany-dia"
      {
        name = "wezterm@nightly";
        greedy = true;
      }
      "zed"
    ];
  };

  # ユーザー設定 (home-manager がホームディレクトリを正しく認識するために必要)
  users.users.${user.name} = {
    inherit (user) home;
  };

  # プライマリユーザーの指定 (homebrew 等のオプションに必要)
  system.primaryUser = user.name;

  # Google 日本語入力のメニューバーアイコンをモノクロ版に差し替える。
  # アプリの更新で元に戻るので、switch のたびに中身を比べ、違えばコピーし直す。
  system.activationScripts.postActivation.text = ''
    icon="/Library/Input Methods/GoogleJapaneseInput.app/Contents/Resources/hiragana.tiff"
    if [ -f "$icon" ] && ! /usr/bin/cmp -s ${../assets/hiragana_mono.tiff} "$icon"; then
      echo "restoring Google Japanese Input icon..." >&2
      /bin/cp ${../assets/hiragana_mono.tiff} "$icon"
    fi

    # カーソル近くに出る入力ソースと Caps Lock の表示 (CursorUIViewService) を消す。
    # 文書化されていない UIKit のフラグで、カーソルの幅やアニメーションも元に戻る。反映には再起動が要る。
    # この行を消しても元には戻らない。戻すときは次を実行して再起動する:
    #   sudo defaults delete /Library/Preferences/FeatureFlags/Domain/UIKit.plist redesigned_text_cursor
    /bin/mkdir -p /Library/Preferences/FeatureFlags/Domain
    /usr/bin/defaults write /Library/Preferences/FeatureFlags/Domain/UIKit.plist \
      redesigned_text_cursor -dict-add Enabled -bool NO
  '';

  nixpkgs.config.allowUnfreePredicate = import ../flake/unfree.nix pkgs.lib;

  # pkgs.claude-code を nix-claude-code の公式ネイティブバイナリ版に差し替える
  nixpkgs.overlays = [ inputs.nix-claude-code.overlays.default ];

  # Nix 2.35 は、起動したことのある .app (com.apple.macl 付き) を消すときに chmod で失敗し、
  # nix.gc が途中で止まる (NixOS/nix#6765)。2.36.0 で直った。nixVersions.stable が
  # 2.36 以上になったら、この固定と下の assertion を消す
  nix.package = pkgs.nixVersions.nix_2_36;
  assertions = [
    {
      assertion = !(pkgs.lib.versionAtLeast pkgs.nixVersions.stable.version "2.36");
      message = "nixVersions.stable が ${pkgs.nixVersions.stable.version} になった。modules/darwin.nix の nix.package の固定と、この assertion を消す";
    }
  ];

  nix.settings.experimental-features = [
    "nix-command"
    "flakes"
  ];

  nix.gc = {
    automatic = true;
    interval = [
      {
        Weekday = 1;
        Hour = 0;
        Minute = 0;
      }
    ];
    options = "--delete-older-than 7d";
  };
  launchd.daemons.nix-gc.serviceConfig = {
    StandardOutPath = "/var/log/nix-gc.log";
    StandardErrorPath = "/var/log/nix-gc.log";
  };

  # nix-darwin の options.json 生成を無効化 (Nix 2.33+ の builtins.derivation 警告を抑制)
  documentation.enable = false;

  # system.stateVersion は変更しない
  system.stateVersion = 6;
}
