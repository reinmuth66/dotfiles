{
  lib,
  stdenvNoCC,
  fetchurl,
  # タグ固定の flake input (flake = false)。版は、そのタグの Cargo.toml から取る
  src,
}:

let
  zettelistVersion = (lib.importTOML "${src}/Cargo.toml").package.version;
in
stdenvNoCC.mkDerivation {
  pname = "zettelist";
  version = zettelistVersion;

  # ソースからのビルドは重いので、GitHub Release のビルド済みのものを使う。
  # update-zettelist.yaml が、タグと一緒にこの hash を書き換える
  src = fetchurl {
    url = "https://github.com/reinmuth66/zettelist/releases/download/v${zettelistVersion}/zettelist-macos-arm64.tar.gz";
    hash = "sha256-IHbXpOEfQnudxT2dbLoNuRsrAOxtsgpXZGyW3KQw7cQ=";
  };

  sourceRoot = ".";

  # 配布物は実行ファイル 1 つ。修正しない (strip などで署名を壊さない)
  dontFixup = true;

  installPhase = ''
    runHook preInstall
    install -Dm755 -t $out/bin zl
    runHook postInstall
  '';

  meta = {
    description = "Zettelkasten on Omnigraph";
    mainProgram = "zl";
    platforms = [ "aarch64-darwin" ];
  };
}
