_: {
  programs.gh-dash = {
    enable = true;
    settings = {
      prSections = [
        {
          title = "Open";
          filters = "is:open";
        }
      ];
      issuesSections = [
        {
          title = "Open";
          filters = "is:open";
        }
      ];
      # 起動したリポジトリに絞る
      smartFilteringAtLaunch = true;
      # Catppuccin Macchiato の色。inverted (base) のほかは config/herdr-app/shared/ui.js の PALETTE と同じ値
      theme.colors = {
        text = {
          primary = "#cad3f5";
          secondary = "#a5adcb";
          inverted = "#24273a";
          faint = "#6e738d";
          warning = "#eed49f";
          success = "#a6da95";
          error = "#ed8796";
          actor = "#8aadf4";
        };
        background.selected = "#363a4f";
        border = {
          primary = "#b7bdf8";
          secondary = "#6e738d";
          faint = "#363a4f";
        };
      };
    };
  };
}
