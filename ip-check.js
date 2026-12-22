/**
 * Quantumult X 出口 IP 检测脚本（v6，含纯净度/原生/机房判定
 * + 热门平台场景结论，扣分原因为中文）
 *
 * 用途：检测出口 IP、国家/地区、城市和运营商，并通过通知显示。
 *      出口国家与上次不同时会特别提醒。
 *      不带参数：请求按照 Quantumult X 当前分流规则执行。
 *      带 #节点名 或 #策略组名：强制走该节点/组检测，可测未启用节点，
 *      例：ip-check.js#日本-流媒体06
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
 * 纯净度/类型：拿到出口 IP 后再查 ipnet.coffee（类型、原生/广播、纯净度
 * 评分、黑名单），并用 ip-api.com 的 hosting/proxy/mobile 标记交叉验证；
 * 这一步失败不影响出口检测结果。注意这会把出口 IP 发给这两个查询服务。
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

// $argument 传节点名或策略组名时，强制走该节点/组检测（测未启用节点用）；
// 不传则按当前分流规则执行。用法: ip-check.js#日本-流媒体06
const POLICY = (typeof $argument === "string" && $argument.trim()) ? $argument.trim() : null;
function fetchJSON(url) {
  const request = { url: url, headers: { "User-Agent": "QuantumultX-IP-Check" } };
  if (POLICY) request.opts = { policy: POLICY };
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

const FACTOR_NAMES = {
  proxy: "代理/VPN标记",
  vpn: "VPN标记",
  hosting: "机房IP",
  datacenter: "机房IP",
  dnsbl: "黑名单命中",
  blacklist: "黑名单命中",
  tor: "Tor节点",
  abuser: "滥用记录",
  leased: "租赁IP段",
  broadcast: "广播IP",
  ptr_other: "反向DNS无明确特征",
  ptr_missing: "无反向DNS",
  cn_owned: "中资背景",
};

const TYPE_NAMES = {
  datacenter: "机房 IP",
  hosting: "机房 IP",
  residential: "住宅 IP",
  mobile: "移动网络 IP",
  vpn: "VPN IP",
  proxy: "代理 IP",
  business: "企业 IP",
  isp: "ISP IP",
  tor: "Tor 出口 IP",
  unknown: "未知类型",
};

const VERDICT_NAMES = {
  ok: "✅ 没发现明显问题",
  risky: "⚠️ 有风险信号",
  blocked: "⛔ 不能用",
};

const REASON_NAMES = {
  REGION_UNSUPPORTED: "出口地区不受支持",
  TOR_EXIT: "Tor 出口",
  DATACENTER_IP: "机房 IP",
  BLACKLISTED: "命中黑名单",
  PROXY_DETECTED: "确认是代理",
  PROXY_SUSPECTED: "疑似代理",
  VPN_DETECTED: "VPN 网段",
  MARKET_MISMATCH: "出口与目标市场不一致",
  TIMEZONE_MISMATCH: "时区与 IP 不一致",
  LANGUAGE_MISMATCH: "语言与 IP 地区不一致",
  CN_OWNED: "海外出口但中资背景",
};

// 分档与 ipnet.coffee 官方一致：90+ 极度纯净 / 75+ 纯净 / 60+ 一般 /
// 40+ 较差 / 40 以下高危。长期挂登录账号建议 85 分以上。
function purityGrade(score) {
  if (score >= 90) return "极度纯净";
  if (score >= 75) return "纯净";
  if (score >= 60) return "一般";
  if (score >= 40) return "较差";
  return "高危";
}

// 查询 IP 类型（原生/机房/住宅）、纯净度评分；失败返回 null，不影响主检测
async function checkQuality(ip, exitCountry) {
  let quality = null;
  const qualityErrors = [];

  try {
    // locale=zh 让扣分原因为中文；scenarios=all 附带 ipnet 支持的全部
    // 热门平台场景结论：Meta（Facebook/Instagram/WhatsApp）、TikTok、
    // Claude、ChatGPT、Grok/X、Antigravity(Google)。不带 market，
    // 只判地区/机房/黑名单等，不判出口与目标市场是否一致。
    const data = await fetchJSON(
      `https://ipnet.coffee/api/v1/ip/${encodeURIComponent(ip)}?scenarios=all&locale=zh`
    );
    const registry = data.registry || {};
    const deductions = (data.factors || [])
      .filter((f) => f.points < 0)
      .map((f) => `${FACTOR_NAMES[f.code] || f.label || f.code}${f.points}`)
      .join("、");
    quality = {
      type: TYPE_NAMES[data.type] || data.type || "未知",
      native: registry.native,
      registryCountry: registry.country,
      leased: registry.leased,
      score: typeof data.score === "number" ? data.score : null,
      deductions: deductions,
      blacklist: data.blacklist
        ? `${data.blacklist.listed}/${data.blacklist.checked}`
        : null,
      flags: data.flags || {},
      scenarios: data.scenarios || null,
    };
  } catch (e) {
    qualityErrors.push(`ipnet.coffee: ${e.message || e}`);
    console.log(`[ipnet.coffee] 纯净度查询失败: ${e.message || e}`);
  }

  // ip-api.com 交叉验证 hosting/proxy/mobile 标记
  try {
    const data = await fetchJSON(
      `http://ip-api.com/json/${encodeURIComponent(ip)}?fields=status,proxy,hosting,mobile`
    );
    if (data.status === "success") {
      if (!quality) {
        // ipnet 失败时用 ip-api 标记估算类型
        quality = {
          type: data.hosting ? "机房 IP" : data.mobile ? "移动网络 IP" : "疑似住宅/ISP IP",
          native: null,
          registryCountry: null,
          leased: null,
          score: null,
          deductions: "",
          blacklist: null,
          flags: {},
          scenarios: null,
        };
      }
      quality.crossCheck = `hosting=${data.hosting} proxy=${data.proxy} mobile=${data.mobile}`;
      quality.crossHosting = data.hosting;
    }
  } catch (e) {
    qualityErrors.push(`ip-api.com: ${e.message || e}`);
    console.log(`[ip-api.com] 交叉验证失败: ${e.message || e}`);
  }

  if (!quality) {
    // 把失败原因直接写进结果，省得再去翻日志猜是不是被规则 reject
    return `类型/纯净度: 查询失败（${qualityErrors.join("；") || "未知原因"}）`;
  }

  const lines = [];
  lines.push(`类型: ${quality.type}`);
  if (quality.native === true) {
    lines.push(`原生: 原生 IP（注册地 ${quality.registryCountry || exitCountry}，与出口一致）`);
  } else if (quality.native === false) {
    lines.push(
      `原生: 广播 IP（注册地 ${quality.registryCountry || "未知"}，出口 ${exitCountry}）`
    );
  }
  if (quality.leased) {
    lines.push("IP段: 租赁 IP 段");
  }
  if (quality.score !== null) {
    let line = `纯净度: ${quality.score}/100（${purityGrade(quality.score)}）`;
    if (quality.deductions) line += ` 扣分: ${quality.deductions}`;
    lines.push(line);
  }
  if (quality.blacklist) {
    lines.push(`黑名单: ${quality.blacklist} 命中`);
  }
  if (quality.scenarios) {
    const scenarioLabels = {
      meta: "Meta(Facebook/Instagram/WhatsApp)",
      tiktok: "TikTok",
      claude: "Claude",
      gpt: "ChatGPT",
      grok: "Grok/X",
      antigravity: "Antigravity(Google)",
    };
    for (const key of ["meta", "tiktok", "claude", "gpt", "grok", "antigravity"]) {
      const s = quality.scenarios[key];
      if (!s || !s.verdict) continue;
      let line = `${scenarioLabels[key]}: ${VERDICT_NAMES[s.verdict] || s.verdict}`;
      const reasons = (s.reasons || [])
        .filter((r) => r !== "ACCOUNT_REGION_NOT_GIVEN")
        .map((r) => REASON_NAMES[r] || r);
      if (reasons.length) line += `（${reasons.join("、")}）`;
      lines.push(line);
    }
  }
  if (quality.score === null && qualityErrors.length) {
    lines.push(`纯净度: 查询失败（${qualityErrors.join("；")}）`);
  }
  return lines.join("\n");
}

(async () => {
  console.log("出口 IP 检测开始（按分流规则，v5 纯净度+场景版）...");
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

    const title = warning ? `⚠️ 出口 IP 检测：${warning}` : "🌐 出口 IP 检测" + (POLICY ? `（${POLICY}）` : "（分流）");
    const subtitle = `${flagEmoji(info.country)} 分流出口 → ${place}${changeNote}`;
    let message = `IP: ${info.ip}\n运营商: ${info.org || "未知"}`;
    const qualityText = await checkQuality(info.ip, info.country);
    if (qualityText) {
      message += `\n${qualityText}`;
    } else {
      message += "\n类型/纯净度: 查询失败";
    }
    message += `\n数据源: ${info.source}`;
    console.log(`${title}\n${subtitle}\n${message}`);
    $notify(title, subtitle, message);
  } catch (e) {
    $notify("🌐 出口 IP 检测（分流）", "❌ 检测失败", `${e.message || e}`);
    console.log(`检测失败: ${e.message || e}`);
  }
  $done();
})();
