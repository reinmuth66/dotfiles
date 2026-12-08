--- @sync entry
-- 押すたびに [親, 今のフォルダ, プレビュー] の比を次へ回す。先頭は yazi の既定の比
local RATIOS = { { 1, 4, 3 }, { 0, 2, 5 }, { 0, 0, 1 } }

return {
	entry = function(st)
		st.i = (st.i or 1) % #RATIOS + 1
		rt.mgr.ratio = RATIOS[st.i]
		ya.emit("app:resize", {})
	end,
}
