{ stdenvNoCC, fetchurl }:

let
  version = "1.6.2";
  buildId = "5778170989903872";

  sources = {
    aarch64-darwin = {
      url = "https://storage.googleapis.com/antigravity-public/antigravity-cli/${version}-${buildId}/darwin-arm/cli_mac_arm64.tar.gz";
      hash = "sha512-3tjehf9VRHfjjR2HhsRjed/oFMXq6XgaVM77Su5YleN+NfLLuHv5heYq/WyI9bYmGeUf9MkYBTFo74LWmQzy/w==";
    };
    x86_64-linux = {
      url = "https://storage.googleapis.com/antigravity-public/antigravity-cli/${version}-${buildId}/linux-x64-musl/cli_linux_x64_musl.tar.gz";
      hash = "sha512-njOdtJoBp+3Exfe87r3hMjK5VdsTzXwmaf32ESiFsiyHM+Nt32pSq+tpdIGMEaS6guk5vPg+93B5HDnrb5zj1w==";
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
