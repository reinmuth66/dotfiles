# AGENTS.md

## 概要

nix-darwin + home-manager で macOS (aarch64) の環境を管理する dotfiles リポジトリ。Ubuntu サーバー (x86_64-linux) の home-manager 設定 (`homeConfigurations.ubuntu-server`) も管理する。Nix flake ベース。

- `flake.nix` — エントリポイント。inputs だけを書く
- `flake/` — 出力を定義する flake-parts モジュール。`hosts.nix` が `darwinConfigurations.mac` と `homeConfigurations.ubuntu-server` を定義する (ユーザー名とホームは `flake/user.nix` が環境変数から読むので、評価に `--impure` が要る。リポジトリにユーザー名とホスト名を書かない)。`packages.nix` が自前パッケージ、`formatter.nix` が整形・lint・pre-commit フック、`apps.nix` が `nix run` のアプリを定義する
- `modules/darwin.nix` — nix-darwin 設定 (Homebrew cask 管理など)
- `modules/home.nix` — Mac の home-manager エントリ (パッケージ、全モジュールの import)。`modules/home-linux.nix` はサーバー (`homeConfigurations.ubuntu-server`) のエントリ。両方が `modules/home-common.nix` を import する
- `modules/<tool>.nix` — ツールごとの設定モジュール
- `config/` — `programs.*` で表現できないツールの設定ファイル実体
- `config/design-system/` — デザインシステム「modern」の正本。`project/` がトークン・説明・部品の CSS、`src/` が React の部品、`tools/` が色を法則から計算するスクリプト。claude.ai の Artifact に publish する
- `pkgs/<name>/default.nix` — 自前でビルドするパッケージ。パッチなど関連ファイルも同じディレクトリに置く。単体で使えるものは `flake/packages.nix` に登録し (`nix build .#<name>` でビルドできる)、モジュールからは `inputs.self.packages.${pkgs.stdenv.hostPlatform.system}.<name>` で参照する
- flake の input は `inputs` としてモジュールに渡る。モジュールでは `inputs.<name>` で参照する

`nh darwin switch` (サーバーは `nh home switch`。`modules/nh.nix` の包みが `--impure` を足す) を行うまで実際の環境には反映されない。ただし、そのコマンドはユーザーが実行する。サーバーの `/etc/nix/nix.conf` (gc の `min-free`、CPU の上限) は Nix の外で手で管理している。

node はインストールしていない (入れない)。試験は `nix shell nixpkgs#nodejs -c node --test <ファイル>` で走らせる。

ファイルを編集したら `nix fmt` で整形する (treefmt が `.nix`、`.lua`、シェルスクリプトを整形する)。`nix flake check` が、整形・statix・deadnix・gitleaks を確認する。CI (`check.yaml`) は、それに加えてシステム全体のビルドを確認する。ただし Mac のビルドからは Spotify を外している (dmg の取得元の web.archive.org が 429 を返すと、全部の PR が落ちるため)。`modules/spicetify.nix` を変えたら、手元でビルドして確かめる。

同じ検査は commit 前にも走る。フックは dev shell に入ると `.git/hooks` に入る (direnv を許可してあれば自動、そうでなければ `nix develop`)。

GitHub Actions のアクションは commit SHA で固定し、タグをコメントに書く。Nix は `.github/actions/setup-nix` で入れる。

## 新しいツールを追加する

追加先は、次の順に探して、最初に当てはまるものを使う。

1. nixpkgs に `programs.*` がある — `modules/<tool>.nix` を新規作成し、import は `modules/home-common.nix` (両方) か `modules/home.nix` (Mac だけ)、`modules/home-linux.nix` (サーバーだけ) に追加する
2. nixpkgs にあるが `programs.*` が無い、設定不要な CLI ツール — `home.packages` に追加する。追加先は `modules/home-common.nix` (両方)、`modules/home.nix` (Mac だけ)、`modules/home-linux.nix` (サーバーだけ) のどれか
3. nixpkgs にない GUI アプリ — `modules/darwin.nix` の `homebrew.casks` に追加する
4. 上のどれにも当てはまらない場合は、固定して持つ。
   - nixpkgs にない npm パッケージ: `/add-npm-pkg` スキルを使う (`pkgs/<tool>/` に `importNpmLock` で置く。実例は `czg`)
   - nixpkgs にない外部ツールをリリースタグに固定し、新タグが出たら自動で PR を作りたい: `/add-auto-update-tool` スキルを使う。自動更新のワークフローは、失敗を Issue にする `.github/actions/notify-failure` を呼ぶ
   - `fetchFromGitHub` + `rev` 固定で持つソースを自動更新したい: `flake = false` の input にする (`/add-auto-update-tool` スキルの方式 C)。実例は `catppuccin-bat`、`zeno-zsh`、`pdf-cli`

