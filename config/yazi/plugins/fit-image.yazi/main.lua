-- 画像を枠に合わせて大きくも小さくも描く (Zed や VS Code のプレビューと同じ)。
-- 同梱の magick は max_width と max_height を超えるときだけ縮めるので、小さい画像は小さいまま描かれる。
-- ここでは上限の大きさまで引き伸ばした版をキャッシュに作り、描くときに yazi が枠へ縮める
local magick = require("magick")

local M = {}

-- 描く処理は同梱のものを使う (中で self:preload を呼ぶので、下の preload が使われる)
function M:peek(job)
	return magick.peek(self, job)
end

function M:seek() end

function M:preload(job)
	local cache = ya.file_cache(job)
	if not cache or fs.cha(cache) then
		return true
	end

	-- 大きさに `>` を付けないので、上限より小さい画像は引き伸ばされる
	local size = string.format("%dx%d", rt.preview.max_width, rt.preview.max_height)
	local status, err = magick
		.with_limit()
		:arg({ "-define", "filename:literal=true", "-define", "image:frames=0", tostring(job.file.path) })
		:arg({ "-auto-orient", "-strip", "-filter", "lanczos", "-resize", size })
		:arg({ "-quality", rt.preview.image_quality })
		:arg(string.format("WEBP:%s", cache))
		:status()
	if not status then
		return true, Err("Failed to start `magick`, error: %s", err)
	elseif not status.success then
		return false, Err("`magick` exited with error code: %s", status.code)
	end
	return true
end

function M:spot(job)
	require("image"):spot(job)
end

return M
