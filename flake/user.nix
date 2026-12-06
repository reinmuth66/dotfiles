let
  name = builtins.getEnv "USER";
  home = builtins.getEnv "HOME";
in
if name == "" || home == "" then
  throw "USER と HOME を読めない。--impure を付けて評価する"
else if name == "root" then
  throw "root で評価している。sudo の中なら元のユーザーの USER と HOME を渡す"
else
  { inherit name home; }
