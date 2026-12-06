{
  config,
  lib,
  pkgs,
  ...
}:

let
  nhWrapper = pkgs.writeShellScriptBin "nh" ''
    case "''${1:-}:''${2:-}" in
      darwin:switch | darwin:build | darwin:boot | darwin:test | \
      home:switch | home:build | home:boot | home:test)
        cmd=$1
        sub=$2
        shift 2
        exec ${pkgs.nh}/bin/nh "$cmd" "$sub" --impure "$@"
        ;;
      *)
        exec ${pkgs.nh}/bin/nh "$@"
        ;;
    esac
  '';
  nh = pkgs.symlinkJoin {
    name = "nh-impure-${pkgs.nh.version}";
    paths = [
      nhWrapper
      pkgs.nh
    ];
    postBuild = ''
      rm -f "$out/bin/nh"
      ln -s ${nhWrapper}/bin/nh "$out/bin/nh"
    '';
  };
in
{
  programs.nh = {
    enable = true;
    package = nh;
    darwinFlake = lib.mkIf pkgs.stdenv.hostPlatform.isDarwin "${config.home.homeDirectory}/dotfiles#mac";
  };
}
