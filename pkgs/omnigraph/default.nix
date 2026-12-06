{ stdenvNoCC, fetchurl }:

stdenvNoCC.mkDerivation rec {
  pname = "omnigraph";
  version = "0.17.1";

  # ソースからのビルドは重いので、GitHub Release のビルド済みのものを使う
  src = fetchurl {
    url = "https://github.com/ModernRelay/omnigraph/releases/download/v${version}/omnigraph-macos-arm64.tar.gz";
    hash = "sha256-lvb1bIUg37QwMKg9pEfIV4I6m0GbxxALJ0obF08kal8=";
  };

  sourceRoot = ".";

  # 配布物は実行ファイル 3 つ。修正しない (strip などで署名を壊さない)
  dontFixup = true;

  installPhase = ''
    runHook preInstall
    install -Dm755 -t $out/bin omnigraph omnigraph-server omnigraph-azure-admission
    runHook postInstall
  '';

  meta = {
    description = "Omnigraph CLI and server";
    mainProgram = "omnigraph";
    platforms = [ "aarch64-darwin" ];
  };
}
