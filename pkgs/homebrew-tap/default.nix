# 公式の cask より古い版に固定するための、自前の Homebrew の tap。
# brew の tap は git のリポジトリでなければならないので、Casks/ を 1 つの commit にまとめる。
# darwin.nix の homebrew.taps が clone_target に file:// でこれを渡す
{
  runCommand,
  gitMinimal,
}:

runCommand "homebrew-tap"
  {
    nativeBuildInputs = [ gitMinimal ];
    GIT_AUTHOR_NAME = "nix";
    GIT_AUTHOR_EMAIL = "nix@localhost";
    GIT_AUTHOR_DATE = "1970-01-01T00:00:00Z";
    GIT_COMMITTER_NAME = "nix";
    GIT_COMMITTER_EMAIL = "nix@localhost";
    GIT_COMMITTER_DATE = "1970-01-01T00:00:00Z";
  }
  ''
    mkdir -p $out
    cp -r ${./Casks} $out/Casks
    chmod -R u+w $out
    cd $out
    git init -q -b main
    git add Casks
    git commit -q -m "pinned casks"
  ''
