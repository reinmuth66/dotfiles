{ stdenvNoCC, fetchurl }:

let
  version = "1.6.4";
  buildId = "6452961958821888";

  sources = {
    aarch64-darwin = {
      url = "https://storage.googleapis.com/antigravity-public/antigravity-cli/${version}-${buildId}/darwin-arm/cli_mac_arm64.tar.gz";
      hash = "sha512-G2qT4zm7FdBBHh5ByHm9rVVEd72eyFLf3ZCqsfunooGFvmBFTimxsdvEBAqO15NCvkPDBGkduPclJUtpkG9m/A==";
    };
    # glibc に動的リンクされた実行ファイル (配布元は musl 版をやめた)。Ubuntu ではそのまま動く
    x86_64-linux = {
      url = "https://storage.googleapis.com/antigravity-public/antigravity-cli/${version}-${buildId}/linux-x64/cli_linux_x64.tar.gz";
      hash = "sha512-aWTK5tlqdsWzxfUmumBl7qjc+atlgnNEwF8s/yHo0YgxeoHYRrdzlX4VSIHEi1yOMl0le+p7dBsKD5l6TjyJZA==";
    };
  };

  source =
    sources.${stdenvNoCC.hostPlatform.system}
      or (throw "Unsupported system: ${stdenvNoCC.hostPlatform.system}");
in
stdenvNoCC.mkDerivation {
  pname = "antigravity-cli";
  inherit version;

  src = fetchurl {
    inherit (source) url hash;
  };

  sourceRoot = ".";

  # 配布物は実行ファイル 1 つ。修正しない (strip などで署名を壊さない)
  dontFixup = true;

  installPhase = ''
    runHook preInstall
    install -Dm755 antigravity $out/bin/agy
    runHook postInstall
  '';

  meta = {
    description = "Antigravity CLI (agy)";
    mainProgram = "agy";
    platforms = builtins.attrNames sources;
    # meta.license は書かない。licenses.unfree にすると、unfree を許していない perSystem の pkgs では
    # nix build .#antigravity-cli が止まる
  };
}
