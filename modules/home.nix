{ pkgs, ... }:

{
  imports = [
    ./home-common.nix
    ./wezterm.nix
    ./zed.nix
    ./mcp.nix
    ./herdr-app.nix
    ./zmk-battery-center.nix
    ./mole.nix
    ./terminal-browser.nix
    ./headroom.nix
    ./omnigraph.nix
    ./ollama.nix
    ./zettelist.nix
    ./marp.nix
    ./pdf-cli.nix
    ./aerospace.nix
    ./karabiner.nix
    ./jankyborders.nix
    ./sketchybar.nix
    ./cavaviz.nix
    ./spicetify.nix
  ];

  home.packages = with pkgs; [
    # エージェントのブラウザーの操作。/Applications の Google Chrome (darwin.nix の cask) を headless で起動する
    agent-browser
    colima
    docker
    sketchybar-app-font
    switchaudio-osx
  ];
}
