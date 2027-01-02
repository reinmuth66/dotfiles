{ stdenvNoCC, fetchurl }:

let
  version = "1.6.8";
  buildId = "6591656015822848";

  sources = {
    aarch64-darwin = {
      url = "https://storage.googleapis.com/antigravity-public/antigravity-cli/${version}-${buildId}/darwin-arm/cli_mac_arm64.tar.gz";
      hash = "sha512-KBxFc7Ip3GOWKlmHIcflkRIV0cLZ3s5DSjeiT4QIay5NjC6SkjPgAOVuXb5ao5nT1hmAX6GxDolgFPGiLR+tBA==";
    };
    # glibc に動的リンクされた実行ファイル (配布元は musl 版をやめた)。Ubuntu ではそのまま動く
    x86_64-linux = {
      url = "https://storage.googleapis.com/antigravity-public/antigravity-cli/${version}-${buildId}/linux-x64/cli_linux_x64.tar.gz";
      hash = "sha512-sNRTTi3ZBGz5VGPdgyLyyeqlKsF+XK+imZwZDHIq08YX02n6xAJe6OliyEjqXJzwgdi+QeuFelnm54q+Y0E+Pw==";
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
