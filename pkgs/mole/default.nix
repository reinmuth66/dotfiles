{
  lib,
  stdenvNoCC,
  fetchurl,
  # タグ固定の flake input (flake = false)。シェルスクリプトの本体はここから置く
  src,
}:

let
  # 版は本体のスクリプトの VERSION="..." から取る (upstream の package.nix と同じ)
  versionLine = lib.findFirst (lib.hasPrefix "VERSION=") (throw "mole VERSION assignment not found") (
    lib.splitString "\n" (builtins.readFile "${src}/mole")
  );
  moleVersion = builtins.head (builtins.match ''VERSION="([^"]+)"'' versionLine);

  # Go のヘルパー 2 本は、ソースからビルドせず、Release のビルド済みのものを使う。
  # update-mole.yaml が、タグと一緒にこの hash を書き換える
  helpers = fetchurl {
    url = "https://github.com/tw93/Mole/releases/download/V${moleVersion}/binaries-darwin-arm64.tar.gz";
    hash = "sha256-0fHcVUpuUlzs8esPfUG+dVmkuCe3vWmOtNx1jJ01azk=";
  };
in
stdenvNoCC.mkDerivation {
  pname = "mole";
  version = moleVersion;
  inherit src;

  # ソースの Makefile は Go のビルドを走らせるので、ビルドの段を飛ばす
  dontBuild = true;

  # mole は macOS の Bash 3.2 と BSD のツールで動く。shebang を書き換えず、
  # ヘルパーの署名も壊さない (strip などをしない)
  dontFixup = true;

  installPhase = ''
    runHook preInstall
    mkdir -p $out/bin $out/share/mole/bin $out/share/mole/lib

    tar -xzf ${helpers} -C $out/share/mole/bin
    mv $out/share/mole/bin/analyze-darwin-arm64 $out/share/mole/bin/analyze-go
    mv $out/share/mole/bin/status-darwin-arm64 $out/share/mole/bin/status-go

    cp -r bin/*.sh $out/share/mole/bin/
    cp -r lib/* $out/share/mole/lib/
    cp mole mo $out/share/mole/
    chmod +x $out/share/mole/mole $out/share/mole/mo $out/share/mole/bin/*

    # どこから呼ばれても lib と bin を見つけられるよう、SCRIPT_DIR を固定する
    substituteInPlace $out/share/mole/mole \
      --replace-fail 'SCRIPT_DIR="$(dirname "$SCRIPT_PATH")"' "SCRIPT_DIR=\"$out/share/mole\""

    ln -s $out/share/mole/mole $out/bin/mole
    ln -s $out/share/mole/mo $out/bin/mo
    runHook postInstall
  '';

  meta = {
    description = "Deep clean and optimize your Mac";
    homepage = "https://mole.fit";
    license = lib.licenses.gpl3Only;
    platforms = [ "aarch64-darwin" ];
    mainProgram = "mole";
  };
}
