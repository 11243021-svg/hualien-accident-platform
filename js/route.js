// 民眾路線安全提醒：路線沿線的車禍、危險路段、監視器（純函式，瀏覽器與 Node 測試共用）。
// 座標一律 [緯度, 經度]；距離用平面近似（花蓮範圍內誤差很小）。
(function (root) {
  const M_PER_DEG_LAT = 110574;
  const mPerDegLon = (lat) => 111320 * Math.cos((lat * Math.PI) / 180);

  // 點到線段的距離（公尺）
  function distToSegment(p, a, b) {
    const k = mPerDegLon(p[0]);
    const ax = (a[1] - p[1]) * k, ay = (a[0] - p[0]) * M_PER_DEG_LAT;
    const bx = (b[1] - p[1]) * k, by = (b[0] - p[0]) * M_PER_DEG_LAT;
    const dx = bx - ax, dy = by - ay;
    const len2 = dx * dx + dy * dy;
    const t = len2 ? Math.max(0, Math.min(1, -(ax * dx + ay * dy) / len2)) : 0;
    return Math.hypot(ax + t * dx, ay + t * dy);
  }

  function distToRoute(p, line) {
    if (!line.length) return Infinity;
    if (line.length === 1) return distToSegment(p, line[0], line[0]);
    let best = Infinity;
    for (let i = 1; i < line.length; i++) best = Math.min(best, distToSegment(p, line[i - 1], line[i]));
    return best;
  }

  // 路線外框（往外多留 radius 公尺），先用外框篩掉大部分車禍，不用每筆都算距離
  function bbox(line, radius) {
    let s = Infinity, n = -Infinity, w = Infinity, e = -Infinity;
    line.forEach(([lat, lon]) => {
      s = Math.min(s, lat); n = Math.max(n, lat); w = Math.min(w, lon); e = Math.max(e, lon);
    });
    const dLat = radius / M_PER_DEG_LAT;
    const dLon = radius / mPerDegLon((s + n) / 2);
    return { s: s - dLat, n: n + dLat, w: w - dLon, e: e + dLon };
  }
  const inBox = (b, lat, lon) => lat >= b.s && lat <= b.n && lon >= b.w && lon <= b.e;

  function nearRoute(line, items, radius) {
    if (line.length < 2 || !items.length) return [];
    const b = bbox(line, radius);
    return items.filter((x) => inBox(b, x.lat, x.lon) && distToRoute([x.lat, x.lon], line) <= radius);
  }

  const median = (nums) => {
    const s = nums.slice().sort((a, b) => a - b);
    return s[Math.floor((s.length - 1) / 2)];
  };

  // 沿線車禍：依確切地點（路口／門牌；沒有就用路段名）統計前 5
  function routeHazards(line, accidents, radius = 30) {
    const points = nearRoute(line, accidents, radius);
    const groups = new Map();
    let deaths = 0, injuries = 0;
    points.forEach((ev) => {
      deaths += ev.deaths || 0;
      injuries += ev.injuries || 0;
      const name = ev.spot || ev.roadKey || ev.place || "未標明地點";
      const g = groups.get(name) || { name, count: 0, deaths: 0, injuries: 0, lats: [], lons: [] };
      g.count += 1;
      g.deaths += ev.deaths || 0;
      g.injuries += ev.injuries || 0;
      g.lats.push(ev.lat);
      g.lons.push(ev.lon);
      groups.set(name, g);
    });
    const top = [...groups.values()]
      .sort((a, b) => b.count - a.count || b.deaths - a.deaths || a.name.localeCompare(b.name, "zh-Hant"))
      .slice(0, 5)
      .map((g) => ({ name: g.name, count: g.count, deaths: g.deaths, injuries: g.injuries, lat: median(g.lats), lon: median(g.lons) }));
    return { count: points.length, deaths, injuries, top, points };
  }

  const segLen = (a, b) => Math.hypot((b[0] - a[0]) * M_PER_DEG_LAT, (b[1] - a[1]) * mPerDegLon(a[0]));

  // 路線先切成每段約 step 公尺，附近車禍數量到門檻就標成危險（地圖上畫紅色）；
  // 不切的話，路線服務給的一段可能好幾百公尺，整條都會變紅。
  // threshold 給 "auto"：跟這條路線自己比，比平均多 1.5 倍（至少 3 件）才算危險，市區才不會整條紅
  function dangerSegments(line, points, { radius = 30, threshold = 3, step = 100 } = {}) {
    const segs = [];
    for (let i = 1; i < line.length; i++) {
      const a = line[i - 1], b = line[i];
      const n = Math.max(1, Math.ceil(segLen(a, b) / step));
      for (let k = 0; k < n; k++) {
        const from = k === 0 ? a : [a[0] + ((b[0] - a[0]) * k) / n, a[1] + ((b[1] - a[1]) * k) / n];
        const to = k === n - 1 ? b : [a[0] + ((b[0] - a[0]) * (k + 1)) / n, a[1] + ((b[1] - a[1]) * (k + 1)) / n];
        const count = points.filter((p) => distToSegment([p.lat, p.lon], from, to) <= radius).length;
        segs.push({ from, to, count });
      }
    }
    const avg = segs.length ? segs.reduce((s, x) => s + x.count, 0) / segs.length : 0;
    const thr = threshold === "auto" ? Math.max(3, Math.ceil(avg * 1.5)) : threshold;
    segs.forEach((s) => (s.danger = s.count >= thr));
    return segs;
  }

  function camerasNear(line, cams, radius = 150) {
    return nearRoute(line, cams.filter((c) => c.liveUrl !== null), radius);
  }

  function summaryText(h, periodLabel) {
    const p = periodLabel || "";
    if (!h.count) return `${p}這條路線沿線沒有車禍紀錄，仍請小心駕駛。`;
    return `${p}這條路線沿線發生過 ${h.count.toLocaleString()} 件車禍（死亡 ${h.deaths} 人、受傷 ${h.injuries.toLocaleString()} 人）。`;
  }

  // OSRM 路線回應 → { line: [[lat, lon]...], km, minutes }；沒有路線回 null
  function parseOsrm(data) {
    const r = data && data.code === "Ok" && data.routes && data.routes[0];
    if (!r || !r.geometry || !Array.isArray(r.geometry.coordinates)) return null;
    return {
      line: r.geometry.coordinates.map(([lon, lat]) => [lat, lon]),
      km: Math.round(r.distance / 100) / 10,
      minutes: Math.max(1, Math.round(r.duration / 60)),
    };
  }

  // OSRM 帶 alternatives=true 的回應 → 候選路線陣列（第一條＝OSRM 預設／最快路線），最多 max 條；沒有路線回 []
  function parseOsrmRoutes(data, max = 3) {
    if (!data || data.code !== "Ok" || !Array.isArray(data.routes)) return [];
    return data.routes
      .filter((r) => r && r.geometry && Array.isArray(r.geometry.coordinates))
      .slice(0, max)
      .map((r) => ({
        line: r.geometry.coordinates.map(([lon, lat]) => [lat, lon]),
        km: Math.round(r.distance / 100) / 10,
        minutes: Math.max(1, Math.round(r.duration / 60)),
        distance: r.distance,
        duration: r.duration,
      }));
  }

  // 展示模式（demo）：比賽現場用模擬／測試事件示範「自動避開」；正式只看真實偵測
  const DEMO_SOURCES = ["real", "sim", "test"];
  const REAL_SOURCES = ["real"];
  const TW_OFFSET_MS = 8 * 3600 * 1000;

  // 「未結案」的 AI 偵測異常事件：沒標誤報、created_at（沒有就退回 ts）在最近 windowMs 內、依展示模式決定來源
  function activeIncidents(events, { demo = false, now = Date.now(), windowMs = 2 * 60 * 60 * 1000 } = {}) {
    const sources = demo ? DEMO_SOURCES : REAL_SOURCES;
    // events 的時間欄位是「台灣時間但沒標時區」的字串（toTaiwanTs），加 Z 當成那個時刻本身來比較，兩邊才一致
    const cutoff = now + TW_OFFSET_MS - windowMs;
    return (events || []).filter((ev) => {
      if (!ev || ev.dismissed) return false;
      if (!sources.includes(ev.source)) return false;
      const key = ev.createdAt || ev.ts;
      if (!key) return false;
      const t = Date.parse(key + "Z");
      return Number.isFinite(t) && t >= cutoff;
    });
  }

  // 候選路線裡，這條路線 30~50 公尺內經過幾個事件點
  function hitsOf(line, incidents, radius) {
    return (incidents || []).filter((p) => distToRoute([p.lat, p.lon], line) <= radius).length;
  }

  const ROUTE_AVOID_RADIUS = 40; // 30~50 公尺之間，取中間值

  // 自動避開：candidates[0]＝OSRM 預設（最快）路線。沒經過事件就照原路線；
  // 有候選完全不經過就改選其中最快的；全部都經過就選經過事件數最少的那條（並提示使用者）
  function pickSafeRoute(candidates, incidents, radius = ROUTE_AVOID_RADIUS) {
    if (!candidates || !candidates.length) return null;
    const withHits = candidates.map((r) => Object.assign({}, r, { hits: hitsOf(r.line, incidents, radius) }));
    const def = withHits[0];
    if (!def.hits) return { route: def, chosen: def, avoided: false, avoidedCount: 0, remainingCount: 0, detourMinutes: 0, allBlocked: false };
    const clear = withHits.filter((r) => r.hits === 0);
    const pool = clear.length ? clear : withHits;
    const chosen = pool.reduce((a, b) => (b.hits < a.hits || (b.hits === a.hits && b.duration < a.duration) ? b : a));
    const avoided = chosen !== def;
    return {
      route: def,
      chosen,
      avoided,
      avoidedCount: def.hits,
      remainingCount: chosen.hits,
      detourMinutes: avoided ? Math.max(0, Math.round((chosen.duration - def.duration) / 60)) : 0,
      allBlocked: clear.length === 0,
    };
  }

  // 「已自動避開 2 處路段異常事件，預估多花 3 分鐘。」這類提示；沒有避開就回空字串
  function routeAvoidMessage(pick) {
    if (!pick || (!pick.avoided && !pick.allBlocked)) return "";
    const detour = pick.detourMinutes ? `，預估多花 ${pick.detourMinutes} 分鐘` : "";
    if (pick.allBlocked) return `附近候選路線都有異常事件通報（已改選經過事件最少的路線，還有 ${pick.remainingCount} 處）${detour}。`;
    return `已自動避開 ${pick.avoidedCount} 處路段異常事件${detour}。`;
  }

  // Nominatim 查地名回應 → { lat, lon, name }；找不到回 null
  function parseNominatim(data) {
    const r = Array.isArray(data) && data[0];
    if (!r) return null;
    const lat = Number(r.lat), lon = Number(r.lon);
    if (!Number.isFinite(lat) || !Number.isFinite(lon)) return null;
    return { lat, lon, name: r.display_name || "" };
  }

  // ── 找地點：讓「花蓮火車站前站」「慈大」「中山路100號」這種日常說法都找得到 ──
  const CN_NUM = ["", "一", "二", "三", "四", "五", "六", "七", "八", "九", "十"];
  // 全形數字轉半形、臺→台、去掉空白與開頭的「台灣」「花蓮縣」、段的數字統一成國字
  function normPlace(text) {
    return String(text || "")
      .replace(/[０-９]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xfee0))
      .replace(/\s+/g, "")
      .replace(/臺/g, "台")
      .replace(/^台灣/, "")
      .replace(/^花蓮縣/, "")
      .replace(/(\d+)段/g, (m, n) => (CN_NUM[Number(n)] || n) + "段");
  }

  // 花蓮常用地點（座標 2026-10-22 用 OpenStreetMap 核對過）；exact 的名字太短，只有完全一樣才算
  const LANDMARKS = [
    { label: "花蓮火車站（前站）", lat: 23.99307, lon: 121.60325, names: ["花蓮火車站", "花蓮車站", "花蓮站", "花蓮火車站前站", "花蓮車站前站", "花蓮前站", "火車站前站"], exact: ["火車站", "車站", "前站"] },
    { label: "花蓮火車站（後站）", lat: 23.9938, lon: 121.60005, names: ["花蓮火車站後站", "花蓮車站後站", "花蓮後站", "火車站後站"], exact: ["後站"] },
    { label: "吉安車站", lat: 23.96773, lon: 121.58224, names: ["吉安車站", "吉安火車站", "吉安站"] },
    { label: "新城車站", lat: 24.12764, lon: 121.64141, names: ["新城車站", "新城火車站", "新城站"] },
    { label: "壽豐車站", lat: 23.86891, lon: 121.51081, names: ["壽豐車站", "壽豐火車站", "壽豐站"] },
    { label: "慈濟大學", lat: 23.99422, lon: 121.58929, names: ["慈濟大學"], exact: ["慈大"] },
    { label: "花蓮慈濟醫院", lat: 23.99492, lon: 121.59272, names: ["慈濟醫院", "花蓮慈濟醫院", "花蓮慈濟"], exact: ["慈院"] },
    { label: "慈濟中學", lat: 23.999, lon: 121.57616, names: ["慈濟中學", "慈濟高中", "慈大附中"] },
    { label: "東華大學", lat: 23.89732, lon: 121.54257, names: ["東華大學", "國立東華大學"], exact: ["東華"] },
    { label: "東大門夜市", lat: 23.97254, lon: 121.61131, names: ["東大門夜市", "東大門"] },
    { label: "七星潭", lat: 24.02584, lon: 121.63225, names: ["七星潭"] },
    { label: "花蓮機場", lat: 24.02371, lon: 121.61991, names: ["花蓮機場", "花蓮航空站"], exact: ["機場"] },
    { label: "花蓮港", lat: 23.98778, lon: 121.63432, names: ["花蓮港"] },
    { label: "遠東百貨花蓮店", lat: 23.97824, lon: 121.59918, names: ["遠東百貨", "遠百花蓮", "花蓮遠百"], exact: ["遠百"] },
    { label: "花蓮縣政府", lat: 23.99148, lon: 121.61929, names: ["花蓮縣政府", "縣政府"] },
    { label: "門諾醫院", lat: 23.9881, lon: 121.62586, names: ["門諾醫院"], exact: ["門諾"] },
    { label: "花蓮高中", lat: 23.98629, lon: 121.62556, names: ["花蓮高中"], exact: ["花中"] },
    { label: "花蓮女中", lat: 23.979, lon: 121.61571, names: ["花蓮女中", "花蓮女子高級中學"], exact: ["花女"] },
    { label: "花蓮文創園區", lat: 23.9766, lon: 121.60452, names: ["花蓮文化創意產業園區", "花蓮文創園區", "文創園區"] },
    { label: "北濱公園", lat: 23.9777, lon: 121.61802, names: ["北濱公園", "北濱"] },
    { label: "南濱公園", lat: 23.96727, lon: 121.61031, names: ["南濱公園", "南濱"] },
    { label: "鯉魚潭", lat: 23.92976, lon: 121.51036, names: ["鯉魚潭"] },
    { label: "花蓮巨蛋（縣立體育場）", lat: 24.00441, lon: 121.58448, names: ["花蓮巨蛋", "花蓮縣立體育場", "縣立體育場"] },
    { label: "吉安鄉公所", lat: 23.97396, lon: 121.56344, names: ["吉安鄉公所"] },
    { label: "家樂福花蓮店", lat: 24.01509, lon: 121.61001, names: ["家樂福花蓮", "花蓮家樂福", "家樂福"] },
    { label: "太魯閣（富世村）", lat: 24.1521, lon: 121.62394, names: ["太魯閣"] },
    // 2026-12 補充（座標用 OpenStreetMap 核對過，查不到可信座標的暫不加，寧可查不到也不要帶錯座標）
    { label: "花蓮縣警察局", lat: 23.9908092, lon: 121.6009462, names: ["花蓮縣警察局", "花蓮警察局"], exact: ["警察局"] },
    { label: "花蓮地方法院", lat: 23.9890227, lon: 121.6212924, names: ["花蓮地方法院", "花蓮地院"], exact: ["法院"] },
    { label: "花蓮市公所", lat: 23.9963809, lon: 121.6014158, names: ["花蓮市公所"] },
    { label: "松園別館", lat: 23.9826303, lon: 121.6155356, names: ["松園別館"] },
    { label: "美崙山", lat: 23.9929241, lon: 121.614444, names: ["花蓮美崙山", "美崙山"] },
    { label: "花蓮縣議會", lat: 23.9941258, lon: 121.620742, names: ["花蓮縣議會"], exact: ["縣議會"] },
    { label: "花蓮高商", lat: 23.9867452, lon: 121.6031886, names: ["花蓮高商", "花蓮高級商業職業學校"], exact: ["高商"] },
    { label: "花蓮高工", lat: 23.9983922, lon: 121.6191939, names: ["花蓮高工", "花蓮高級工業職業學校"], exact: ["高工"] },
    { label: "花蓮海洋公園", lat: 23.9036672, lon: 121.603801, names: ["花蓮海洋公園", "海洋公園"] },
    { label: "兆豐休閒農場", lat: 23.8024778, lon: 121.4617854, names: ["兆豐農場", "兆豐休閒農場"] },
    { label: "林田山林業文化園區", lat: 23.7172008, lon: 121.3994547, names: ["林田山", "林田山林業文化園區"] },
    { label: "瑞穗牧場", lat: 23.4806712, lon: 121.3457901, names: ["瑞穗牧場"] },
    { label: "石梯坪", lat: 23.4826564, lon: 121.5095587, names: ["石梯坪"] },
    { label: "花蓮調查站", lat: 23.9832119, lon: 121.6184613, names: ["花蓮調查站"] },
    { label: "國軍花蓮總醫院", lat: 24.0235477, lon: 121.6064413, names: ["國軍花蓮總醫院", "花蓮國軍醫院"] },
    { label: "黎明教養院", lat: 23.982158, lon: 121.6211584, names: ["黎明教養院"] },
    { label: "玉里車站", lat: 23.3314788, lon: 121.3117615, names: ["玉里車站", "玉里火車站"] },
    { label: "鳳林鎮公所", lat: 23.7446502, lon: 121.4518425, names: ["鳳林鎮公所"] },
    { label: "光復鄉公所", lat: 23.6694087, lon: 121.4232928, names: ["光復鄉公所"] },
    { label: "壽豐鄉公所", lat: 23.870321, lon: 121.5089001, names: ["壽豐鄉公所"] },
    { label: "秀林鄉公所", lat: 24.1185941, lon: 121.6248481, names: ["秀林鄉公所"] },
    { label: "萬榮鄉公所", lat: 23.7149305, lon: 121.4110021, names: ["萬榮鄉公所"] },
    { label: "卓溪鄉公所", lat: 23.3464313, lon: 121.3034703, names: ["卓溪鄉公所"] },
    { label: "豐濱鄉公所", lat: 23.6011672, lon: 121.5210556, names: ["豐濱鄉公所"] },
    { label: "玉里鎮公所", lat: 23.3356022, lon: 121.3151914, names: ["玉里鎮公所"] },
    { label: "富里鄉公所", lat: 23.1795128, lon: 121.250334, names: ["富里鄉公所"] },
    { label: "燦坤新吉安店", lat: 23.9768654, lon: 121.5796751, names: ["花蓮燦坤", "燦坤新吉安店"] },
    { label: "花蓮榮民之家", lat: 24.0026255, lon: 121.6194635, names: ["花蓮榮民之家", "榮民之家"] },
    { label: "門諾醫院壽豐分院", lat: 23.869949, lon: 121.5261243, names: ["門諾醫院壽豐分院", "門諾壽豐分院"] },
    { label: "鯉魚山", lat: 23.9190894, lon: 121.5206564, names: ["鯉魚山"] },
    { label: "吉安慶修院", lat: 23.9736033, lon: 121.5646838, names: ["慶修院", "吉安慶修院"] },
    { label: "白楊步道", lat: 24.1833275, lon: 121.4860823, names: ["白楊步道"] },
    { label: "砂卡礑步道", lat: 24.1722034, lon: 121.6167061, names: ["砂卡礑步道"] },
    { label: "太魯閣國家公園管理處", lat: 24.1581614, lon: 121.6233743, names: ["太魯閣國家公園管理處"] },
    { label: "花蓮觀光糖廠", lat: 23.6574343, lon: 121.4210106, names: ["花蓮觀光糖廠"] },
    { label: "花蓮翰品酒店", lat: 23.9919742, lon: 121.6269089, names: ["花蓮翰品酒店", "翰品酒店"] },
    { label: "理想大地渡假飯店", lat: 23.8662637, lon: 121.5279747, names: ["理想大地渡假飯店", "理想大地"] },
    // 2026-12-02 補充第一優先（花蓮市、吉安鄉），座標皆用 OpenStreetMap Nominatim 核對過
    { label: "花蓮重慶市場", lat: 23.9715218, lon: 121.6089641, names: ["重慶市場", "花蓮重慶市場"] },
    { label: "花蓮中山路郵局", lat: 23.9784748, lon: 121.608399, names: ["花蓮郵局", "花蓮中山路郵局"] },
    { label: "花蓮市農會", lat: 23.9865635, lon: 121.6018345, names: ["花蓮市農會", "農會超市"] },
    { label: "明禮國小", lat: 23.9801747, lon: 121.6108857, names: ["明禮國小"] },
    { label: "花崗國中", lat: 23.9771364, lon: 121.612804, names: ["花崗國中"] },
    { label: "花蓮市中華國小", lat: 23.9923213, lon: 121.6074714, names: ["中華國小"] },
    { label: "花蓮市立圖書館", lat: 23.9902549, lon: 121.6012457, names: ["花蓮市立圖書館", "花蓮圖書館"] },
    { label: "花蓮代天府", lat: 23.970538, lon: 121.6099249, names: ["代天府", "花蓮代天府"] },
    { label: "花蓮城隍廟", lat: 23.9733796, lon: 121.6057448, names: ["花蓮城隍廟", "城隍廟"] },
    { label: "戴記扁食", lat: 23.9758711, lon: 121.6054632, names: ["戴記扁食"] },
    { label: "花蓮自強夜市", lat: 23.9709824, lon: 121.6107239, names: ["自強夜市", "花蓮自強夜市"] },
    { label: "花蓮中山公園", lat: 23.9899061, lon: 121.6004943, names: ["花蓮中山公園"] },
    { label: "花蓮市中原國小", lat: 23.9714547, lon: 121.5957778, names: ["中原國小"] },
    { label: "將軍府（原花蓮醫院）", lat: 23.9800108, lon: 121.6114104, names: ["將軍府", "花蓮將軍府"] },
    { label: "吉安黃昏市場", lat: 23.9739329, lon: 121.578725, names: ["吉安黃昏市場", "黃昏市場"] },
    { label: "吉安鄉農會", lat: 23.9719478, lon: 121.5627948, names: ["吉安鄉農會", "吉安農會"] },
    { label: "吉安鄉衛生所", lat: 23.9737998, lon: 121.5638291, names: ["吉安衛生所", "吉安鄉衛生所"] },
    { label: "吉安國小", lat: 23.9737403, lon: 121.5625469, names: ["吉安國小"] },
    { label: "吉安國中", lat: 23.9832878, lon: 121.5619356, names: ["吉安國中"] },
    { label: "吉安郵局", lat: 23.9783698, lon: 121.5665983, names: ["吉安郵局"] },
    { label: "吉安勝安宮", lat: 23.9778578, lon: 121.586916, names: ["勝安宮", "吉安勝安宮"] },
    { label: "驪山慈雲宮", lat: 23.9709205, lon: 121.55452, names: ["慈雲宮", "驪山慈雲宮"] },
    { label: "宜昌國小", lat: 23.970678, lon: 121.5857378, names: ["宜昌國小"] },
    { label: "吉安鄉立圖書館", lat: 23.9730644, lon: 121.577984, names: ["吉安圖書館", "吉安鄉立圖書館"] },
    { label: "知卡宣森林公園", lat: 23.952207, lon: 121.5839677, names: ["知卡宣森林公園", "知卡宣公園"] },
    { label: "知卡宣親水公園", lat: 23.9507955, lon: 121.583392, names: ["知卡宣親水公園"] },
    { label: "仁愛新城運動公園", lat: 23.9655794, lon: 121.5902881, names: ["仁愛新城運動公園", "吉安運動公園"] },
    { label: "光華運動公園", lat: 23.9285772, lon: 121.5946206, names: ["光華運動公園"] },
    // 2026-12-02 補充第二優先（壽豐鄉、新城鄉），座標皆用 OpenStreetMap Nominatim 核對過
    { label: "壽豐鄉農會", lat: 23.8453611, lon: 121.4977005, names: ["壽豐鄉農會", "壽豐農會"] },
    { label: "壽豐國小", lat: 23.8697455, lon: 121.5075517, names: ["壽豐國小"] },
    { label: "壽豐國中", lat: 23.8448533, lon: 121.5001365, names: ["壽豐國中"] },
    { label: "壽豐郵局", lat: 23.8714081, lon: 121.5103588, names: ["壽豐郵局"] },
    { label: "壽豐衛生所", lat: 23.8685906, lon: 121.5073911, names: ["壽豐衛生所"] },
    { label: "壽豐鄉立圖書館", lat: 23.8711386, lon: 121.5077627, names: ["壽豐圖書館", "壽豐鄉立圖書館"] },
    { label: "新城鄉公所", lat: 24.0394205, lon: 121.6044741, names: ["新城鄉公所"] },
    { label: "新城國小", lat: 24.1277369, lon: 121.6512, names: ["新城國小"] },
    { label: "新城國中", lat: 24.0302936, lon: 121.6041947, names: ["新城國中"] },
    { label: "新城郵局", lat: 24.1262763, lon: 121.6528664, names: ["新城郵局"] },
    { label: "新城天主堂", lat: 24.1293862, lon: 121.6503235, names: ["新城天主堂"] },
    // 2026-12-02 補充第三優先（鳳林鎮、光復鄉、瑞穗鄉、玉里鎮），座標皆用 OpenStreetMap Nominatim 核對過
    { label: "鳳林國小", lat: 23.7434106, lon: 121.4467359, names: ["鳳林國小"] },
    { label: "鳳林郵局", lat: 23.7460324, lon: 121.4496283, names: ["鳳林郵局"] },
    { label: "鳳林衛生所", lat: 23.7449179, lon: 121.4512441, names: ["鳳林衛生所"] },
    { label: "校長夢工廠", lat: 23.7475884, lon: 121.4502338, names: ["校長夢工廠", "鳳林校長夢工廠"] },
    { label: "光復國中", lat: 23.6706681, lon: 121.4252639, names: ["光復國中"] },
    { label: "光復郵局", lat: 23.6652545, lon: 121.4247011, names: ["光復郵局"] },
    { label: "光復鄉農會", lat: 23.6668541, lon: 121.4228253, names: ["光復鄉農會", "光豐地區農會"] },
    { label: "太巴塱部落", lat: 23.6591, lon: 121.4497, names: ["太巴塱部落", "太巴塱"] },
    { label: "瑞穗國小", lat: 23.4975249, lon: 121.3743422, names: ["瑞穗國小"] },
    { label: "瑞穗國中", lat: 23.4986939, lon: 121.3744727, names: ["瑞穗國中"] },
    { label: "瑞穗郵局", lat: 23.4968959, lon: 121.3798212, names: ["瑞穗郵局"] },
    { label: "瑞穗鄉農會", lat: 23.4967649, lon: 121.3800804, names: ["瑞穗鄉農會"] },
    { label: "玉里國小", lat: 23.3285629, lon: 121.3190963, names: ["玉里國小"] },
    { label: "玉里郵局", lat: 23.3311339, lon: 121.3138708, names: ["玉里郵局"] },
    { label: "玉里鎮農會", lat: 23.3381256, lon: 121.3151417, names: ["玉里鎮農會", "玉溪地區農會"] },
    { label: "玉里榮民醫院", lat: 23.3383635, lon: 121.3129078, names: ["玉里榮民醫院"] },
    { label: "安通溫泉", lat: 23.2809184, lon: 121.3414045, names: ["安通溫泉"] },
    { label: "玉里協天宮", lat: 23.3339232, lon: 121.3160077, names: ["協天宮", "玉里協天宮"] },
    // 2026-12-02 補充第四優先（豐濱鄉、萬榮鄉、卓溪鄉、富里鄉、秀林鄉），座標皆用 OpenStreetMap Nominatim 核對過
    { label: "豐濱國小", lat: 23.5983351, lon: 121.5202917, names: ["豐濱國小"] },
    { label: "豐濱鄉農會", lat: 23.6025672, lon: 121.5200081, names: ["豐濱鄉農會", "光豐地區農會豐濱"] },
    { label: "萬榮國小", lat: 23.7156933, lon: 121.4111075, names: ["萬榮國小"] },
    { label: "萬榮鄉衛生所", lat: 23.7150933, lon: 121.4095729, names: ["萬榮衛生所", "萬榮鄉衛生所"] },
    { label: "卓溪國小", lat: 23.3455543, lon: 121.3032001, names: ["卓溪國小"] },
    { label: "卓溪鄉衛生所", lat: 23.4067693, lon: 121.320179, names: ["卓溪衛生所", "太平衛生所"] },
    { label: "富里國小", lat: 23.1719987, lon: 121.2488413, names: ["富里國小"] },
    { label: "富里國中", lat: 23.1751998, lon: 121.2493921, names: ["富里國中"] },
    { label: "富里郵局", lat: 23.1764106, lon: 121.2480476, names: ["富里郵局"] },
    { label: "富里鄉農會", lat: 23.175008, lon: 121.247787, names: ["富里鄉農會", "富里農會"] },
    { label: "富里衛生所", lat: 23.1798433, lon: 121.2502073, names: ["富里衛生所"] },
    { label: "秀林國小", lat: 24.1176998, lon: 121.6244747, names: ["秀林國小"] },
    { label: "秀林鄉衛生所", lat: 24.1180106, lon: 121.6256225, names: ["秀林衛生所", "秀林鄉衛生所"] },
    // 2026-12-02 第二輪：連鎖店地標分店、廟宇/市場小吃、第四優先鄉鎮日常地標（座標皆用 OpenStreetMap Nominatim 核對過）
    { label: "麥當勞花蓮站前店", lat: 23.9792643, lon: 121.6099383, names: ["麥當勞花蓮站前店", "花蓮麥當勞"] },
    { label: "星巴克花蓮站前店", lat: 23.9931731, lon: 121.6016511, names: ["星巴克花蓮站前店", "花蓮星巴克"] },
    { label: "肯德基花蓮中正店", lat: 23.9795347, lon: 121.6104204, names: ["肯德基花蓮店", "花蓮肯德基"] },
    { label: "肯德基吉安店", lat: 23.9740249, lon: 121.5879187, names: ["肯德基吉安店", "吉安肯德基"] },
    { label: "85度C花蓮鎮國店", lat: 23.9760869, lon: 121.6016268, names: ["85度C花蓮店", "花蓮85度C"] },
    { label: "摩斯漢堡花蓮中山店", lat: 23.9869389, lon: 121.6013947, names: ["摩斯漢堡花蓮店", "花蓮摩斯漢堡"] },
    { label: "液香扁食店", lat: 23.9746668, lon: 121.6041191, names: ["液香扁食店", "液香扁食"] },
    { label: "磯崎海水浴場", lat: 23.6995577, lon: 121.5498659, names: ["磯崎海水浴場", "磯崎"] },
    { label: "芭崎瞭望台", lat: 23.7311094, lon: 121.5585614, names: ["芭崎瞭望台"] },
    { label: "羅山遊客中心", lat: 23.2021098, lon: 121.2749689, names: ["羅山遊客中心", "富里羅山遊客中心"] },
    { label: "西林社區活動中心", lat: 23.8097668, lon: 121.4422879, names: ["西林社區活動中心", "萬榮西林活動中心"] },
    { label: "秀林鄉文蘭國小", lat: 23.9219899, lon: 121.5016709, names: ["文蘭國小"] },
    { label: "秀林鄉立圖書館", lat: 24.1188363, lon: 121.6245248, names: ["秀林圖書館", "秀林鄉立圖書館"] },
    { label: "秀林鄉和平國小", lat: 24.3081742, lon: 121.7489422, names: ["和平國小"] },
    { label: "吉安聖地慈惠堂", lat: 23.9780277, lon: 121.5860358, names: ["慈惠堂", "吉安慈惠堂", "聖地慈惠堂"] },
    { label: "富源國家森林遊樂區", lat: 23.5880964, lon: 121.3429456, names: ["富源國家森林遊樂區", "富源森林遊樂區"] },
    { label: "瑞穗吉蒸牧場", lat: 23.4825802, lon: 121.3964851, names: ["吉蒸牧場", "瑞穗吉蒸牧場"] },
    { label: "玉里客城鐵橋", lat: 23.3210613, lon: 121.310651, names: ["客城鐵橋"] },
    { label: "萬榮馬遠部落", lat: 23.577942, lon: 121.3621041, names: ["馬遠部落"] },
    { label: "石門班哨角休憩區", lat: 23.5203105, lon: 121.5025163, names: ["石門班哨角", "石門班哨角休憩區"] },
    { label: "花蓮美崙市場", lat: 23.9933862, lon: 121.6276678, names: ["美崙市場", "花蓮美崙市場"] },
    { label: "花蓮縣立游泳池", lat: 23.9952753, lon: 121.5664761, names: ["花蓮縣立游泳池", "縣立游泳池"] },
    // 2026-12-02 第三輪：吉安其他連鎖店分店＋花蓮市公正街包子店（座標皆用 OpenStreetMap Nominatim 核對過）
    { label: "星巴克吉安南濱店", lat: 23.9386288, lon: 121.5948551, names: ["星巴克吉安店", "吉安星巴克"] },
    { label: "吉安屈臣氏", lat: 23.9734128, lon: 121.5792202, names: ["吉安屈臣氏"] },
    { label: "吉安寶雅", lat: 23.9864536, lon: 121.5885053, names: ["吉安寶雅"] },
    { label: "花蓮寶雅", lat: 23.9742202, lon: 121.6014969, names: ["花蓮寶雅"] },
    { label: "花蓮屈臣氏", lat: 23.9772606, lon: 121.607012, names: ["花蓮屈臣氏"] },
    { label: "公正街包子店", lat: 23.9771844, lon: 121.6091051, names: ["公正街包子店", "花蓮公正包子"] },
    { label: "吉安全聯自強店", lat: 23.9816416, lon: 121.5879581, names: ["吉安全聯", "全聯吉安自強店"] },
    // 2026-12-02 第四輪：改用 Overpass API 整批撈取花蓮縣境內景點／遊憩設施，已逐一用 Nominatim 反查確認縣市無誤
    { label: "瑞穗溫泉", lat: 23.496522, lon: 121.343288, names: ["瑞穗溫泉"] },
    { label: "六十石山風景區", lat: 23.221378, lon: 121.316174, names: ["六十石山", "六十石山風景區"] },
    { label: "大農大富平地森林園區", lat: 23.622394, lon: 121.401501, names: ["大農大富平地森林園區", "大農大富森林園區"] },
    { label: "立川漁場", lat: 23.864508, lon: 121.522106, names: ["立川漁場"] },
    { label: "雲山水", lat: 23.827714, lon: 121.513646, names: ["雲山水", "雲山水夢幻湖"] },
    { label: "太魯閣牌樓", lat: 24.155504, lon: 121.621629, names: ["太魯閣牌樓"] },
    { label: "花蓮福容飯店", lat: 23.994449, lon: 121.631844, names: ["福容飯店", "花蓮福容飯店"] },
    { label: "碧綠神木", lat: 24.180519, lon: 121.403301, names: ["碧綠神木"] },
    { label: "舊蘇花公路（清水斷崖）", lat: 24.218595, lon: 121.692911, names: ["清水斷崖"] },
    { label: "象鼻隧道", lat: 24.260842, lon: 121.743208, names: ["象鼻隧道"] },
    { label: "親不知子海上古道", lat: 23.674788, lon: 121.545397, names: ["親不知子海上古道", "親不知子天空步道"] },
    { label: "奇美原住民文物館", lat: 23.49196, lon: 121.446236, names: ["奇美原住民文物館", "奇美文物館"] },
    { label: "鳳凰瀑布風景區", lat: 23.756719, lon: 121.426126, names: ["鳳凰瀑布", "鳳凰瀑布風景區"] },
    { label: "茄苳神木", lat: 23.770149, lon: 121.452881, names: ["茄苳神木"] },
    { label: "天狗岩", lat: 24.190058, lon: 121.512925, names: ["天狗岩"] },
    { label: "砂卡礑步道", lat: 24.182998, lon: 121.626738, names: ["砂卡礑步道"] },
  ];
  const QUICK_PLACES = ["花蓮火車站", "慈濟醫院", "東大門夜市", "七星潭", "東華大學"]; // 面板上的常用地點按鈕

  // 常用地點：名字完全一樣優先；否則找「輸入裡包含的最長名字」（例：慈濟大學附近）
  function findLandmark(text) {
    const t = normPlace(text);
    let best = null;
    let bestLen = 0;
    for (const lm of LANDMARKS) {
      const all = lm.names.concat(lm.exact || []);
      if (all.includes(t)) return lm;
      for (const n of lm.names) {
        if (n.length >= 3 && t.includes(n) && n.length > bestLen) {
          best = lm;
          bestLen = n.length;
        }
      }
    }
    return best;
  }

  // 「我家」「這裡」「我的位置」這類說法：地圖查不到，要改用手機定位
  const HERE_WORDS = ["我家", "家", "這裡", "這邊", "我這裡", "目前位置", "現在位置", "我的位置", "我現在的位置", "我在這", "我在這裡", "所在地"];
  const meansHere = (text) => HERE_WORDS.includes(normPlace(text));

  // 地名查詢服務查不到時，換幾種說法再試
  function placeVariants(text) {
    const t = normPlace(text);
    const strip = t.replace(/(前站|後站|站前|附近|門口|旁邊|對面)$/, "");
    const uniq = (arr) => [...new Set(arr.filter(Boolean))];
    const base = uniq([t, strip]);
    const train = uniq(base.concat(base.map((f) => f.replace("火車站", "車站"))));
    return t.startsWith("花蓮") ? train : train.concat(train.map((f) => "花蓮" + f));
  }

  // 用車禍資料找門牌或路名：車禍地點文字有幾萬筆真實門牌與座標（OpenStreetMap 在台灣缺門牌）
  const TOWNS = ["花蓮市", "吉安鄉", "新城鄉", "壽豐鄉", "秀林鄉", "鳳林鎮", "光復鄉", "豐濱鄉", "瑞穗鄉", "萬榮鄉", "玉里鎮", "卓溪鄉", "富里鄉"];
  const ADDR_RE = /^(.*?(?:路|街|大道)(?:[一二三四五六七八九十]+段)?)(?:(\d+)巷)?(?:(\d+)號)?/;
  function localAddress(text, accidents) {
    let t = normPlace(text);
    const town = TOWNS.find((x) => t.startsWith(x)) || "";
    t = t.slice(town.length);
    const m = t.match(ADDR_RE);
    if (!m || !m[1]) return null;
    const road = m[1];
    const num = m[3] ? Number(m[3]) : m[2] ? Number(m[2]) : null;
    const numRe = new RegExp(road.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + "(\\d+)(?:巷|號)");
    const cands = [];
    accidents.forEach((ev) => {
      const p = normPlace(ev.place);
      if (!p.includes(road) || (town && !p.includes(town))) return;
      const pm = p.match(numRe);
      cands.push({ ev, n: pm ? Number(pm[1]) : null });
    });
    if (!cands.length) return null;
    const label = `${town}${road}${num !== null ? num + (m[3] ? "號" : "巷") : ""}（依車禍紀錄估計的位置）`;
    const withNum = num !== null ? cands.filter((c) => c.n !== null) : [];
    if (withNum.length) {
      withNum.sort((a, b) => Math.abs(a.n - num) - Math.abs(b.n - num));
      return { lat: withNum[0].ev.lat, lon: withNum[0].ev.lon, label };
    }
    return { lat: median(cands.map((c) => c.ev.lat)), lon: median(cands.map((c) => c.ev.lon)), label };
  }

  // ── 行車中警示：開車途中持續定位，前方快到歷史事故熱點時主動跳出提醒（跟「查路線看整段統計」是互補，不是取代） ──

  // 路線每個頂點到起點的累積距離（公尺）
  function routeProgress(line) {
    const acc = [0];
    for (let i = 1; i < line.length; i++) acc.push(acc[i - 1] + segLen(line[i - 1], line[i]));
    return acc;
  }

  // 目前位置投影到路線上最近點，回傳沿路線的累積距離（公尺）；離路線太遠（超過 offRouteRadius）回 null
  // （判斷「前方」用這個，而不是直接拿目前位置去比對全部車禍，才不會因為 GPS 飄移誤判、也比較省算力）
  function progressAt(pos, line, offRouteRadius = 60) {
    if (!line || line.length < 2) return null;
    const cum = routeProgress(line);
    let best = Infinity, bestProg = null;
    for (let i = 1; i < line.length; i++) {
      const a = line[i - 1], b = line[i];
      const d = distToSegment(pos, a, b);
      if (d < best) {
        best = d;
        const k = mPerDegLon(pos[0]);
        const ax = (a[1] - pos[1]) * k, ay = (a[0] - pos[0]) * M_PER_DEG_LAT;
        const bx = (b[1] - pos[1]) * k, by = (b[0] - pos[0]) * M_PER_DEG_LAT;
        const dx = bx - ax, dy = by - ay;
        const len2 = dx * dx + dy * dy;
        const t = len2 ? Math.max(0, Math.min(1, -(ax * dx + ay * dy) / len2)) : 0;
        bestProg = cum[i - 1] + t * (cum[i] - cum[i - 1]);
      }
    }
    return best <= offRouteRadius ? bestProg : null;
  }

  // dangerSegments() 切出來的每一小段依序排列，等於路線本身依序切開；補上每段在路線上的起訖累積距離
  function withProgress(segs) {
    let d = 0;
    return segs.map((s) => {
      const startM = d;
      d += segLen(s.from, s.to);
      return Object.assign({}, s, { startM, endM: d });
    });
  }

  // 把連續相鄰的危險小段合併成一個「危險區間」：事故密集的路段常常連續好幾個 100 公尺小段都標成危險，
  // 不合併的話開車經過時會連環跳好幾次警示、語音互相打斷——應該整段路只警示一次。
  function mergeDangerZones(withP) {
    const zones = [];
    let cur = null;
    withP.forEach((s, i) => {
      if (!s.danger) return (cur = null);
      if (cur && i === cur.lastIndex + 1) {
        cur.to = s.to;
        cur.endM = s.endM;
        cur.indices.push(i);
        cur.lastIndex = i;
      } else {
        cur = { from: s.from, to: s.to, startM: s.startM, endM: s.endM, indices: [i], lastIndex: i };
        zones.push(cur);
      }
    });
    return zones;
  }

  // 前方 lookaheadM 公尺內、還沒警示過的危險區間（取最近一個）；離開路線太遠（可能定位飄移、或已經不在這條路線上）就不判斷。
  // 回傳的 indices 是整個區間涵蓋的所有小段編號，呼叫端要把全部標記成「已警示」（連同當下時間），同一段路才不會連環跳第二次。
  // warnedIdx 現在存的是 Map<小段編號, 警示當下的時間>；同一段路要再次提醒，兩個條件符合一個就重新解除：
  // 1. 真的開過去、拉開 clearAheadM 公尺以上（例如繞路、迴轉找車位後又繞回來）
  // 2. 已經過了 cooldownMs（例如紅綠燈卡太久，或使用者剛好沒聽到，過一段時間後再提醒一次，不要整趟只講一次就沒了）
  function nextDangerAhead(pos, line, segs, warnedIdx, { lookaheadM = 400, offRouteRadius = 60, clearAheadM = 80, cooldownMs = 10 * 60 * 1000, now = Date.now() } = {}) {
    const prog = progressAt(pos, line, offRouteRadius);
    if (prog === null) return null;
    const zones = mergeDangerZones(withProgress(segs));
    if (warnedIdx) {
      zones.forEach((z) => {
        const warnedAt = z.indices.map((i) => warnedIdx.get(i)).find((t) => t !== undefined);
        if (warnedAt === undefined) return;
        const farEnough = prog - z.endM > clearAheadM;
        const longEnough = now - warnedAt >= cooldownMs;
        if (farEnough || longEnough) z.indices.forEach((i) => warnedIdx.delete(i));
      });
    }
    for (const z of zones) {
      if (warnedIdx && z.indices.some((i) => warnedIdx.has(i))) continue;
      const ahead = z.startM - prog;
      if (ahead >= -30 && ahead <= lookaheadM) {
        return { indices: z.indices, segment: { from: z.from, to: z.to, danger: true }, distanceM: Math.max(0, Math.round(ahead)) };
      }
    }
    return null;
  }

  // 某個危險區間附近的實際車禍明細（死傷人數、最常見的地點），警示文字跟語音都靠這個；
  // 地點優先序跟 routeHazards 一致（spot ＞ roadKey ＞ place），同一份資料在「整段路統計」跟「行車警示」才會顯示一樣的地點名稱
  function segmentDetail(seg, accidents, radius = 30) {
    const near = (accidents || []).filter((a) => distToSegment([a.lat, a.lon], seg.from, seg.to) <= radius);
    let deaths = 0, injuries = 0;
    const roadCounts = new Map();
    near.forEach((a) => {
      deaths += a.deaths || 0;
      injuries += a.injuries || 0;
      const key = a.spot || a.roadKey || a.place || "";
      if (key) roadCounts.set(key, (roadCounts.get(key) || 0) + 1);
    });
    const topRoad = [...roadCounts.entries()].sort((a, b) => b[1] - a[1])[0];
    return { count: near.length, deaths, injuries, road: topRoad ? topRoad[0] : "" };
  }

  // 警示文字（語音稿也是同一份）：有死亡紀錄用較強烈的語氣，純受傷紀錄語氣溫和一點，不要每次都用同一種強度喊。
  // periodLabel 跟 summaryText 一樣由呼叫端依使用者目前篩選的期間傳入；沒給就預設「近五年」（資料本身涵蓋 110～114 年）。
  // 結尾用詞不特別指「駕駛」：這個功能走路、騎車、開車都可能用到，用「慢行」這種路況標誌常見的中性字眼，三種情境都適用
  function dangerAlertText(detail, periodLabel) {
    const where = detail.road ? `前方${detail.road}` : "前方路段";
    const period = periodLabel || "近五年";
    if (detail.deaths > 0) return `${where}，${period}發生過${detail.count}起交通事故，造成${detail.deaths}人死亡，請提高警覺、務必小心慢行。`;
    return `${where}，${period}發生過${detail.count}起交通事故，造成${detail.injuries}人受傷，請小心慢行。`;
  }

  const api = {
    normPlace, LANDMARKS, QUICK_PLACES, findLandmark, meansHere, placeVariants, localAddress, distToRoute, routeHazards, dangerSegments, camerasNear, summaryText, parseOsrm, parseNominatim,
    parseOsrmRoutes, activeIncidents, pickSafeRoute, routeAvoidMessage, ROUTE_AVOID_RADIUS,
    progressAt, nextDangerAhead, segmentDetail, dangerAlertText, mergeDangerZones, withProgress,
  };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.HotRoute = api;
})(this);
