/**
 * Quantumult X 出口 IP 检测脚本
 *
 * 用途：检测指定策略组（或节点）的真实出口 IP、国家/地区、城市和运营商，
 *      并通过通知显示。出口国家与上次不同时会特别提醒。
 *
 * 数据源：ipinfo.io（失败时自动切换 ipapi.co）
 *
 * 配置示例（放在配置文件的 [task_local] 段）：
 *
 *   # 每天早上 9 点自动检测 muse 策略组的出口，也可随时在
 *   # 「工具 & 分析 → HTTP 请求」里点一下手动运行
 *   0 9 * * * https://raw.githubusercontent.com/heweishalu/piaoyidelingjiao/main/ip-check.js#policy=muse, tag=出口IP检测, enabled=true
 *
 * 参数（写在脚本 URL 的 # 后面）：
 *   policy=策略组名或节点名   指定要检测的出口，可写多个用 | 分隔（不能用逗号，
 *                             会和配置参数分隔符冲突），如 policy=muse|whatsapp|Available
 *                             写 policy=direct 可测直连的真实 IP
 *                             不写 policy 则按当前分流规则检测
 *   策略组名含中文或空格时需 URL 编码，如 policy=%E6%97%A5%E6%9C%AC
 */

const COUNTRY_NAMES = {
  JP: "日本", HK: "香港", TW: "台湾", SG: "新加坡", US: "美国",
  CA: "加拿大", KR: "韩国", CN: "中国大陆", GB: "英国", DE: "德国",
  FR: "法国", NL: "荷兰", AU: "澳大利亚", IN: "印度", TH: "泰国",
  VN: "越南", MY: "马来西亚", PH: "菲律宾", ID: "印度尼西亚",
  RU: "俄罗斯", TR: "土耳其", BR: "巴西", MX: "墨西哥",
};

// Muse 开放地区，muse 策略组出口不在其中时提醒
const MUSE_REGIONS = ["US", "CA", "JP", "SG"];

function parseParams() {
  const params = {};
  try {
    const sourcePath = $environment.sourcePath || "";
    const hashIndex = sourcePath.indexOf("#");
    if (hashIndex >= 0) {
      sourcePath.slice(hashIndex + 1).split("&").forEach((pair) => {
        const eq = pair.indexOf("=");
        if (eq > 0) {
          params[pair.slice(0, eq)] = decodeURIComponent(pair.slice(eq + 1));
        }
      });
    }
  } catch (e) {
    console.log("参数解析失败: " + e);
  }
  return params;
}

function flagEmoji(countryCode) {
  if (!countryCode || countryCode.length !== 2) return "🌐";
  return countryCode
    .toUpperCase()
    .split("")
    .map((c) => String.fromCodePoint(0x1f1e6 + c.charCodeAt(0) - 65))
    .join("");
}

function fetchJSON(url, policy) {
  const request = { url: url, headers: { "User-Agent": "QuantumultX-IP-Check" } };
  if (policy) {
    request.opts = { policy: policy };
  }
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

function checkPolicy(policy) {
  return fetchJSON("https://ipinfo.io/json", policy)
    .then((data) => ({
      ip: data.ip,
      city: data.city,
      region: data.region,
      country: data.country,
      org: data.org,
      timezone: data.timezone,
    }))
    .catch(() =>
      fetchJSON("https://ipapi.co/json/", policy).then((data) => ({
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
  const params = parseParams();
  const policies = params.policy
    ? params.policy.split(/[|,]/).map((p) => p.trim()).filter(Boolean)
    : [null];

  const lines = [];
  let warning = "";

  for (const policy of policies) {
    const label = policy || "当前规则";
    try {
      const info = await checkPolicy(policy);
      const countryName = COUNTRY_NAMES[info.country] || info.country || "未知";
      const place = [countryName, info.city].filter(Boolean).join(" · ");

      // 与上次结果对比，国家变化时提醒
      const prefKey = "ip-check-last-" + label;
      const lastCountry = $prefs.valueForKey(prefKey);
      let changeNote = "";
      if (lastCountry && info.country && lastCountry !== info.country) {
        const lastName = COUNTRY_NAMES[lastCountry] || lastCountry;
        changeNote = ` ⚠️ 已变化（${lastName} → ${countryName}）`;
        warning = "出口国家变了";
      }
      if (info.country) {
        $prefs.setValueForKey(info.country, prefKey);
      }

      if (label === "muse" && info.country && !MUSE_REGIONS.includes(info.country)) {
        changeNote += " ⚠️ 不在 Muse 开放地区";
        warning = "muse 出口地区异常";
      }

      lines.push(
        `${flagEmoji(info.country)} ${label} → ${place}${changeNote}\n` +
          `IP: ${info.ip}\n运营商: ${info.org || "未知"}`
      );
    } catch (e) {
      lines.push(`❌ ${label} → 检测失败（${e.message || e}）`);
      console.log(`[${label}] 检测失败: ${e.message || e}`);
    }
  }

  const title = warning ? `⚠️ 出口 IP 检测：${warning}` : "🌐 出口 IP 检测";
  $notify(title, "", lines.join("\n\n"));
  $done();
})();
