// YouTube 双语字幕: 上行简体中文翻译, 下行原字幕 (Quantumult X script-response-body)
// 拦截 timedtext 字幕响应, 拉取另一语言版本逐条合并为双行。
// 原字幕已是中文时不处理。合并失败时原样返回, 不影响播放。
(async () => {
  const url = $request.url;
  const body = $response.body;
  const done = (b) => $done(b === undefined ? {} : { body: b });
  try {
    const u = new URL(url);
    const lang = (u.searchParams.get("lang") || "").toLowerCase();
    const tlang = (u.searchParams.get("tlang") || "").toLowerCase();
    // 原轨是中文且没要求翻译: 不动
    if (!tlang && (lang.startsWith("zh") || lang === "cmn")) return done();
    // 只处理 json3 格式
    if ((u.searchParams.get("fmt") || "") !== "json3") return done();

    const origUrl = new URL(url);
    origUrl.searchParams.delete("tlang");
    const transUrl = new URL(url);
    transUrl.searchParams.set("tlang", "zh-Hans");

    const isTrans = !!tlang;
    const otherUrl = isTrans ? origUrl.toString() : transUrl.toString();
    const resp = await $task.fetch({ url: otherUrl, headers: $request.headers });
    if (!resp || resp.statusCode !== 200 || !resp.body) return done();

    const cur = JSON.parse(body);
    const other = JSON.parse(resp.body);
    const orig = isTrans ? other : cur;
    const trans = isTrans ? cur : other;
    if (!orig.events || !trans.events) return done();

    const textOf = (ev) =>
      (ev.segs || []).map((s) => s.utf8 || "").join("").replace(/\n+/g, " ").trim();
    const transByStart = new Map();
    for (const ev of trans.events) {
      const t = textOf(ev);
      if (t) transByStart.set(ev.tStartMs, t);
    }
    const findTrans = (start) => {
      if (transByStart.has(start)) return transByStart.get(start);
      let best = null, bestDiff = 600;
      for (const [s, t] of transByStart) {
        const d = Math.abs(s - start);
        if (d < bestDiff) { bestDiff = d; best = t; }
      }
      return best;
    };

    let merged = 0;
    for (const ev of orig.events) {
      const origText = textOf(ev);
      if (!origText) continue;
      const tr = findTrans(ev.tStartMs);
      if (tr && tr !== origText) {
        ev.segs = [{ utf8: tr + "\n" + origText }];
        merged++;
      }
    }
    if (!merged) return done();
    done(JSON.stringify(orig));
  } catch (e) {
    done();
  }
})();
