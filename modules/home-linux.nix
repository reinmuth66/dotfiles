{
  config,
  inputs,
  lib,
  pkgs,
  ...
}:

{
  imports = [ ./home-common.nix ];

  targets.genericLinux.enable = true;
  # genericLinux は channel (~/.nix-defexpr/channels) を NIX_PATH に入れるが、
  # channel は使わないので、flake の nixpkgs を指す
  systemd.user.sessionVariables.NIX_PATH = lib.mkForce "nixpkgs=${inputs.nixpkgs}";

  nix = {
    package = pkgs.nix;
    gc = {
      automatic = true;
      dates = "daily";
      options = "--delete-older-than 7d";
      persistent = true;
    };
  };

  programs.nh.homeFlake = "${config.home.homeDirectory}/dotfiles#ubuntu-server";
}
