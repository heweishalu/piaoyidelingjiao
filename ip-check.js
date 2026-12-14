/**
 * Quantumult X 出口 IP 检测脚本（分流版）
 *
 * 用途：不指定策略组/节点，请求完全按照 Quantumult X 当前分流规则执行，
 *      检测 ipinfo.io 这个域名实际命中的出口 IP、国家/地区、城市和运营商，
 *      并通过通知显示。出口国家与上次不同时会特别提醒。
 *
 * 注意：测到的是检测域名（ipinfo.io，失败时 ipapi.co）在你的分流规则里
 *      命中的那条出口。想让它代表某个策略组，就在 [filter_local] 里加：
 *        host-suffix, ipinfo.io, 策略组名
 *        host-suffix, ipapi.co, 策略组名
 *      不加则按它命中的 Proxy / final 等规则走。
 *
 * 数据源：ipinfo.io（失败时自动切换 ipapi.co）
 *
 * 配置示例（放在配置文件的 [task_local] 段）：
 *
 *   # 每天早上 9 点自动检测，也可随时在「工具 & 分析 → HTTP 请求」里
 *   # 点一下手动运行
 *   0 9 * * * https://raw.githubusercontent.com/heweishalu/piaoyidelingjiao/main/ip-check.js, tag=出口IP检测, enabled=true
 */

const COUNTRY_NAMES = {
  JP: "日本", HK: "香港", TW: "台湾", SG: "新加坡", US: "美国",
  CA: "加拿大", KR: "韩国", CN: "中国大陆", GB: "英国", DE: "德国",
  FR: "法国", NL: "荷兰", AU: "澳大利亚", IN: "印度", TH: "泰国",
  VN: "越南", MY: "马来西亚", PH: "菲律宾", ID: "印度尼西亚",
  RU: "俄罗斯", TR: "土耳其", BR: "巴西", MX: "墨西哥",
};

function flagEmoji(countryCode) {
  if (!countryCode || countryCode.length !== 2) return "🌐";
  return countryCode
    .toUpperCase()
    .split("")
    .map((c) => String.fromCodePoint(0x1f1e6 + c.charCodeAt(0) - 65))
    .join("");
}

function fetchJSON(url) {
  // 不带 opts.policy：请求按 Quantumult X 当前分流规则执行
  const request = { url: url, headers: { "User-Agent": "QuantumultX-IP-Check" } };
  return $task.fetch(request).then(
    (response) => {
      if (response.statusCode !== 200) {
        throw new Error("HTTP " + response.statusCode);
      }
      return JSON.parse(response.body);
    },
    (reason) => {
      throw new Error((reason && reason.error) || "请求失败");
    }
  );
}

function checkExit() {
  return fetchJSON("https://ipinfo.io/json")
    .then((data) => ({
      ip: data.ip,
      city: data.city,
      region: data.region,
      country: data.country,
      org: data.org,
      timezone: data.timezone,
    }))
    .catch(() =>
      fetchJSON("https://ipapi.co/json/").then((data) => ({
        ip: data.ip,
        city: data.city,
        region: data.region,
        country: data.country_code,
        org: data.org,
        timezone: data.timezone,
      }))
    );
}

(async () => {
  try {
    const info = await checkExit();
    const countryName = COUNTRY_NAMES[info.country] || info.country || "未知";
    const place = [countryName, info.city].filter(Boolean).join(" · ");

    // 与上次结果对比，国家变化时提醒
    const prefKey = "ip-check-last-routing";
    const lastCountry = $prefs.valueForKey(prefKey);
    let changeNote = "";
    let warning = "";
    if (lastCountry && info.country && lastCountry !== info.country) {
      const lastName = COUNTRY_NAMES[lastCountry] || lastCountry;
      changeNote = ` ⚠️ 已变化（${lastName} → ${countryName}）`;
      warning = "出口国家变了";
    }
    if (info.country) {
      $prefs.setValueForKey(info.country, prefKey);
    }

    const title = warning ? `⚠️ 出口 IP 检测（分流）：${warning}` : "🌐 出口 IP 检测（分流）";
    const message =
      `${flagEmoji(info.country)} 分流出口 → ${place}${changeNote}\n` +
      `IP: ${info.ip}\n运营商: ${info.org || "未知"}`;
    $notify(title, "", message);
  } catch (e) {
    $notify("🌐 出口 IP 检测（分流）", "", `❌ 检测失败（${e.message || e}）`);
    console.log(`检测失败: ${e.message || e}`);
  }
  $done();
})();
