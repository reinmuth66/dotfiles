# dotfiles

## セットアップ

### 前提条件

SSH キーを GitHub に登録済みであること。

### 手順

```bash
git clone git@github.com:reinmuth66/dotfiles.git ~/dotfiles && ~/dotfiles/scripts/setup.sh
```

スクリプトが以下を順番に実行する:

1. Xcode Command Line Tools
2. Nix
3. Homebrew
4. dotfiles クローン (未クローンの場合)
5. nix-darwin 初回適用
6. GitHub CLI 認証 (`gh auth login`)
7. `~/.gitconfig` 削除 (Nix 管理の git config を有効化)

### セットアップ後の手動設定

| ファイル | 内容 |
|---|---|
| `~/.config/git/config.local` | git のメールアドレス設定（下記参照） |
| `~/.claude/settings.json` | Claude Code の権限・フック設定 |
| `~/.config/gh/hosts.yml` | GitHub CLI の認証情報 |
| リポジトリの secret `CREATE_PR_TOKEN` | 自動更新 PR の作成に使う fine-grained token（下記参照） |

**`~/.config/git/config.local` の作成:**

```
[user]
	email = your-email@example.com
```

**`CREATE_PR_TOKEN` の作成:**

`GITHUB_TOKEN` で作った PR では `check.yaml` が走らないため、自動更新の PR はこのトークンで作る。

1. GitHub の Settings → Developer settings → Fine-grained tokens で、次の内容のトークンを作る
   - Repository access: このリポジトリだけ
   - Permissions: Contents と Pull requests を Read and write
2. リポジトリの Settings → Secrets and variables → Actions に `CREATE_PR_TOKEN` として登録する
3. トークンの期限が切れると自動更新が失敗し、Issue が作られる。そのときは作り直して登録し直す

### Ubuntu サーバー (GPU サーバー) のセットアップ

共有の Ubuntu 24.04 (x86_64、ログインシェルは bash) には、`homeConfigurations.ubuntu-server` を適用する。ログインシェルは変えず、`.bashrc` の最後から zsh に切り替える。評価には `--impure` が要る (`nh home switch` は自動で付ける)。

1. Nix をマルチユーザーで入れる。

   ```bash
   sh <(curl -L https://nixos.org/nix/install) --daemon
   ```

2. `/etc/nix/nix.conf` に次を足して、nix-daemon を再起動する。

   ```
   experimental-features = nix-command flakes
   auto-optimise-store = true
   min-free = 10737418240
   max-free = 21474836480
   max-jobs = 2
   cores = 4
   ```

   ```bash
   sudo systemctl restart nix-daemon
   ```

3. ログアウトしても systemd のユーザーサービス (`nix-gc` のタイマーなど) を動かすため、linger を有効にする。

   ```bash
   sudo loginctl enable-linger $USER
   ```

4. dotfiles を取得する。

   ```bash
   git clone https://github.com/reinmuth66/dotfiles.git ~/dotfiles
   ```

5. 公式のインストーラーで入った uv を消す (Nix の uv と被るため)。

   ```bash
   rm ~/.local/bin/uv ~/.local/bin/uvx ~/.config/uv/uv-receipt.json
   ```

6. git のメールを移す。`~/.gitconfig` の `email` を `~/.config/git/config.local` に `[user]` の `email = ...` として写し、`~/.gitconfig` を退かす。

   ```bash
   mv ~/.gitconfig ~/.gitconfig.bak
   ```

7. 初回の切り替え。以後は `nh home switch` (`-b bak` が要るときは `nh home switch -b bak`)。

   ```bash
   nix run home-manager -- switch --impure --flake ~/dotfiles#ubuntu-server -b bak
   ```

8. `~/.bashrc` の最後に、次の 1 行を足す。

   ```bash
   [ -f "$HOME/dotfiles/config/ubuntu-server/exec-zsh.sh" ] && . "$HOME/dotfiles/config/ubuntu-server/exec-zsh.sh"
   ```

   対話の端末のときだけ zsh に切り替わる (`scp` や `ssh <host> 'cmd'` は bash のまま。zsh の中から起動した bash は切り替えない)。zsh が壊れたときは `NO_ZSH=1` を付けて入る (`ssh -t <host> 'NO_ZSH=1 bash -i'`)。

9. ログインする: `gh auth login`、`claude` を起動してログイン、`agy` を起動してログイン。
10. 確かめる。
    - ssh で入ると zsh になる
    - `ssh <host> 'echo ok'` が通る
    - 既存の `.venv` で `python -c 'import torch'` が通る
    - `systemctl --user list-timers` に `nix-gc` がある
    - herdr.app で `hc machine add <host>` してサーバーの space を開き、zsh、nvim、Claude Code が動く
    - 記録するだけのもの (動かなくても完了を妨げない): Claude Code の状態が herdr に出るか (出なければ #196)、agy の Auto mode が動くか
11. 戻し方: `.bashrc` の 1 行を消す → `home-manager uninstall` → Nix の公式の手順でアンインストールする。

## 日常のワークフロー

### 設定を適用する

```bash
git -C ~/dotfiles add .
nh darwin switch
```

ユーザー名とホームは環境変数から読むため、直接 `nix build` や `nix eval` で構成を評価するときは `--impure` を付ける (`nh darwin switch` は自動で `--impure` を付ける)。

### 整形と検査

```bash
nix fmt          # .nix、.lua、シェルスクリプトを整形する
nix flake check  # 整形、statix、deadnix、gitleaks を確認する
```

commit 前にも同じ検査を走らせるには、一度だけ次を実行する。以後は、このディレクトリに入るたびに direnv がフックを `.git/hooks` に入れる。

```bash
direnv allow ~/dotfiles
```

direnv を使わない場合は、`nix develop` を一度実行する。

### リポジトリを取得して移動する

```bash
ghq get <owner>/<repo>   # ~/ghq/github.com/<owner>/<repo> に取得する
```

`Ctrl-G` で、取得済みのリポジトリを fzf で選んで移動する。

### flake inputs を更新して適用する

GitHub Actions (`.github/workflows/update-flake.yaml`) が毎週月曜に PR を作成する。マージ後に設定を適用する。Renovate は GitHub Actions のバージョン更新だけを担当する。

手動で更新する場合:

```bash
nix flake update ~/dotfiles
git -C ~/dotfiles add .
nh darwin switch
```

### `.DS_Store` の削除

```bash
sudo fd -H -I -t f -g ".DS_Store" / -X rm 2>/dev/null
```

### Homebrew cask を更新する

大半のアプリはアプリ自身が自動更新する。手動で全 cask を更新する場合:

```bash
brew upgrade --cask
```

### 古い Nix ビルドを削除する

nix-darwin の `nix.gc` により、毎週月曜 0:00 に 7 日より古い世代と、参照されなくなったストアパスが自動的に削除される(`modules/darwin.nix`)。ログは `/var/log/nix-gc.log`。

手動で実行する場合:

```bash
sudo nix-collect-garbage --delete-older-than 7d
```

### Google 日本語入力のアイコン復元

アプリの更新で元のアイコンに戻っても、`nh darwin switch` のたびに `modules/darwin.nix` の activation script がモノクロ版を書き戻す。反映されない場合は、ログインし直す。

switch を待たずに手動で戻す場合:

```bash
sudo cp ~/dotfiles/assets/hiragana_mono.tiff "/Library/Input Methods/GoogleJapaneseInput.app/Contents/Resources/hiragana.tiff"
```
