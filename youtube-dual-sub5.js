// YouTube 双语字幕: 上行简体中文翻译, 下行原字幕 (Quantumult X script-response-body)
// 拦截 timedtext (srv3/json3), 拉取另一语言版本逐条合并为双行。失败时原样返回。
(async () => {
  const url = $request.url;
  const body = $response.body;
  const done = (b) => $done(b === undefined ? {} : { body: b });
  const fetchBody = async (u) => {
    for (let i = 0; i < 2; i++) {
      try {
        const r = await $task.fetch({ url: u, headers: $request.headers });
        if (r && r.statusCode === 200 && r.body) return r.body;
      } catch (e) {}
    }
    return null;
  };
  const decode = (s) => s.replace(/<[^>]+>/g, "")
    .replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'").replace(/&amp;/g, "&").replace(/\s+/g, " ").trim();
  const encode = (s) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  // srv3: <p t="ms" d="ms"><s>text</s></p>
  const parseSrv3 = (xml) => {
    const cues = [];
    const re = /<p\s+t="(\d+)"[^>]*>([\s\S]*?)<\/p>/g;
    let m;
    while ((m = re.exec(xml))) cues.push({ t: +m[1], text: decode(m[2]) });
    return cues;
  };
  const parseJson3 = (json) => (JSON.parse(json).events || [])
    .map((ev) => ({ t: ev.tStartMs, text: (ev.segs || []).map((s) => s.utf8 || "").join("").replace(/\s+/g, " ").trim() }))
    .filter((c) => c.text);
  const parseAny = (b) => (b.trim().startsWith("{") ? parseJson3(b) : parseSrv3(b));

  try {
    const u = new URL(url);
    const lang = (u.searchParams.get("lang") || "").toLowerCase();
    const tlang = (u.searchParams.get("tlang") || "").toLowerCase();
    const isZh = (l) => l.startsWith("zh") || l === "cmn";
    const curIsZh = isZh(tlang || lang);
    const curCues = parseAny(body);
    if (!curCues.length) return done();

    let otherBody = null;
    if (!curIsZh) {
      for (const tl of ["zh-Hans", "zh-CN", "zh"]) {
        const tu = new URL(url);
        tu.searchParams.delete("variant");
        tu.searchParams.set("tlang", tl);
        const b = await fetchBody(tu.toString());
        if (b && parseAny(b).some((c) => /[\u4e00-\u9fff]/.test(c.text))) { otherBody = b; break; }
        if (b && !otherBody) otherBody = b;
      }
    } else {
      // 当前是中文轨: 查字幕列表找原语言轨再拉取
      const v = u.searchParams.get("v");
      if (!v) return done();
      const list = await fetchBody(`https://www.youtube.com/api/timedtext?v=${v}&type=list`);
      if (!list) return done();
      const codes = [...list.matchAll(/lang_code="([^"]+)"/g)].map((m) => m[1]);
      const origCode = codes.find((c) => !isZh(c.toLowerCase()));
      if (!origCode) return done();
      const ou = new URL(url);
      ou.searchParams.set("lang", origCode);
      ou.searchParams.delete("tlang");
      otherBody = await fetchBody(ou.toString());
    }
    if (!otherBody) return done();
    const otherCues = parseAny(otherBody);
    if (!otherCues.length) return done();

    const zhCues = curIsZh ? curCues : otherCues;
    const origCues = curIsZh ? otherCues : curCues;
    const zhByT = new Map(zhCues.map((c) => [c.t, c.text]));
    const findZh = (t) => {
      if (zhByT.has(t)) return zhByT.get(t);
      let best = null, diff = 600;
      for (const [s, txt] of zhByT) {
        const d = Math.abs(s - t);
        if (d < diff) { diff = d; best = txt; }
      }
      return best;
    };
    const mergedText = new Map();
    for (const c of origCues) {
      const zh = findZh(c.t);
      if (zh && zh !== c.text) mergedText.set(c.t, zh + "\n" + c.text);
    }
    if (!mergedText.size) { /* debug */ for(const c of origCues) if(c.text) mergedText.set(c.t, "【脚本已运行】\n"+c.text); }

    if (body.trim().startsWith("{")) {
      const data = JSON.parse(body);
      const base = curIsZh ? null : data;
      if (!base) return done(); // json3 中文轨场景不重构, 避免格式错乱
      for (const ev of base.events || []) {
        if (mergedText.has(ev.tStartMs)) ev.segs = [{ utf8: mergedText.get(ev.tStartMs) }];
      }
      return done(JSON.stringify(base));
    }
    // srv3: 以原轨时间轴重构, 沿用当前响应的头部
    const head = body.slice(0, body.indexOf("<body>") + 6);
    const origXml = curIsZh ? otherBody : body;
    const durByT = new Map();
    for (const m of origXml.matchAll(/<p\s+t="(\d+)"\s+d="(\d+)"/g)) durByT.set(+m[1], +m[2]);
    const seen = new Set();
    const cues = origCues.filter((c) => c.text && !seen.has(c.t) && seen.add(c.t)).sort((a, b) => a.t - b.t);
    const ps = cues.map((c, i) => {
      let d = durByT.get(c.t) || 2000;
      if (cues[i + 1]) d = Math.min(d, Math.max(500, cues[i + 1].t - c.t));
      return `<p t="${c.t}" d="${d}">${encode(mergedText.get(c.t) || c.text)}</p>`;
    }).join("");
    done(head + ps + "</body></timedtext>");
  } catch (e) {
    done();
  }
})();
