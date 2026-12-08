#!/bin/bash

# Catppuccin Macchiato
RED='\033[38;2;237;135;150m'
PEACH='\033[38;2;245;169;127m'
YELLOW='\033[38;2;238;212;159m'
OVERLAY0='\033[38;2;110;115;141m'
RESET='\033[0m'
MAUVE='\033[38;2;198;160;246m'
SKY='\033[38;2;145;215;227m'
GREEN='\033[38;2;166;218;149m'
BLUE='\033[38;2;138;173;244m'

# Catppuccin Macchiato Bold
GREEN_BOLD='\033[1;38;2;166;218;149m'
BLUE_BOLD='\033[1;38;2;138;173;244m'

# 使用率に応じた色を返す関数（コンテキスト用）
get_color() {
  local pct=$1
  local base=${2:-$SKY}
  if [ "$pct" -ge 80 ]; then
    echo "$RED"
  elif [ "$pct" -ge 50 ]; then
    echo "$PEACH"
  else
    echo "$base"
  fi
}

# プログレスバー生成関数
make_progress_bar() {
  local pct=$1
  local width=${2:-10}
  local filled=$((pct * width / 100))
  local bar=""
  for ((i = 0; i < filled; i++)); do bar+="█"; done
  for ((i = filled; i < width; i++)); do bar+="░"; done
  echo "$bar"
}

# セグメントカラー付きデュアルプログレスバー生成関数
# used_pct: 左から塗る（使用率）、time_pct: 右から塗る（回復待ち割合）
# elapsed_pct: 経過時間割合（-1 = 不明、超過色なし）、base: 通常色
make_segmented_bar() {
  local used_pct=$1 time_pct=$2 elapsed_pct=$3 base=$4 width=${5:-10}
  local used_filled=$((used_pct * width / 100))
  local time_filled=$((time_pct * width / 100))
  local elapsed_filled=0
  [ "$elapsed_pct" -ge 0 ] && elapsed_filled=$((elapsed_pct * width / 100))
  local over=0
  [ "$elapsed_pct" -ge 0 ] && over=$((used_pct - elapsed_pct))
  # 精度不足で超過セルが出ない場合、次のセル1つをYELLOWで示す
  local show_next_marker=0
  if [ "$elapsed_pct" -ge 0 ] && [ "$used_filled" -eq "$elapsed_filled" ] && [ "$over" -gt 0 ] && [ "$used_filled" -lt "$width" ]; then
    show_next_marker=1
  fi
  local bar=""
  for ((i = 0; i < width; i++)); do
    local right_idx=$((width - 1 - i))
    local is_used=0 is_time=0
    [ $i -lt $used_filled ] && is_used=1
    [ $right_idx -lt $time_filled ] && is_time=1
    local cell_color="$base"
    if [ $is_used -eq 1 ] && [ "$elapsed_pct" -ge 0 ] && [ $i -ge $elapsed_filled ]; then
      [ "$over" -ge 10 ] && cell_color="$RED" || cell_color="$PEACH"
    elif [ $show_next_marker -eq 1 ] && [ $i -eq $used_filled ]; then
      cell_color="$PEACH"
    fi
    if [ "$cell_color" != "$base" ]; then
      bar+="${cell_color}█${RESET}"
    elif [ $is_used -eq 1 ] && [ $is_time -eq 1 ]; then
      bar+="${base}▓${RESET}"
    elif [ $is_used -eq 1 ]; then
      bar+="${base}█${RESET}"
    elif [ $is_time -eq 1 ]; then
      bar+="${base}▒${RESET}"
    else
      bar+="░"
    fi
  done
  echo "$bar"
}

# カウントダウン表示フォーマット
format_countdown() {
  local secs=$1
  local d=$((secs / 86400))
  local h=$(((secs % 86400) / 3600))
  local m=$(((secs % 3600) / 60))
  if [ $d -gt 0 ]; then
    printf "%dd%02dh" $d $h
  else
    printf "%dh%02dm" $h $m
  fi
}

