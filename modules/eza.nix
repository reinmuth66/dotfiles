{
  config,
  inputs,
  pkgs,
  ...
}:

{
  programs.eza = {
    enable = true;
    enableZshIntegration = false;
  };

  # yazi の flavor (config/yazi/theme.toml) と揃える。yazi の eza プレビューも、この色で出る。
  # programs.eza.theme は attrset しか受け付けないので、テーマのファイルを直接置く。
  # README.md や flake.nix などの build の種類は surface2 (#5B6078) の太字と下線で背景に沈む。
  # yazi の一覧に合わせ、build も普通のファイルも text (#CAD3F5) にし、build の太字と下線を外す
  xdg.configFile."eza/theme.yml".source =
    pkgs.runCommand "eza-theme.yml" { nativeBuildInputs = [ pkgs.yq-go ]; }
      ''
        yq '.filekinds.normal.foreground = "#CAD3F5" |
          .file_type.build = {"foreground": "#CAD3F5", "is_bold": false, "is_underline": false}' \
          ${inputs.eza-themes}/themes/catppuccin-macchiato.yml > $out
      '';

  # macOS の eza は既定で ~/Library/Application Support/eza を見るので、置き場所を明示する
  home.sessionVariables.EZA_CONFIG_DIR = "${config.xdg.configHome}/eza";
}
