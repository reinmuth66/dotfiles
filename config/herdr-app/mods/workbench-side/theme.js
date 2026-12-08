// herdr 同梱の theme() と同じキーを、Catppuccin Macchiato (ui.js の PALETTE) で返す。
import { PALETTE } from "./ui.js";

export function wbTheme() {
  return {
    foreground: PALETTE.text,
    muted: PALETTE.subtext0,
    dim: PALETTE.overlay0,
    hover: PALETTE.surface0,
    selected: PALETTE.surface1,
    accent: PALETTE.blue,
    chrome: PALETTE.crust,
    background: PALETTE.crust,
    popover: PALETTE.crust,
    blocked: PALETTE.peach,
    done: PALETTE.green,
    working: PALETTE.blue,
    idle: PALETTE.overlay0,
    unknown: PALETTE.overlay0,
    ansi1: PALETTE.red,
    ansi2: PALETTE.green,
    ansi3: PALETTE.yellow,
    ansi4: PALETTE.blue,
    ansi5: PALETTE.pink,
    ansi6: PALETTE.teal,
    input: PALETTE.surface2,
    raised: PALETTE.surface0,
    border: PALETTE.surface1,
  };
}