## 設定ファイルと補足

- 設定ファイルは、`programs.*` で表現できない、または Lua や JSON-with-comments など Nix に変換しにくい場合に、`config/<tool>/` に置く。モジュール内で `xdg.configFile` を宣言する。
- Nix ストアのパスが変わるたびに macOS の権限 (Accessibility など) が外れるなら、`/wrap-app-permission` スキルで `.app` に包む。
- 個人設定のルールは 2 つに分ける。Claude Code と agy の両方に効かせるものは `config/agents/AGENTS.md` (`agy.nix` が `~/.gemini/AGENTS.md` に配る)、Claude Code だけのもの (`peer work` での agy への任せ方、superpowers、`/code-review`) は `config/agents/CLAUDE.md` (`claude.nix` が `~/.claude/CLAUDE.md` に配り、先頭の `@` で `AGENTS.md` を読み込む)。`statusline.sh` は `config/claude/` から `claude.nix` が配る。
- このリポジトリの skill の正本は `.agents/skills/` (agy が読む)。`.claude/skills` はそこへのシンボリックリンクで、Claude Code はこれを通して読む。skill は `.agents/skills/` に足す。
- ルールのフォルダ (`.agents/rules/`、`.claude/rules/`) は使わない。Claude Code は agy の `trigger:` を無視し、agy は `trigger:` の無いファイルを読まず、`trigger: glob` は agy の CLI では効かない。リポジトリのルールは `AGENTS.md` に書く (両方が読む)。
- ユーザー全体の skill は `~/.claude/skills` に置けば、agy も `~/.gemini/config/skills.json` (`agy.nix`) を通して読む。agy に要らないものは、そこの `exclude` に足す。どのプロジェクトでも使う MCP サーバーは `modules/mcp.nix` の `programs.mcp.servers` にだけ書く (両方に入る)。特定のフォルダだけで使うものは、そのフォルダの `.mcp.json` (Claude Code が読む。`.claude/settings.local.json` の `enabledMcpjsonServers` で有効にする) に書き、agy には `.agents/plugins/<名前>/plugin.json` (`{"name":"<名前>"}`) と、`.mcp.json` を指すシンボリックリンク `mcp_config.json` を置く (書き方が同じなので 1 つを共有できる。agy はそのフォルダの中でだけ読む)。

## モジュールの補足

モジュールの一覧は持たない (`ls modules/` で分かる)。コードから分からないことだけを、ここに書く。

- `darwin.nix`: 公式より古い版に固定する cask は、`pkgs/homebrew-tap/Casks/` に古い `.rb` を写し、`reinmuth66/pinned/<名前>` で書く。`.rb` を変えたら switch の前に `brew untap --force reinmuth66/pinned` する (brew は tap を一度しか clone しない)
- `zsh.nix` は zoxide、direnv、fzf を、`git.nix` は delta、lazygit を含む
- `zettelist.nix`: zettelist の変更は、zettelist のリポジトリでタグを push すると `update-zettelist.yaml` が PR にする
- `headroom.nix`: Nix ではビルドせず、`uvx` で起動する。使うときだけ `headroom wrap claude` で起動する
- `marp.nix`: テーマ `modern` は手で書かず、`pkgs/marp-theme/` がデザインシステムから組み立てる
  - 色、文字サイズ、余白、角丸、線の値は `config/design-system/project/tokens.json` にだけ書く。色は OKLCH の法則から `config/design-system/tools/color.py` で計算する (色相を足すときは `meta.colorRule.hue` に足し、`python3 color.py check <tokens.json>` の値を書く)
  - 部品の見た目は `components/bundle.css` にだけ書く。React の部品はその class を付けた HTML を出すだけにする
  - `marp` コマンド (`pkgs/marp/`) をシェルの関数にしない (`timeout` やエージェント越しでは関数を通らず、拡張が効かないまま変換が成功してしまう)
  - 記法や部品を変えたら、`config/marp/README.md`、`config/marp/skill/SKILL.md` (skill `marp-modern`)、`components/<部品>/README.md` を合わせて直す
  - skill `marp-modern` は記法の一覧だけを、例ではなく形 (`<名前>`、`[省ける部分]`) で書く。スライドの作り方は書かない
  - `config/design-system/` を変えたら <https://claude.ai/artifact/LvnvWfqkhouGZxRA2cieud> に publish する。`nix build .#design-system` の `result/project/` をスクラッチパッドにコピーして `root` にする。`index.d.ts` は `contentType: text/plain`。索引 `design-system.json` は直前に読み直して最後に送る
