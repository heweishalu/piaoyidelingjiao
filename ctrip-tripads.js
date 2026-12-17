// 开屏去广告 — Ctrip tripAds ad filter for Quantumult X (script-response-body)
// v1 2026-12-17
// Removes splash (impType 5), home popup (impType 2) and feed/banner
// (impType 1) ads from m.ctrip.com tripAds responses. Other seat data
// and booking-related fields are left untouched.
// impType mapping follows LOWERTOP/Shadowrocket-First CtripAdBlock module.

const BLOCKED_IMP_TYPES = [5, 2, 1];

let body = $response.body;

try {
  const obj = JSON.parse(body);
  if (obj && Array.isArray(obj.seats)) {
    for (const seat of obj.seats) {
      if (seat && Array.isArray(seat.ads)) {
        seat.ads = seat.ads.filter((ad) => {
          const t = Number(ad && ad.impType);
          return !BLOCKED_IMP_TYPES.includes(t);
        });
      }
    }
    body = JSON.stringify(obj);
  }
} catch (e) {
  // Not JSON or unexpected shape: pass the original body through.
}

$done({ body });