# レート制限行を組み立てる関数
# 引数: label used_int reset_epoch total_secs base
build_rate_str() {
  local label=$1 used_int=$2 reset_epoch=$3 total_secs=$4 base=$5
  local time_pct=0 elapsed_pct=-1 time_str=""
  if [ -n "$reset_epoch" ]; then
    local now diff
    now=$(date +%s)
    diff=$((reset_epoch - now))
    if [ "$diff" -gt 0 ]; then
      time_pct=$((diff * 100 / total_secs))
      elapsed_pct=$((100 - time_pct))
      time_str="  ${OVERLAY0}▸$(printf " %6s" "$(format_countdown $diff)")${RESET}"
    else
      elapsed_pct=100
    fi
  fi
  local num_color
  [ "$used_int" -ge 90 ] && num_color="$RED" || num_color="$base"
  local bar
  bar=$(make_segmented_bar "$used_int" "$time_pct" "$elapsed_pct" "$base")
  echo "${label} ${bar}${num_color}$(printf "%3d%%" "$used_int")${RESET}${time_str}"
}

# 入力JSON読み取り
input=$(cat)

# herdr の中 (HC_TERMINAL_ID がある) では、描かずに herdr の mod 用の JSON を書き出す
# HC_TERMINAL_ID はファイル名に使うので、決まった形に合うときだけ書く (合わなければ何も書かず、何も出さない)
valid_terminal_id() {
  local LC_ALL=C
  [[ $1 =~ ^[A-Za-z0-9][A-Za-z0-9_-]*$ ]]
}

# 一時ファイルに書いてから mv で置き換える (読む側が書きかけを見ない)
write_atomic() {
  local file=$1 content=$2 tmpf
  tmpf=$(mktemp "$(dirname "$file")/.XXXXXX") || return 1
  if printf '%s\n' "$content" >"$tmpf" && mv -f "$tmpf" "$file"; then
    return 0
  fi
  rm -f "$tmpf"
  return 1
}

