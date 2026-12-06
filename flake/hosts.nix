{ inputs, ... }:

{
  flake.darwinConfigurations.mac =
    let
      user = import ./user.nix;
    in
    inputs.nix-darwin.lib.darwinSystem {
      system = "aarch64-darwin";
      specialArgs = { inherit inputs user; };
      modules = [
        ../modules/darwin.nix
        ../modules/system-defaults.nix
        inputs.home-manager.darwinModules.home-manager
        {
          home-manager.useGlobalPkgs = true;
          home-manager.useUserPackages = true;
          home-manager.backupFileExtension = "bak";
          home-manager.extraSpecialArgs = { inherit inputs user; };
          home-manager.users.${user.name} = import ../modules/home.nix;
        }
      ];
    };

  flake.homeConfigurations.ubuntu-server =
    let
      user = import ./user.nix;
      pkgs = import inputs.nixpkgs {
        system = "x86_64-linux";
        overlays = [ inputs.nix-claude-code.overlays.default ];
        config.allowUnfreePredicate = import ./unfree.nix inputs.nixpkgs.lib;
      };
    in
    inputs.home-manager.lib.homeManagerConfiguration {
      inherit pkgs;
      extraSpecialArgs = { inherit inputs user; };
      modules = [ ../modules/home-linux.nix ];
    };
}
