{
  config,
  inputs,
  lib,
  pkgs,
  ...
}:

let
  claudeDir = "${config.home.homeDirectory}/.claude";
  claudeDotfilesDir = "${config.home.homeDirectory}/dotfiles/config/claude";
  jq = lib.getExe pkgs.jq;

  # Nix で決めるキーだけを書く。permissions.allow、enabledPlugins、
  # extraKnownMarketplaces など、Claude Code 自身が書き込むものは実ファイルに任せる
  settings = {
    "$schema" = "https://json.schemastore.org/claude-code-settings.json";
    model = "opus";
    # 端末のほかのツールと同じ Catppuccin Macchiato (config/claude/themes/)
    theme = "custom:catppuccin-macchiato";
    permissions.defaultMode = "default";
    statusLine = {
      type = "command";
      command = "~/.claude/statusline.sh";
    };
    # コミットと PR に Claude の関与を書かない
    attribution = {
      commit = "";
      pr = "";
    };
    # 離席から戻ったときの 1 行の要約 (Session recap) を出さない
    awaySummaryEnabled = false;
    # 待っている間に長い会話を compact しない (schemastore のスキーマにはまだ無いキー)
    idleCompaction = false;
    # バッファ (約 33K) を引いた実効の発火位置が 500K になるようにする (agy と統一)
    autoCompactWindow = 533000;
    hooks = {
      # 子端末の git 書き込みなどを止める (単独起動時は何もしない)
      PreToolUse = [
        {
          matcher = "Bash|Write|Edit|MultiEdit|NotebookEdit";
          hooks = [ peerGuardHook ];
        }
      ];
      # peer の子端末として動いているとき、turn の終わりを親に返す
      Stop = [ { hooks = [ peerStopHook ]; } ];
      SessionStart = [
        {
          hooks = [
            # i-have-adhd は disable-model-invocation なので、/i-have-adhd と打つ代わりにセッションの開始時に 1 回だけ中身を渡す
            {
              type = "command";
              command = "f=${claudeDir}/skills/i-have-adhd/SKILL.md; [ -f \"$f\" ] && { echo 'The user has invoked /i-have-adhd. Follow this skill for the whole session:'; cat \"$f\"; }; exit 0";
            }
          ];
        }
      ];
    };
  };
  peerStopHook = {
    type = "command";
    command = "${pkgs.nodejs}/bin/node ${claudeDir}/peer/stop.mjs";
  };
  peerGuardHook = {
    type = "command";
    command = "${pkgs.nodejs}/bin/node ${claudeDir}/peer/guard.mjs";
  };
  settingsFile = (pkgs.formats.json { }).generate "claude-settings.json" settings;
in
{
  # 本体の pkgs.claude-code は、darwin.nix の overlay で nix-claude-code のものに差し替わっている。
  # MCP サーバーは mcp.nix の programs.mcp から取り、home-manager が生成する個人プラグインとして配られる。
  programs.claude-code = {
    enable = true;
    # 絶対パスで書く。上流の既定値 (~/.claude) と一致していれば CLAUDE_CONFIG_DIR は export されない
    configDir = claudeDir;
    enableMcpIntegration = true;
  };

  # settings.json は Claude Code も /permissions や /plugin で書き込むので、丸ごと置き換えずにマージする。
  # 上の settings のキーが勝ち、それ以外は実ファイルのまま残す。
  # hooks だけは上の settings からしか来ないので、ここで消した hook は実ファイルからも消える
  home.activation.writeClaudeSettings = lib.hm.dag.entryAfter [ "writeBoundary" ] ''
    SETTINGS_FILE="${claudeDir}/settings.json"
    run mkdir -p "${claudeDir}"
    if [ -f "$SETTINGS_FILE" ]; then
      TEMP_FILE="$(mktemp "${claudeDir}/.settings.json.XXXXXX")"
      if ! ${jq} -s '(.[0] | del(.hooks)) * .[1]' "$SETTINGS_FILE" ${settingsFile} > "$TEMP_FILE"; then
        rm -f "$TEMP_FILE"
        echo "claude settings.json のマージに失敗した" >&2
        exit 1
      fi
      run mv "$TEMP_FILE" "$SETTINGS_FILE"
      # dry-run では mv されないので、残った一時ファイルを消す
      rm -f "$TEMP_FILE"
    else
      run cp ${settingsFile} "$SETTINGS_FILE"
    fi
    run chmod 644 "$SETTINGS_FILE"
  '';

  # スキーマはネットワークから取るので、失敗しても switch は止めない
  home.activation.validateClaudeSettings = lib.hm.dag.entryAfter [ "writeClaudeSettings" ] ''
    if ! ${lib.getExe pkgs.check-jsonschema} --schemafile "${settings."$schema"}" "${claudeDir}/settings.json" >/dev/null 2>&1; then
      echo "warning: claude settings.json がスキーマ検証を通らなかった (スキーマが取れなかった可能性もある)" >&2
    fi
  '';

  home.packages = [
    (pkgs.writeShellScriptBin "peer" ''
      exec ${pkgs.nodejs}/bin/node "$HOME/.claude/peer/peer.mjs" "$@"
    '')
  ]
  # Linux で peer work の子を囲む (macOS の sandbox-exec の代わり。config/claude/peer/work-logic.mjs)。
  # bwrap は Ubuntu 24.04 の AppArmor の制限でユーザー名前空間を作れないので、権限の要らない Landlock を使う。
  # landrun は環境変数を消すので、全部を --env で渡す。書き込める場所は "$@" の --rw で受け取る。
  # sandbox-exec と同じく書き込みだけを絞るので、IPC の制限 (Landlock ABI v6 以上) も外す
  ++ lib.optionals pkgs.stdenv.hostPlatform.isLinux [
    (pkgs.writeShellScriptBin "peer-sandbox" ''
      envArgs=()
      # writeShellScriptBin の bash には compgen が無いので、env -0 から名前を取る
      while IFS= read -r -d "" kv; do envArgs+=(--env "''${kv%%=*}"); done < <(${pkgs.coreutils}/bin/env -0)
      exec ${lib.getExe pkgs.landrun} --rox / --unrestricted-network --unrestricted-scoped --ignore-missing "''${envArgs[@]}" "$@"
    '')
  ];

  # dotfiles の実体を直接指すので、編集すれば switch しなくても反映される
  home.file = {
    # Claude 専用の部分。共通の部分 (config/agents/AGENTS.md) は先頭の @ で読み込む
    ".claude/CLAUDE.md".source =
      config.lib.file.mkOutOfStoreSymlink "${config.home.homeDirectory}/dotfiles/config/agents/CLAUDE.md";
    ".claude/statusline.sh".source =
      config.lib.file.mkOutOfStoreSymlink "${claudeDotfilesDir}/statusline.sh";
    ".claude/peer".source = config.lib.file.mkOutOfStoreSymlink "${claudeDotfilesDir}/peer";
    # Claude Code はこのフォルダを見張るので、テーマの編集は開いているセッションにも効く
    ".claude/themes".source = config.lib.file.mkOutOfStoreSymlink "${claudeDotfilesDir}/themes";
    # 外部のプラグインは ~/.claude/skills/<名前> に置くと個人のプラグインとして読まれ、skill 名の superpowers: も残る
    ".claude/skills/superpowers".source =
      inputs.self.packages.${pkgs.stdenv.hostPlatform.system}.superpowers;
  };
}
