// 红果信息流/8s广告过滤: 递归删除 JSON 中广告相关字段 (2026-12-18)
let body = $response.body;
try {
  let obj = JSON.parse(body);
  const adKeys = /^(ad|ads|ad_info|adInfo|advert|advertisement|promotion|promotions|splash_ad|feed_ad|insert_ad|reward_ad)$/i;
  const clean = (o) => {
    if (Array.isArray(o)) {
      return o.filter(i => !(i && typeof i === 'object' && (i.is_ad === true || i.isAd === true || i.ad_id || i.adId || i.type === 'ad' || i.card_type === 'ad'))).map(clean);
    }
    if (o && typeof o === 'object') {
      for (const k of Object.keys(o)) {
        if (adKeys.test(k)) delete o[k];
        else o[k] = clean(o[k]);
      }
    }
    return o;
  };
  body = JSON.stringify(clean(obj));
} catch (e) { /* 非 JSON 原样放行 */ }
$done({ body });
