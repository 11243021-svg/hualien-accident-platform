// AI 偵測事件：Supabase detection_events 的列轉成地圖用的格式（純函式，瀏覽器與 Node 測試共用）。
(function (root) {
  const COLUMNS = [
    "id", "ts", "created_at", "kind", "lat", "lon", "place", "road", "village", "town", "county", "address",
    "source", "snapshot_path", "confidence", "camera", "deaths", "injuries", "cause",
    "accident_type", "filled_by_name", "filled_at", "dismissed",
    "weather", "temperature", "precipitation", "weather_station", "weather_obs_time",
    "ai_verdict", "verified_by_name", "verified_at",
  ];
  const FILL_COLUMNS = ["accident_type", "filled_by_name", "filled_at"]; // 002_police_fill.sql 新增的欄位
  const ROLE_COLUMNS = ["dismissed"]; // 003_roles.sql 新增的欄位
  const WEATHER_COLUMNS = ["weather", "temperature", "precipitation", "weather_station", "weather_obs_time"]; // 010_detection_weather.sql
  const VERIFY_COLUMNS = ["ai_verdict", "verified_by_name", "verified_at"]; // 011_police_verify.sql
  // 資料庫還沒跑新 SQL 時，依序退回較少的欄位，地圖照樣能看
  const BASE = COLUMNS.filter((c) => !WEATHER_COLUMNS.includes(c) && !VERIFY_COLUMNS.includes(c));
  const COLUMN_SETS = [
    COLUMNS,
    COLUMNS.filter((c) => !VERIFY_COLUMNS.includes(c)),
    BASE,
    BASE.filter((c) => !ROLE_COLUMNS.includes(c)),
    BASE.filter((c) => !ROLE_COLUMNS.includes(c) && !FILL_COLUMNS.includes(c)),
  ];
  const TW_OFFSET_MS = 8 * 3600 * 1000;

  function toTaiwanTs(iso) {
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return null;
    return new Date(d.getTime() + TW_OFFSET_MS).toISOString().slice(0, 19);
  }

  function snapshotUrl(path, cfg) {
    if (!path) return null;
    const encoded = path.split("/").map(encodeURIComponent).join("/");
    return `${cfg.supabaseUrl}/storage/v1/object/public/${cfg.snapshotBucket}/${encoded}`;
  }

  const numOrNull = (v) => (v === null || v === undefined ? null : Number(v));

  function normalizeDetection(r, cfg) {
    const ts = toTaiwanTs(r.ts);
    if (!ts) return null;
    return {
      id: r.id,
      ts,
      createdAt: r.created_at ? toTaiwanTs(r.created_at) : null,
      kind: r.kind,
      lat: Number(r.lat),
      lon: Number(r.lon),
      place: r.place || "",
      source: r.source,
      confidence: Number(r.confidence),
      camera: r.camera || "",
      snapshot: snapshotUrl(r.snapshot_path, cfg),
      road: r.road || "",
      village: r.village || "",
      town: r.town || "",
      county: r.county || "",
      address: r.address || "",
      deaths: numOrNull(r.deaths),
      injuries: numOrNull(r.injuries),
      cause: r.cause || "",
      accidentType: r.accident_type || "",
      filledBy: r.filled_by_name || "",
      filledAt: r.filled_at ? toTaiwanTs(r.filled_at) : null,
      dismissed: r.dismissed === true,
      weather: r.weather || "",
      temperature: numOrNull(r.temperature),
      precipitation: numOrNull(r.precipitation),
      weatherStation: r.weather_station || "",
      verdict: r.ai_verdict || "", // correct／wrong／空白＝還沒確認
      verifiedBy: r.verified_by_name || "",
      verifiedAt: r.verified_at ? toTaiwanTs(r.verified_at) : null,
    };
  }

  // 「中正路41號，主農里，花蓮市」：地址查詢有回門牌就接在路名後面
  function shortAddress(ev) {
    const m = `${ev.place || ""} ${ev.address || ""}`.match(/(?:^|[\s,，])(\d+(?:之\d+)?號)/);
    const road = ev.road && m ? ev.road + m[1] : ev.road;
    return [road, ev.village, ev.town].filter(Boolean).join("，") || ev.address || "";
  }

  // 「陰有雨 21.0°C（花蓮測站）」；沒有天氣回空字串
  function weatherText(ev) {
    const parts = [ev.weather, ev.temperature !== null && ev.temperature !== undefined ? `${Number(ev.temperature).toFixed(1)}°C` : ""].filter(Boolean);
    if (!parts.length) return "";
    return parts.join(" ") + (ev.weatherStation ? `（${ev.weatherStation}測站）` : "");
  }

  // AI 正確率：交通警察隊確認過的偵測（真實＋測試，不含模擬）裡，判斷正確的比例；「看不清楚」不列入
  function accuracy(list) {
    const real = list.filter((e) => e.source !== "sim");
    const checked = real.filter((e) => e.verdict === "correct" || e.verdict === "wrong");
    const correct = checked.filter((e) => e.verdict === "correct").length;
    const unclear = real.filter((e) => e.verdict === "unclear").length;
    return { checked: checked.length, correct, wrong: checked.length - correct, unclear, rate: checked.length ? correct / checked.length : null };
  }
  // 資料庫函式 detection_accuracy() 回傳的一列 → 跟 accuracy() 一樣的格式
  function accuracyFromRow(row) {
    if (!row) return null;
    const checked = Number(row.checked) || 0, correct = Number(row.correct) || 0;
    return { checked, correct, wrong: Number(row.wrong) || 0, unclear: Number(row.unclear) || 0, rate: checked ? correct / checked : null };
  }
  const VERDICT_LABEL = { correct: "判斷正確", wrong: "誤判", unclear: "看不清楚" };
  // 正確率卡片要顯示的文字；確認不到 RELIABLE_MIN 筆時提醒「數字還不夠可靠」
  const RELIABLE_MIN = 30;
  function accuracyCard(acc) {
    if (!acc || !acc.checked) {
      return { value: "—", correctPct: 0, detail: "還沒有確認過的紀錄", hint: "點偵測事件 → 看截圖 → 按「判斷正確」或「誤判」" };
    }
    const pct = Math.round(acc.rate * 100);
    return {
      value: `${pct}%`,
      correctPct: pct,
      detail: `已確認 ${acc.checked} 筆（正確 ${acc.correct}・誤判 ${acc.wrong}）${acc.unclear ? `；看不清楚 ${acc.unclear} 筆不列入` : ""}`,
      hint: acc.checked < RELIABLE_MIN ? `確認 ${RELIABLE_MIN} 筆以上，數字更可靠（還差 ${RELIABLE_MIN - acc.checked} 筆）` : "",
    };
  }
  // 截圖上每種東西的框標示的文字（偵測程式畫的），確認時告訴大家要看哪個框
  const BOX_LABEL = { car: "car／bus／truck", moto: "Moto", rock: "rock", debris: "landslide" };
  // 確認時說清楚種類的範圍：汽車類包含小客車、貨車、公車（截圖上的框可能寫「貨車」，一樣算汽車）
  const KIND_SCOPE = { car: "汽車類（小客車、貨車、公車都算）", moto: "機車", rock: "落石", debris: "坍方或路上障礙物" };
  // 2026-11-14 起偵測服務會在每筆截圖用紅色粗框標出「本筆」；這之前的舊截圖沒有，只能看種類的框
  const TARGET_MARK_SINCE = "2026-11-14T22:45";
  // 還沒確認 AI 判斷的（模擬資料不用確認）
  const needsVerify = (ev) => ev.source !== "sim" && !ev.verdict;
  const LIST_STEP = 20;
  // 偵測事件清單：新的在前；verifyOnly 只留待確認的；一次顯示 shown 筆
  function listView(list, { verifyOnly = false, shown = LIST_STEP } = {}) {
    const all = list.filter((e) => !verifyOnly || needsVerify(e))
      .slice().sort((a, b) => (a.ts < b.ts ? 1 : a.ts > b.ts ? -1 : 0));
    return { items: all.slice(0, shown), total: all.length, more: Math.max(0, all.length - shown) };
  }
  const hasTargetMark = (ev) => String(ev.ts || "") >= TARGET_MARK_SINCE;

  // 待補填：傷亡與肇因都還沒填
  const isPending = (ev) => ev.deaths === null && ev.injuries === null && !ev.cause;

  // 台灣今天的日期 "YYYY-MM-DD"
  const taiwanDate = (now = new Date()) => new Date(now.getTime() + TW_OFFSET_MS).toISOString().slice(0, 10);

  // 員警補填：事故型態 8 大類（跟車禍篩選的大類一樣，不含「未提供」；資料庫函式也檢查同一份清單）
  const FILL_TYPES = ["側撞", "路口撞", "追撞", "對撞", "撞路人", "自撞", "撞動物", "其他"];
  const OTHER_CAUSE = "__other__"; // 肇因下拉選「其他（自行輸入）」時的值
  const LIMITS = { deaths: 100, injuries: 500, cause: 60 };

  // 表單內容檢查（資料庫函式會再檢查一次，這裡是先在網頁上提示）
  function validateFill(form) {
    const count = (v, max, label) => {
      const s = String(v === null || v === undefined ? "" : v).trim();
      if (!/^\d+$/.test(s)) return { error: `${label}要填 0 以上的整數` };
      const n = Number(s);
      if (n > max) return { error: `${label}最多 ${max}` };
      return { n };
    };
    const d = count(form.deaths, LIMITS.deaths, "死亡人數");
    if (d.error) return { ok: false, error: d.error };
    const i = count(form.injuries, LIMITS.injuries, "受傷人數");
    if (i.error) return { ok: false, error: i.error };
    const cause = (form.cause === OTHER_CAUSE ? form.causeOther || "" : form.cause || "").trim();
    if (!cause) return { ok: false, error: "請選擇或輸入肇因" };
    if (cause.length > LIMITS.cause) return { ok: false, error: `肇因最多 ${LIMITS.cause} 個字` };
    const type = (form.accidentType || "").trim();
    if (type && !FILL_TYPES.includes(type)) return { ok: false, error: "事故型態不在清單內" };
    return { ok: true, values: { deaths: d.n, injuries: i.n, cause, accidentType: type || null } };
  }

  // 即時寫入卡片：這筆新事件寫進資料庫的欄位。auto＝偵測當下 AI 自動寫入，pending＝等交通警察隊補填。
  // ok＝有沒有寫到值；opts：{ cameraName, kindLabel }
  function writeFields(ev, opts) {
    const o = opts || {};
    const addr = shortAddress(ev);
    const field = (label, value) => ({ label, value: value || "", ok: !!value });
    const filledCasualty = ev.deaths !== null || ev.injuries !== null;
    return {
      auto: [
        field("時間", ev.ts ? ev.ts.replace("T", " ") : ""),
        field("種類", o.kindLabel),
        field("GPS", Number.isFinite(ev.lat) && Number.isFinite(ev.lon) ? `${ev.lat.toFixed(6)}, ${ev.lon.toFixed(6)}` : ""),
        field("地址", addr),
        field("監視器", o.cameraName),
        ...(weatherText(ev) ? [field("天氣", weatherText(ev))] : []), // 有記到天氣才顯示（舊資料、沒授權碼時不顯示）
        field("截圖", ev.snapshot ? "已上傳" : ""),
        field("信心分數", Number.isFinite(ev.confidence) ? Math.round(ev.confidence * 100) + "%" : ""),
      ],
      pending: [
        field("死亡／受傷人數", filledCasualty ? `死亡 ${ev.deaths ?? "—"}、受傷 ${ev.injuries ?? "—"}` : ""),
        field("肇因", ev.cause),
        field("事故型態", ev.accidentType),
      ],
    };
  }

  // 「王警員・10/16 14:30」；沒補填回空字串
  function fillText(ev) {
    if (!ev.filledBy) return "";
    const t = ev.filledAt ? `・${ev.filledAt.slice(5, 7)}/${ev.filledAt.slice(8, 10)} ${ev.filledAt.slice(11, 16)}` : "";
    return ev.filledBy + t;
  }

  const api = {
    COLUMNS, FILL_COLUMNS, WEATHER_COLUMNS, VERIFY_COLUMNS, COLUMN_SETS, weatherText, accuracy, accuracyFromRow, accuracyCard, RELIABLE_MIN, BOX_LABEL, KIND_SCOPE, TARGET_MARK_SINCE, hasTargetMark, needsVerify, LIST_STEP, listView, VERDICT_LABEL, FILL_TYPES, OTHER_CAUSE, toTaiwanTs, normalizeDetection, shortAddress, isPending, taiwanDate, validateFill, fillText, writeFields,
  };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.HotDetections = api;
})(this);
