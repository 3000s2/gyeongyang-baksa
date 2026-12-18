// 영수증 사진 크기 규칙 (휴대폰 앱 docs/core.js의 fitSize, stitchLayout과 같은 규칙입니다. 테스트가 결과를 비교합니다)
// - 짧은 변을 1200px 이하로 줄입니다. 영수증 글자를 읽기에 충분하고, 용량을 크게 줄입니다.
// - 긴 변은 Azure 제한인 10000px 이하로 둡니다.
const SHORT_MAX = 1200;
const LONG_MAX = 10000;

function fitSize(w, h, shortMax = SHORT_MAX, longMax = LONG_MAX) {
  const s = Math.min(1, shortMax / Math.min(w, h), longMax / Math.max(w, h));
  return { width: Math.max(1, Math.round(w * s)), height: Math.max(1, Math.round(h * s)) };
}

// 긴 영수증 여러 장을 위에서부터 이어 붙일 때의 배치.
// 모든 사진을 같은 폭으로 맞추고(가장 넓은 사진 폭, 최대 1200px), 전체 높이가 10000px를 넘으면 전체를 줄입니다.
function stitchLayout(sizes, maxW = SHORT_MAX, maxH = LONG_MAX) {
  if (!sizes.length) throw new Error('합칠 사진이 없습니다.');
  let width = Math.min(maxW, Math.max(...sizes.map(s => s.width)));
  const heights = w => sizes.map(s => Math.max(1, Math.round(s.height * w / s.width)));
  let hs = heights(width);
  let total = hs.reduce((a, b) => a + b, 0);
  if (total > maxH) {
    width = Math.max(1, Math.floor(width * maxH / total));
    hs = heights(width);
    total = hs.reduce((a, b) => a + b, 0);
    while (total > maxH && width > 1) { width--; hs = heights(width); total = hs.reduce((a, b) => a + b, 0); }
  }
  let y = 0;
  const rects = hs.map(h => { const r = { y, height: h }; y += h; return r; });
  return { width, height: total, rects };
}

module.exports = { SHORT_MAX, LONG_MAX, fitSize, stitchLayout };
