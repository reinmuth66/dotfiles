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

ファイルを編集したら `nix fmt` で整形する (treefmt が `.nix`、`.lua`、シェルスクリプトを整形する)。`nix flake check` が、整形・statix・deadnix・gitleaks を確認する。CI (`check.yaml`) は、それに加えてシステム全体のビルドを確認する。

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

- `darwin.nix`: 公式より古い版に固定する cask は、`pkgs/homebrew-tap/Casks/` に homebrew-cask の古い版の `.rb` を写し、`homebrew.casks` に `reinmuth66/pinned/<名前>` で書く (今は `karabiner-elements` の 16.3.0)。brew は tap を一度しか clone しないので、`.rb` を変えたら switch の前に `brew untap --force reinmuth66/pinned` する。固定を外すときは、`.rb` を消して名前を公式のものに戻す
- `zsh.nix`: zsh のほかに、zoxide、direnv、fzf の設定も含む
- `git.nix`: git のほかに、delta と lazygit の設定も含む
- `spicetify.nix`: Spotify と spicetify-cli は nixpkgs-spotify の rev で固定し、`update-spotify.yaml` が、猶予期間・互換性・ビルドを確認してから PR で更新する
- `cavaviz.nix`: Spotify ポップアップの背景と棒グラフを描くサウンドビジュアライザ。`pkgs/cavaviz/` の CavaViz.app と、cava の設定とシェーダーからなる
- `mole.nix`: シェルスクリプトの本体はタグ固定の `flake = false` の input から、Go のヘルパー 2 本は Release のビルド済みのものを `pkgs/mole/` が取る (ソースからビルドしない)。`update-mole.yaml` が新しいリリースで、タグとヘルパーの hash を書き換えて PR を作る
- `zettelist.nix`: `zl` は reinmuth66/zettelist の Release のビルド済みのものを `pkgs/zettelist/` が取り、omnigraph-server の起動に使う schema は、同じタグの `flake = false` の input から取る。zettelist の変更は、zettelist のリポジトリで版を上げてタグを push すると、`update-zettelist.yaml` が PR にする。omnigraph は `pkgs/omnigraph/` (Release のビルド済み、`update-omnigraph.yaml`)
- `headroom.nix`: PyPI の `headroom-ai` を、`pkgs/headroom/` で版を固定して `uvx` で起動する (Nix ではビルドしない。初回の実行時に依存を取る)。`update-headroom.yaml` が PyPI の新しい版で PR を作る。使うときだけ `headroom wrap claude` で起動する
- `marp.nix`: テーマ `modern` は手で書かず、`pkgs/marp-theme/` がデザインシステムから組み立てる (`nix build .#marp-theme` で確認できる)
  - 連結の順は、`tokens.json` から作る変数、`components/bundle.css` (部品)、`config/marp/layout.css` (marp 固有のレイアウト)
  - 色、文字サイズ、余白、角丸、線の値は `config/design-system/project/tokens.json` にだけ書く。CSS では変数で指す。色の直書きは `nix flake check` (`checks.marp-theme`) が止める
  - 色は OKLCH の法則から計算した 16 進の値。法則は `tokens.json` の `meta` と `README.md` にある。計算は `config/design-system/tools/color.py` が行う (`python3 color.py ladder <色相の角度>` で 7 段の値が出る)。色相を足すときは、`meta.colorRule.hue` に名前と角度を足し、`python3 color.py check <tokens.json>` が出す値を書く。`nix flake check` (`checks.design-system-colors`) が、全ての色が法則どおりかを確かめる
  - 部品 (目次、card、box、配置、図) の見た目は `components/bundle.css` に 1 か所だけ書く。React の部品 (`config/design-system/src/index.jsx`) は、その class を付けた HTML を出すだけにする
  - marp では、エンジンの拡張 (`config/marp/engine/`、`pkgs/marp-engine/` がまとめて `~/.config/marp/engine/` に配る) が、`:::` の記法、章の番号とフッターの自動反映、図の線を足す。外部のパッケージは使わない。図の線を描く `config/design-system/src/connector.js` は、拡張と React の部品が共有する
  - `marp` コマンドは marp-cli を包んだもの (`pkgs/marp/`)。`~/.marprc.yml` を必ず読み、端末以外から呼ばれたときは標準入力を待たない。シェルの関数にしない (`timeout` やエージェント越しでは関数を通らず、拡張が効かないまま変換が成功してしまう)
  - 書き方の説明は `config/marp/README.md`。記法や部品を変えたら、この README、`config/marp/skill/SKILL.md` (AI エージェント用の skill `marp-modern`。`~/.claude/skills/marp-modern/` に配る)、デザインシステムの `components/<部品>/README.md` を合わせて直す
  - skill `marp-modern` は、テーマと拡張の記法の一覧だけを書く。それ 1 つで足りるようにし、書き方は例ではなく形 (`<名前>` や `[省ける部分]`) で示し、「する」ことだけを書く。スライドの作り方 (構成、文章、枚数) は書かない (別の skill にする。Issue #74)。試験は `config/marp/skill/evals/` にある
  - 拡張と線の試験は `node --test` で書き、`nix flake check` (`checks.marp-engine`) が走らせる。`checks.design-system` は、React の部品をまとめた `bundle.js` を確かめる
  - デザインシステムは <https://claude.ai/artifact/LvnvWfqkhouGZxRA2cieud> にある。`config/design-system/` を変えたら publish する。`bundle.js` はリポジトリに置かないので、`nix build .#design-system` の結果 (`result/project/`) をスクラッチパッドにコピーし、それを `root` にして Artifact ツールで同じ URL に送る。`index.d.ts` は `contentType: text/plain` を付ける。索引 `design-system.json` は、直前に読み直してから最後に送る
- `czg.nix`: conventional commit の TUI。`importNpmLock` で `pkgs/czg/` から作る
- `claude.nix`: Claude Code 本体は `nix-claude-code` input の overlay (`darwin.nix`) で入れる。`update-claude-code.yaml` が、この input だけを毎日更新して PR を作る。MCP サーバーは `mcp.nix` から `enableMcpIntegration` で入る
  - 外部のプラグインは、タグ固定の `flake = false` input にし、`home.file.".claude/skills/<名前>".source` でフォルダ全体を 1 本のリンクにして置く (個人のプラグインとして読まれ、hooks も効く)。`programs.claude-code.plugins` は中身を 1 つずつリンクするので、Claude Code が hooks を「プラグインの外」と見なして拒む。フックが PATH の `node` や `python3` を呼ぶものは、`pkgs/<名前>/` で絶対パスに書き換える。外すときは、flake input (`nix flake lock` で lock からも消える)、`flake/packages.nix`、`pkgs/<名前>/`、`home.file` の行、`update-<名前>.yaml` を消す
  - `settings.json` は丸ごと置き換えず、activation で jq マージする。Nix に書いたキーが勝ち、`enabledPlugins` や `permissions.allow` など Claude Code が書き込むものは残る。`hooks` だけは Nix の内容で置き換える
  - agy への実装と確認の委任は、親が Bash の背景実行で `peer work <依頼ファイル>` (`config/claude/peer/work.mjs`) を呼ぶ。Claude Code のサブエージェントや mod は使わない。`peer work` は委任の行を確かめ、子の端末の対話の agy に渡し、前後の git を比べて DIGEST/META を返し、子を閉じる。子は `sandbox-exec` (書き込みを作業ディレクトリなどに絞る) の中で、`--dangerously-skip-permissions` と、作業ディレクトリを信頼済みにする `--settings` を付けて起動し、承認待ちをさせない。待ち時間の上限は無い。相談の `peer ask` の子はこの形にしない。子は herdr のラベル (`herdr.space`、`herdr.tab`) を付けずに `hc run` で起動するので、pane もタブも持たず、親のタブに属するサブエージェントになる (エージェントの一覧から `terminal.peek` で見る)。peer は `peer.mjs` (`peer ask` と CLI の入口)、`work.mjs` (`peer work`)、`stop.mjs` (Stop hook)、`guard.mjs` (PreToolUse hook。子では承認を求めず deny にする)、`logic.mjs` と `work-logic.mjs` (判断) からなり、hook は `modules/claude.nix` と `modules/agy.nix` が両方に配る (agy は guard の答えが無いと deny になるため、何も無いとき `{ decision: "allow" }` を返す)。agy の Auto mode は terminal sandbox を必ず使い (`enableTerminalSandbox: false` は効かない)、`modules/agy.nix` の `permissions.allow` の `read_file(...)` で `/nix`、`/etc/profiles`、`/run/current-system`、`~/.config/git`、`~/.config/nix` を読ませてシェル、git、nix を動かす (nix daemon の socket は許せないため、`nix shell` などは一度失敗してから sandbox の外で走り直す)。(この段落の Auto mode と sandbox の話は、利用者が開く agy と `peer ask` の子のもの。`peer work` の子は上の sandbox-exec の形で動く。) git の書き込みと作業ディレクトリ外への書き込みは `guard.mjs` が止め、さらに `peer work` は `GIT_CONFIG_*` で `core.hooksPath` (`config/claude/peer/git-hooks/`) と空の `pushInsteadOf` を渡し、前後の HEAD、refs、index の比較で気づく。判断の部分は `config/claude/peer/logic.mjs` と `work-logic.mjs` にあり、`checks.claude-scripts` が試す。sandbox-exec の実際の動きは Nix のビルドの中では試せない
  - `CLAUDE.md`、`statusline.sh`、テーマ (`config/claude/themes/`、`~/.claude/themes/` に置き、`settings.theme` の `custom:<名前>` で選ぶ) は `mkOutOfStoreSymlink` で dotfiles を直接指すので、編集は switch なしで反映される
- `herdr-app.nix`: herdr アプリの設定と自前の mod (`config/herdr-app/`)
  - mod は自分のフォルダの外を `import` できない。共通の部品は `config/herdr-app/shared/` の正本を、使う mod のフォルダへ `cp` で同じ中身に写す。`shared/shared.test.js` が一致を確かめる
  - Claude Code から mod へは `~/.config/herdr-app/data/` で渡す。`config/claude/statusline.sh` が `limits/` と `sessions/` を書き、mod が `watchJsonDir` で読む。herdr の外 (`HC_TERMINAL_ID` がない) では何も書かない。Claude Code の Task のサブエージェントは入力欄の下に Claude Code が出すので、`agent-list` に出す子は、エージェントが `hc run` で起動した端末だけにする。peer の子 (名前が `agy-` か `claude-` で始まる) は、状態の報告を始めて子のエージェントの行になるまで出さない
  - space の名前は、herdr の `name` (名前を付けていない space は、最初の端末の今の場所で変わる) ではなく、`shared/ui.js` の `spaceLabel` で space のフォルダから決める
  - usage mod は `statusline.sh` が書く `limits/claude-code.json` と `limits/agy.json` を読む。agy は Gemini と、Claude と GPT の 2 つの枠を持ち、Gemini の 5h か 7d が尽きたら、Claude と GPT の枠を青い Claude のマークで描く
  - ファイルの表示は wtr (`pkgs/wtr/` が reinmuth66/wtr の Release のビルド済みのものを取る。wtr の変更は、wtr のリポジトリで版を上げてタグを push すると、`update-wtr.yaml` が PR にする) が受け持つ。普通の pane で `herdr-wtr` (`wtr --state ~/.config/herdr-app/data/wtr/state.json`) を起動する。tree の mod は、選んだ行を `{tab, file}` の形でその `state.json` に書き、wtr が見張って表示を切り替える。nvim などで開くのも wtr の中で行う。tree のファイルの Enter (nvim) と `O` (専用のビューア) は、`state.json` に開く依頼 `open: {how, id}` を足して書く (wtr の pane があるときだけ。wtr は端末の前面のプロセス名 `wtr` で見分ける)。wtr は同じフォルダの `status.json` に結果を書き、tree はそれを見て、`started` で wtr の pane へ、`ended` で (focus がまだ wtr にあれば) tree へ、`browsed` で terminal-browser の pane へ focus を移す。テキスト以外 (画像、PDF、Office など) は、wtr が macOS の `open` に渡す。`herdr-wtr` は `--terminal-browser herdr-terminal-browser` を渡し、HTML を herdr の中の terminal-browser に開かせる。レイアウトの枠に端末を埋め込まない (中のターミナルが終わると、herdr が枠を落として `workbench.json` を保存し直し、dotfiles を書き換える)
  - terminal-browser も普通の pane で起動する。herdr の中では `terminal-browser ls` と `action` が引き継いだ Ghostty の変数を見て失敗する (terminal-browser の herdr 用の判定は別の製品向け) ので、wtr には環境変数を外す包み `herdr-terminal-browser` を渡す。エージェントのブラウザーの操作は terminal-browser を通さず、agent-browser (nixpkgs) が headless で起動する専用の Chrome で行う (wtr のタブと取り合わないため)
  - mod の名前は、herdr の同梱の mod (`~/.config/herdr-app/installed.json` にある `agents`、`spaces`、`files`、`tabs` など) と被らないようにする。被ると herdr は同梱の方を残し、自分の mod を `<名前>-edited` に退かす
  - エージェントがいないときは、`space-list` の mod がエージェントの枠 (`agents`) を `layout.hide` で隠し、現れたら `layout.show` で戻す (隠した mod は描かれないので、`agent-list` 自身では戻せない)
  - 帯の space の枠 (`space-list` の mod) とエージェントの状態の枠 (`agent-list` の mod) は focus を受けない。移動は global のキーから `space-list.<命令>` (tab と space、並べ替え) と `agent-list.<命令>` (エージェント、見出し、状態ごとに一番古いものへ飛ぶ `jump-<状態>`。子のエージェントは飛ばす) で受ける。親のまとまりは、親と子孫のうち一番急ぐ状態 (Waiting、Done、Working、Idle の順) で決める
  - `space-picker` mod: `cmd-n` で開く、space を作る窓 (`cmd-p` と同じく上に出し、周りを暗くしない)。候補は space の履歴 (`data/space-picker/history.json`、コンピューターごと) だけ。`/` か `~` で始まる入力はフォルダを 1 段ずつたどる。先頭の `名前:` で別のコンピューター。候補の末尾の `Add a machine...` は herdr 同梱の `machine-add` の窓を開き、ssh の Host をつなぐ (接続の処理は同梱の mod に任せる)。Tab は選んだ候補で入力欄を埋め、Enter は選んだ候補 (無ければ入力欄) のフォルダを開く。Tab は窓の文脈 `SpacePicker` で自前の action に結ぶ (`on_key_down` では入力欄や窓の action に先を越される)。tree の一番上は space のフォルダ (git の中ならリポジトリ) で、枠の cd では動かない
  - `keys.json` の global のキーは、`cmd` を含むか F キーにする (AeroSpace は `cmd` を含まないキーだけを使うので被らない)。`keys.test.js` が確かめる
  - mod のフォルダは dotfiles への out-of-store のリンク。中のファイルの編集はレイアウトを読み直せば効く (`layout.switch` で別のレイアウトへ移ってから戻す)。新しい mod や新しくリンクするファイルは switch が要る
- `agent-skills.nix`: ユーザー全体の skill を agent-skills-nix で `~/.claude/skills` に配る。取得元は flake input ではなく `config/agent-skills/registry/sources/*.nix` で固定し、`nix run .#skills-sources-lock -- --manifest-dir config/agent-skills/registry/sources --lock-file config/agent-skills/registry/sources.lock.json` で更新する (`update-agent-skills.yaml` が週次で実行)。hooks や agents を含むプラグインは skill として配らず、`claude.nix` の方法で置く (superpowers など、前から `/plugin` で入れているものはそのまま)
