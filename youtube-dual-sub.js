// 调试版: 无条件给每句字幕加标记, 验证脚本是否执行
const body = $response.body;
try {
  if (body.includes("<p ")) {
    $done({ body: body.replace(/(<p\s[^>]*>)/g, "$1【脚本已运行】\n") });
  } else {
    $done({});
  }
} catch (e) { $done({}); }
