_:

# どのプロジェクトでも使う MCP サーバーだけを、ここに書く。claude.nix と agy.nix が enableMcpIntegration で読み込む。
# 特定のプロジェクトだけで使うもの (solidcraft、blender) は、そのフォルダの .mcp.json に書く (AGENTS.md を参照)
# ブラウザーの操作は MCP ではなく agent-browser (home.nix) で行う
{
  programs.mcp.enable = true;
}
