{ stdenvNoCC, fetchurl }:

stdenvNoCC.mkDerivation rec {
  pname = "wtr";
  version = "0.1.0";

  # ソースからのビルドは重いので、GitHub Release のビルド済みのものを使う
  src = fetchurl {
    url = "https://github.com/reinmuth66/wtr/releases/download/v${version}/wtr-macos-arm64.tar.gz";
    hash = "sha256-4jSeBNMl2w8rFPg5yUCTUeFfdU6ixWrQe5yT0Zv3MGM=";
  };

  sourceRoot = ".";

  # 配布物は実行ファイル 1 つ。修正しない (strip などで署名を壊さない)
  dontFixup = true;

  installPhase = ''
    runHook preInstall
    install -Dm755 -t $out/bin wtr
    runHook postInstall
  '';

  meta = {
    description = "File viewer driven by the herdr tree mod";
    mainProgram = "wtr";
    platforms = [ "aarch64-darwin" ];
  };
}
