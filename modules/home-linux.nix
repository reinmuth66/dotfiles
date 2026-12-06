{ config, pkgs, ... }:

{
  imports = [ ./home-common.nix ];

  targets.genericLinux.enable = true;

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
