{ stdenvNoCC, fetchurl }:

let
  version = "1.6.7";
  buildId = "6098544143237120";

  sources = {
    aarch64-darwin = {
      url = "https://storage.googleapis.com/antigravity-public/antigravity-cli/${version}-${buildId}/darwin-arm/cli_mac_arm64.tar.gz";
      hash = "sha512-CavKE1UBOybMenEb0FjFohMY5LoaLync71abs5AeV2CI87zcwwoNaA5DzkGarZ2zNtiSJlgriXkwxXDqaKdYUg==";
    };
    # glibc に動的リンクされた実行ファイル (配布元は musl 版をやめた)。Ubuntu ではそのまま動く
    x86_64-linux = {
      url = "https://storage.googleapis.com/antigravity-public/antigravity-cli/${version}-${buildId}/linux-x64/cli_linux_x64.tar.gz";
      hash = "sha512-LeIVUNjuv5iyHnxbu0MNrezj3GahrgIcqz/uqy/kK3b8Vyn0RvTXFY9kUiUDS3hGXcvbzaS3yrIFAHRN5Y+6aw==";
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
