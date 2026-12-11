{ stdenvNoCC, fetchurl }:

let
  version = "1.5.30";
  buildId = "6516369450205184";

  sources = {
    aarch64-darwin = {
      url = "https://storage.googleapis.com/antigravity-public/antigravity-cli/${version}-${buildId}/darwin-arm/cli_mac_arm64.tar.gz";
      hash = "sha512-eIQIRqvk7g48OhBFb5wLQNL9KxbsvGth7pz9jeZ7ROxhPgeJ24FZEiZg2ipmjeaBUBsyXdkFEDYWs+ff/cOH+g==";
    };
    x86_64-linux = {
      url = "https://storage.googleapis.com/antigravity-public/antigravity-cli/${version}-${buildId}/linux-x64-musl/cli_linux_x64_musl.tar.gz";
      hash = "sha512-7/QHaW2iwiqp6D/D9dnqsg5JAIK7tbhH+8oG+FwAFPI1+bCtkNfVGnVKngrHGyJUrtTZiwQzRBeerf38WG9L5g==";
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
