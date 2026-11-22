// 里長匯出報表：危險路段轉成 CSV（Excel 打得開的中文），純函式，瀏覽器與 Node 測試共用。
(function (root) {
  const TIER_LABEL = { high: "高", mid: "中", low: "低" };
  const HEADER = ["名次", "鄉鎮", "路段", "事故件數", "死亡人數", "受傷人數", "傷亡人數", "件數分級（只看件數，不是危險度）", "常見肇因", "最常出事地點"];
  const BOM = "﻿"; // 開頭加這個，Excel 才知道是 UTF-8，中文不會亂碼
  const EOL = "\r\n";
  const pad2 = (n) => String(n).padStart(2, "0");

  // 一個欄位：開頭是 = + - @ 會被 Excel 當公式，前面加 ' 擋掉；含逗號、雙引號、換行就用雙引號包起來
  function csvField(value) {
    if (value === null || value === undefined) return "";
    let s = String(value);
    if (/^[=+\-@]/.test(s)) s = "'" + s;
    if (/[",\r\n]/.test(s)) s = '"' + s.replace(/"/g, '""') + '"';
    return s;
  }

  // 最常出事的路口／門牌：「中正路與中山路口 9 件；中正路41號 4 件」
  const spots = (list) => (list || []).map((x) => `${x.spot} ${x.count} 件`).join("；");
  const csvLine = (fields) => fields.map(csvField).join(",");
  const stamp = (d) => `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())} ${pad2(d.getHours())}:${pad2(d.getMinutes())}`;

  // meta：{ region, town（空字串＝全部）, period, time, metric（分級依據文字）, minCount, now（Date） }
  function toCsv(roads, meta) {
    const now = meta.now || new Date();
    const lines = [
      csvLine(["路段事故件數報表（只看件數，不是危險度）", meta.region, meta.town || "全部", meta.period, meta.time, `依${meta.metric}`, `至少${meta.minCount}件`, `產生時間 ${stamp(now)}`]),
      csvLine(HEADER),
    ];
    roads.forEach((r, i) => {
      lines.push(csvLine([i + 1, r.town, r.road, r.count, r.deaths, r.injuries, r.deaths + r.injuries, TIER_LABEL[r.tier] || "", r.topCause || "", spots(r.topSpots)]));
    });
    return BOM + lines.join(EOL) + EOL;
  }

  // 危險度報表（「最該優先改善」頁籤）：rows 是 HotSafety.scoreRoads 的結果（已依危險度排好）
  const SAFETY_HEADER = ["名次", "鄉鎮", "路段", "危險度（越高越危險）", "等級", "事故件數", "死亡人數", "受傷人數", "近一年件數", "前一年件數"];
  function toSafetyCsv(rows, meta) {
    const now = meta.now || new Date();
    const lines = [
      csvLine(["路段危險度報表", meta.region, meta.town || "全部", meta.period, meta.time, "危險度＝事故件數40%＋嚴重程度（死亡×30）50%＋近一年趨勢10%", `產生時間 ${stamp(now)}`]),
      csvLine(SAFETY_HEADER),
    ];
    rows.forEach((r, i) => {
      lines.push(csvLine([i + 1, r.town, r.road, r.score === null ? "" : 100 - r.score, r.level ? r.level.label : "", r.count, r.deaths, r.injuries,
        r.trend ? r.trend.recent : "", r.trend ? r.trend.prev : ""]));
    });
    return BOM + lines.join(EOL) + EOL;
  }

  function fileName(region, now, kind) {
    const d = now || new Date();
    return `熱點地圖_${kind || "路段報表"}_${region}_${d.getFullYear()}${pad2(d.getMonth() + 1)}${pad2(d.getDate())}.csv`;
  }

  const api = { TIER_LABEL, HEADER, SAFETY_HEADER, csvField, toCsv, toSafetyCsv, fileName };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.HotReport = api;
})(this);
