/**
 * Quantumult X 出口 IP 检测脚本（分流版）
 *
 * 用途：不指定策略组/节点，请求完全按照 Quantumult X 当前分流规则执行，
 *      检测出口 IP、国家/地区、城市和运营商，并通过通知显示。
 *      出口国家与上次不同时会特别提醒。
 *
 * 注意：测到的是检测域名在你的分流规则里命中的那条出口。想让它代表
 *      某个策略组，就在 [filter_local] 里把检测域名指过去：
 *        host-suffix, ipinfo.io, 策略组名
 *        host-suffix, ip.sb, 策略组名
 *        host-suffix, ipwho.is, 策略组名
 *      不加则按它们命中的 Proxy / final 等规则走。若某个检测域名被你的
 *      广告/追踪规则 reject，脚本会自动换下一个数据源；全部失败时通知
 *      会列出每个数据源的失败原因。
 *
 * 数据源（依次尝试）：ipinfo.io → api.ip.sb → ipwho.is
 * （不用 ipapi.co：它常出现在广告/追踪 reject 名单里）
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

const SOURCES = [
  {
    name: "ipinfo.io",
    url: "https://ipinfo.io/json",
    normalize: (data) => ({
      ip: data.ip,
      city: data.city,
      country: data.country,
      org: data.org,
    }),
  },
  {
    name: "api.ip.sb",
    url: "https://api.ip.sb/geoip",
    normalize: (data) => ({
      ip: data.ip,
      city: data.city,
      country: data.country_code,
      org: data.asn
        ? `AS${data.asn} ${data.asn_organization || data.organization || ""}`.trim()
        : data.organization,
    }),
  },
  {
    name: "ipwho.is",
    url: "https://ipwho.is/",
    normalize: (data) => {
      if (data.success === false) {
        throw new Error(data.message || "查询失败");
      }
      const conn = data.connection || {};
      return {
        ip: data.ip,
        city: data.city,
        country: data.country_code,
        org: conn.asn ? `AS${conn.asn} ${conn.org || conn.isp || ""}`.trim() : conn.org,
      };
    },
  },
];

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

async function checkExit() {
  const errors = [];
  for (const source of SOURCES) {
    try {
      const data = await fetchJSON(source.url);
      const info = source.normalize(data);
      if (!info.ip || !info.country) {
        throw new Error("返回数据不完整");
      }
      info.source = source.name;
      return info;
    } catch (e) {
      errors.push(`${source.name}: ${e.message || e}`);
      console.log(`[${source.name}] 检测失败: ${e.message || e}`);
    }
  }
  throw new Error(errors.join("\n"));
}

(async () => {
  console.log("出口 IP 检测开始（按分流规则）...");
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
    const subtitle = `${flagEmoji(info.country)} 分流出口 → ${place}${changeNote}`;
    const message = `IP: ${info.ip}\n运营商: ${info.org || "未知"}\n数据源: ${info.source}`;
    console.log(`${title}\n${subtitle}\n${message}`);
    $notify(title, subtitle, message);
  } catch (e) {
    $notify("🌐 出口 IP 检测（分流）", "❌ 检测失败", `${e.message || e}`);
    console.log(`检测失败: ${e.message || e}`);
  }
  $done();
})();
