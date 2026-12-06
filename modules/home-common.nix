{ pkgs, user, ... }:

{
  imports = [
    ./zsh.nix
    ./zeno.nix
    ./starship.nix
    ./atuin.nix
    ./nvim.nix
    ./git.nix
    ./gh.nix
    ./gh-dash.nix
    ./czg.nix
    ./yazi.nix
    ./eza.nix
    ./bat.nix
    ./fd.nix
    ./ripgrep.nix
    ./jq.nix
    ./bottom.nix
    ./gpg.nix
    ./uv.nix
    ./nh.nix
    ./claude.nix
    ./agy.nix
    ./agent-skills.nix
    ./ax.nix
  ];

  home = {
    username = user.name;
    homeDirectory = user.home;
    stateVersion = "24.11";
  };

  home.packages = with pkgs; [
    csvlens
    dust
    ffmpeg
    fx
    ghq
    imagemagick
    moralerspace-hw
    nerd-fonts.hack
    poppler
    p7zip
    resvg
    sd
    texlab
  ];

  home.file.".markdownlint-cli2.yaml".source = ../config/markdownlint-cli2.yaml;
  home.file.".clang-format".source = ../config/clang-format;

  programs.home-manager.enable = true;

  xdg.configFile."nix/nix.conf".text = ''
    warn-dirty = false
  '';

  manual.manpages.enable = false;
  manual.html.enable = false;
}
