// YouTube 字幕翻译: 给 timedtext 请求加 tlang=zh-Hans (Quantumult X script-request-header)
const u = $request.url;
if (/[?&]lang=zh/i.test(u) || /[?&]tlang=/i.test(u) || /[?&]type=list/i.test(u)) {
  $done({});
} else {
  $done({ url: u + (u.includes("?") ? "&" : "?") + "tlang=zh-Hans" });
}
