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
}
