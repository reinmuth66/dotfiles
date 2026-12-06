{ config, pkgs, ... }:

{
  imports = [ ./home-common.nix ];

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