- `claude.nix`
  - 外部のプラグインは、タグ固定の `flake = false` input にし、`home.file.".claude/skills/<名前>".source` でフォルダごと 1 本のリンクにする (`programs.claude-code.plugins` は 1 ファイルずつリンクするので、hooks が拒まれる)。フックが PATH の `node` や `python3` を呼ぶものは、`pkgs/<名前>/` で絶対パスに書き換える
  - superpowers は、プラグインの一覧 (`/plugin`) からではなく、この方法で入れる。`pkgs/superpowers/` が、会話の始めに `using-superpowers` を毎回入れるフックと、その skill を外す
  - `settings.json` は activation で jq マージする。Claude Code が書き込むキーは残り、`hooks` だけは Nix の内容で置き換える
  - `CLAUDE.md`、`statusline.sh`、テーマは `mkOutOfStoreSymlink` なので、編集は switch なしで反映される
- peer (`config/claude/peer/`): agy への委任 (`peer work`) と相談 (`peer ask`)
  - `peer work` の子は sandbox (macOS は `sandbox-exec`、Linux は `claude.nix` の `peer-sandbox` が呼ぶ landrun) の中で承認なしに動く。git の書き込みは `guard.mjs`、`git-hooks/`、前後の HEAD・refs・index の比較で防ぐ。sandbox の動きは Nix のビルドの中では試せない
  - Linux で bwrap を使わないのは、Ubuntu 24.04 の AppArmor の制限でユーザー名前空間を作れないから。landrun (Landlock) は権限が要らない。Landlock は無いパスを許せないので、確認役の報告ファイルが一時フォルダの外にあれば起動前に空で作る
  - agy は hook の答えが無いと deny するので、`guard.mjs` は何も無いとき `{ decision: "allow" }` を返す
  - agy は長いコマンドを背景に回して turn を終え、終わると自分で再開するので、`peer work` は transcript に終わっていない背景のタスクがある間は子を閉じずに次の turn を待つ (実装役は digest に Status: の行が無いときだけ)
  - agy は依頼を受け取る前に一度 idle になり、herdr がそれも turn に数える。`waitChild` は turn が終わっても結果が無ければ `hc get` で子の状態を見て、動いていれば待ち直す
  - 利用者が開く agy と `peer ask` の子は、Auto mode の terminal sandbox を必ず使う (切れない)。`modules/agy.nix` の `permissions.allow` の `read_file(...)` で `/nix` などを読ませる。nix daemon の socket は許せないので、`nix shell` などは一度失敗してから sandbox の外で走り直す
- `herdr-app.nix` (`config/herdr-app/`)
  - mod は自分のフォルダの外を `import` できない。共通の部品は `shared/` の正本を使う mod へ `cp` で写す (`shared/shared.test.js` が一致を確かめる)
  - mod の名前は同梱の mod (`~/.config/herdr-app/installed.json`) と被らないようにする (被ると自分の mod が `<名前>-edited` に退かされる)
  - 隠した mod (`layout.hide`) は描かれないので、自分で `layout.show` できない
  - 窓の中のキーは、`on_key_down` ではなく窓の文脈 (例: `SpacePicker`) で結ぶ (`on_key_down` は先を越される)
  - global のキーは `cmd` を含むか F キーにする (AeroSpace と被らないため)
  - 同梱の mod を写して作り変えるときは、最初の commit で同梱のファイルをそのまま入れ (メッセージに元の mod と herdr の版)、次の commit で各ファイルの先頭に `// 元: herdr-app <版> <元の mod>/<元のファイル>` を足して改造する。herdr を更新したら、元の版の commit と新しい同梱のファイルを `diff` して herdr の変更だけを見て、新しい同梱のファイルを入れた commit の上に改造を当て直す (`pane-header` と `space-picker` の 0.1.20 の元の版は `4978587` の `mods/*-next/`)
  - mod の編集はレイアウトを読み直せば効く (`layout.switch` で移って戻す)。新しい mod やファイルは switch が要る
- `agent-skills.nix`: 取得元は `config/agent-skills/registry/sources/*.nix` で固定し、`nix run .#skills-sources-lock -- --manifest-dir config/agent-skills/registry/sources --lock-file config/agent-skills/registry/sources.lock.json` で更新する。hooks や agents を含むプラグインは skill として配らず、`claude.nix` の方法で置く