if [ -n "${HC_TERMINAL_ID+x}" ]; then
  if valid_terminal_id "$HC_TERMINAL_ID"; then
    data_dir="${HERDR_APP_HOME:-$HOME/.config/herdr-app}/data"
    if mkdir -p "$data_dir/limits" "$data_dir/sessions"; then
      session_json=$(printf '%s' "$input" | jq -c --arg terminal "$HC_TERMINAL_ID" '
        def nonempty: if type == "string" and length > 0 then . else null end;
        ([((.model.display_name | nonempty) // "") | capture(" \\((?<e>minimal|low|medium|high|xhigh|extra high|max)\\)$"; "i").e | ascii_downcase][0]) as $name_effort |
        ((.effort.level | nonempty) // (.model.effort | nonempty) // $name_effort) as $effort |
        (.model.effort | nonempty) as $model_effort | {
        terminal: $terminal,
        session_id: (.session_id // null),
        cwd: (.cwd // null),
        model: (if .model.display_name == null then null
          else (.model.display_name
            | (if $model_effort != null then sub(" \\(" + $model_effort + "\\)$"; ""; "i") else . end)
            | sub(" \\((minimal|low|medium|high|xhigh|extra high|max)\\)$"; ""; "i"))
          end),
        effort: $effort,
        context: (if .context_window.current_usage == null or (.context_window.context_window_size // 0) <= 0 then null else {
          used: ((.context_window.current_usage.input_tokens // 0)
            + (.context_window.current_usage.cache_creation_input_tokens // 0)
            + (.context_window.current_usage.cache_read_input_tokens // 0)),
          size: .context_window.context_window_size
        } end),
        updated_at: (now | floor)
      }' 2>/dev/null)
      if [ -n "$session_json" ]; then
        # 端末の ID は使い回されないので、終わった端末の分は残り続ける。
        # この端末の最初の書き出しのときに、7 日より古い他の端末の分を消す (リンクはたどらず消さない)
        if [ ! -e "$data_dir/sessions/$HC_TERMINAL_ID.json" ]; then
          find "$data_dir/sessions" -maxdepth 1 -type f -name '*.json' -mmin +$((7 * 24 * 60)) -delete 2>/dev/null
        fi
        write_atomic "$data_dir/sessions/$HC_TERMINAL_ID.json" "$session_json"
      fi

      # 5h の窓はリセット後、次に使うまで値が来ない。ほかの窓が来ていれば、5h は使用率 0 で残す。
      # 止まっているセッションも、描き直すたびに最後に受けた古い値を送ってくる。そのため、
      # 書いてある値と窓ごとに比べ、リセットの時刻が後の方、同じ窓 (差が 60 秒以内) なら使用率の大きい方を残す。
      # 書いてある窓のリセットの時刻が過ぎていれば、新しい値をそのまま使う
      if printf '%s' "$input" | jq -e '.quota != null and (.quota | type) == "object"' >/dev/null 2>&1; then
        limits_file="$data_dir/limits/agy.json"
        old_pools=$(jq -c '.pools // {}' "$limits_file" 2>/dev/null) || old_pools='{}'
        [ -n "$old_pools" ] || old_pools='{}'
        limits_json=$(printf '%s' "$input" | jq -c --argjson old "$old_pools" '
          def parse_ts:
            if type == "string" then
              (sub("\\.[0-9]+Z$"; "Z") | try fromdateiso8601 catch null)
            else null end
            | if (. // 0) > 0 then . else null end;
          def pick($o):
            if $o == null or $o.resets_at == null or $o.resets_at <= now then .
            elif .resets_at == null or .resets_at < $o.resets_at - 60 then $o
            elif .resets_at > $o.resets_at + 60 then .
            elif $o.used_percentage > .used_percentage then $o
            else . end;
          def build_pool($buckets; $old_list):
            ($old_list | map({ (.key): . }) | add // {}) as $prev |
            [ $buckets[] | select(.b != null and .b.remaining_fraction != null)
              | {
                  key,
                  used_percentage: ((1 - .b.remaining_fraction) * 100 | if . < 0 then 0 elif . > 100 then 100 else . end),
                  resets_at: (.b.reset_time | parse_ts),
                  duration
                }
              | pick($prev[.key]) ];
          {
            gemini: build_pool([
              { key: "5h", duration: 18000, b: .quota["gemini-5h"] },
              { key: "7d", duration: 604800, b: .quota["gemini-weekly"] }
            ]; $old.gemini // []),
            other: build_pool([
              { key: "5h", duration: 18000, b: .quota["3p-5h"] },
              { key: "7d", duration: 604800, b: .quota["3p-weekly"] }
            ]; $old.other // [])
          }
          | select((.gemini | length) + (.other | length) > 0)
          | { agent: "agy", name: "agy", updated_at: (now | floor), pools: . }
        ' 2>/dev/null)
        [ -n "$limits_json" ] && write_atomic "$limits_file" "$limits_json"
      else
        limits_file="$data_dir/limits/claude-code.json"
        old_windows=$(jq -c '.windows // []' "$limits_file" 2>/dev/null) || old_windows='[]'
        [ -n "$old_windows" ] || old_windows='[]'
        limits_json=$(printf '%s' "$input" | jq -c --argjson old "$old_windows" '
          def pick($o):
            if $o == null or $o.resets_at == null or $o.resets_at <= now then .
            elif .resets_at == null or .resets_at < $o.resets_at - 60 then $o
            elif .resets_at > $o.resets_at + 60 then .
            elif $o.used_percentage > .used_percentage then $o
            else . end;
          ($old | map({ (.key): . }) | add // {}) as $prev |
          [
            { key: "5h", duration: 18000, w: .rate_limits.five_hour },
            { key: "7d", duration: 604800, w: .rate_limits.seven_day }
          ]
          | if any(.[]; .w.used_percentage != null) then . else [] end
          | map(if .w.used_percentage != null then . else .w = { used_percentage: 0 } end
              | { key, used_percentage: .w.used_percentage, resets_at: (.w.resets_at // null), duration }
              | pick($prev[.key]))
          | select(length > 0)
          | { agent: "claude-code", name: "Claude Code", updated_at: (now | floor), windows: . }
        ' 2>/dev/null)
        [ -n "$limits_json" ] && write_atomic "$limits_file" "$limits_json"
      fi
    fi
  fi
  # agy ではカスタム statusLine が組み込みの行を置き換えるため、mode (cycle_mode) だけを右端に出す
  if [ "$(printf '%s' "$input" | jq -r '.product // empty' 2>/dev/null)" = "antigravity" ]; then
    cycle_mode=$(printf '%s' "$input" | jq -r '.cycle_mode // empty' 2>/dev/null)
    if [ -n "$cycle_mode" ]; then
      term_width=$(printf '%s' "$input" | jq -r '.terminal_width // 0' 2>/dev/null)
      case "$cycle_mode" in
      auto) mode_color="$YELLOW" ;;
      plan) mode_color="$BLUE" ;;
      accept-edits) mode_color="$GREEN" ;;
      *) mode_color="$OVERLAY0" ;;
      esac
      pad=0
      if [[ $term_width =~ ^[0-9]+$ ]] && [ "$term_width" -gt "${#cycle_mode}" ]; then
        pad=$((term_width - ${#cycle_mode}))
      fi
      printf '%*s%b%s%b\n' "$pad" "" "$mode_color" "$cycle_mode" "$RESET"
    fi
  fi
  exit 0
fi

# モデル名取得
model=$(echo "$input" | jq -r '.model.display_name // empty')

# CWD取得
cwd=$(echo "$input" | jq -r '.cwd // empty')

# ディレクトリと git 状態（starship のモジュールをそのまま使い、プロンプトと表示を揃える）
# directory モジュールは $PWD を基準にするので cd してから呼ぶ。
# STARSHIP_SHELL を空にして、zsh 用のエスケープ (%{ %}) が混ざらないようにする。
starship_str=""
if [ -n "$cwd" ] && cd "$cwd" 2>/dev/null; then
  for module in directory git_branch git_status; do
    starship_str+=$(STARSHIP_SHELL='' starship module "$module" 2>/dev/null)
  done
fi

# コンテキスト使用率計算 - ベースカラー: 緑 (上限 500K、それ未満のモデルは context_window_size)
ctx_str=""
usage=$(echo "$input" | jq '.context_window.current_usage')
size=$(echo "$input" | jq '.context_window.context_window_size // 0')
if [ "$usage" != "null" ] && [ "$size" -gt 0 ]; then
  current=$(echo "$input" | jq '.context_window.current_usage | (.input_tokens // 0) + (.cache_creation_input_tokens // 0) + (.cache_read_input_tokens // 0)')
  limit=500000
  [ "$size" -lt "$limit" ] && limit=$size
  ctx_pct=$(((current * 100 + limit / 2) / limit))
  [ "$ctx_pct" -gt 100 ] && ctx_pct=100
  ctx_color=$(get_color $ctx_pct "$GREEN")
  ctx_bar=$(make_progress_bar $ctx_pct 10)
  remaining=$((limit - current))
  [ "$remaining" -lt 0 ] && remaining=0
  k_int=$((remaining / 1000))
  k_dec=$(((remaining % 1000) / 100))
  ctx_str="Cx ${ctx_color}${ctx_bar}${RESET}${ctx_color}$(printf "%3d%%" $ctx_pct)${RESET}  ${OVERLAY0}▸$(printf " %6s" "${k_int}.${k_dec}K")${RESET}"
fi

# レート制限（v2.1.80+ rate_limits フィールドから直接取得）
five_hour_str=""
five_hour_pct=$(echo "$input" | jq -r '.rate_limits.five_hour.used_percentage // empty')
if [ -n "$five_hour_pct" ]; then
  five_hour_int=$(printf "%.0f" "$five_hour_pct")
  reset_epoch=$(echo "$input" | jq -r '.rate_limits.five_hour.resets_at // empty')
  five_hour_str=$(build_rate_str "5h" "$five_hour_int" "$reset_epoch" 18000 "$SKY")
fi

seven_day_str=""
seven_day_pct=$(echo "$input" | jq -r '.rate_limits.seven_day.used_percentage // empty')
if [ -n "$seven_day_pct" ]; then
  seven_day_int=$(printf "%.0f" "$seven_day_pct")
  reset_epoch_7d=$(echo "$input" | jq -r '.rate_limits.seven_day.resets_at // empty')
  seven_day_str=$(build_rate_str "7d" "$seven_day_int" "$reset_epoch_7d" 604800 "$MAUVE")
fi

# 出力（starship のディレクトリと git 状態、モデル名、時刻）
line1="${starship_str}${GREEN_BOLD}󱌼 ${model}${RESET} ${BLUE_BOLD}󰥔 $(date +%H:%M)${RESET}"

echo -e "$line1"
[ -n "$ctx_str" ] && echo -e "$ctx_str"
[ -n "$five_hour_str" ] && echo -e "$five_hour_str"
[ -n "$seven_day_str" ] && echo -e "$seven_day_str"
exit 0
