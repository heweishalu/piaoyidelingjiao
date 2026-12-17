// Spotify 配置接口请求头清理 (Quantumult X script-request-header)
// 删除 If-None-Match 条件头, 避免服务器回 304 让 App 继续用未打补丁的缓存配置。
// 2026-12-17 配合 spotify-adblock.conf 使用, 对应原 Spotify.sgmodule (Loon) 的 header-del 规则。
const headers = $request.headers || {};
for (const k of Object.keys(headers)) {
  if (k.toLowerCase() === "if-none-match") delete headers[k];
}
$done({ headers });
