{ stdenvNoCC, fetchurl }:

let
  version = "1.6.5";
  buildId = "6498778992214016";

  sources = {
    aarch64-darwin = {
      url = "https://storage.googleapis.com/antigravity-public/antigravity-cli/${version}-${buildId}/darwin-arm/cli_mac_arm64.tar.gz";
      hash = "sha512-wF0XZaBuMwZPOiv/6zOXJ6+wzXqnYRPS6Se0X+D7/Jah2xCgB9BC2iPmzuOdbXOGh5N/bWG44JsuJ/uV0Z1HjQ==";
    };
    # glibc に動的リンクされた実行ファイル (配布元は musl 版をやめた)。Ubuntu ではそのまま動く
    x86_64-linux = {
      url = "https://storage.googleapis.com/antigravity-public/antigravity-cli/${version}-${buildId}/linux-x64/cli_linux_x64.tar.gz";
      hash = "sha512-K5RWxG3SvnoYzy4rr4DWB3KgW2nT7WUwNRzGmBRxwCfcuT5vduqF2V6pDb9mMQFT9TDeEgeKKT8fiamh4e9AFQ==";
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
