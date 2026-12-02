// 熱點地圖畫面：地區＋身分（里長／員警／民眾）決定要看什麼；車禍與 AI 偵測資料都來自 Supabase。
// 所有外部文字一律用 textContent／DOM 節點放進畫面，不用 innerHTML。
(function () {
  const F = window.HotFilters;
  const A = window.HotAccidents;
  const D = window.HotDetections;
  const R = window.HotRoads;
  const Route = window.HotRoute;
  const P = window.HotPersonas;
  const C = window.HotCategories;
  const CAM = window.HotCameras;
  const RP = window.HotReport;
  const Roles = window.HotRoles;
  const UI = window.HotUI;
  const el = UI.el;
  // mayorScale：里長要看路段圓圈，熱度圖淡一點才不會蓋住圓圈
  const HEAT = { radius: 12, blur: 15, intensity: 0.03 };
  const VIEW = { hualien: [23.85, 121.55, 10], tainan: [23.0, 120.25, 11] };
  const POINTS_ZOOM = 13; // 放大到這個層級以上畫個別車禍點（上萬筆，太遠畫會卡）
  const MIN_COUNT_FLOOR = 10; // 路段分級最低一級是 10 件，門檻低於 10 也不會多畫
  const PLAY_INTERVAL_MS = 1000;
  const REGION_LABEL = { hualien: "花蓮", tainan: "台南" };
  const SEV_LABEL = { death: "死亡", injury: "受傷" };
  const SOURCE_LABEL = { real: "真實", sim: "模擬", test: "測試" };
  const FILL_LABEL = { pending: "待補填", filled: "已補填" };
  // 一打開先看這幾個鄉鎮（花蓮車禍最集中的地方），沒列的地區看整個地區最集中的範圍
  const FOCUS_TOWNS = { hualien: ["花蓮市", "吉安鄉"] };
  const FOLD_KEY = "hotspot.filtersOpen"; // 「看哪種」展開狀態記在瀏覽器
  const ACC_VIEW_KEY = "hotspot.accView"; // 車禍呈現方式（斑點圖／熱度圖）記在瀏覽器
  const ROC = 1911; // 民國年 = 西元年 - 1911
  const defaultPeriod = () => ({ kind: "last", n: 1 });

  const DEFAULT_SOURCES = ["real"]; // AI 偵測預設只看真實資料，評審一打開看到的都是真的
  const app = {
    region: "hualien",
    persona: P.DEFAULT_PERSONA, // 沒登入是一般民眾；登入後依身分切換
    period: defaultPeriod(), // { kind: "last", n } 或 { kind: "year", y }
    time: { mode: "all", period: null, hour: 0 },
    severities: new Set(["death", "injury"]),
    weathers: new Set(), // 空的＝不限
    types: new Set(), // 空的＝不限
    town: "",
    village: "",
    metric: "count",
    minCount: 10,
    sources: new Set(DEFAULT_SOURCES), // 預設只看真實偵測；模擬資料（展示用）要自己勾「模擬」
    kinds: new Set(F.KINDS),
    fill: "all", // all／pending／filled
    showCameras: true,
    query: "",
    selectedRoadKey: null,
    filtersOpen: false, // 「看哪種」預設收起
    rankTab: "safety", // 右側排行：safety＝最該優先改善（預設，跟簡易模式一樣）、count＝事故最多
    safetyPick: "", // 危險度排行目前點的那一條（加框）
    roadPick: "", // 查詢結果裡選的那一條路段（roadKey）；空＝看全部同名路段
    accView: "spot", // 車禍呈現方式：spot＝斑點圖（每件事故一個點，預設）、heat＝熱度圖
    anaTab: "hour", // 事故分析目前看哪一張：hour／week／year／town／cause／type
    verifyOnly: false, // 偵測事件清單只看還沒確認 AI 判斷的
    detShown: D.LIST_STEP, // 偵測事件清單顯示幾筆（按「顯示更多」每次加 20）
    // 展示模式（比賽現場用）：網址帶 ?demo=1，或按地圖上「展示模式」開關；開了之後「未結案事件」比對範圍含 sim／test
    demo: new URLSearchParams(location.search).get("demo") === "1",
  };
  const data = { accidents: { hualien: null, tainan: null }, detections: [], detError: null };
  let map, heatLayer, accLayer, roadLayer, detLayer, incidentLayer, cameraLayer, weatherLayer, legend, sheet, anaChart;
  let view = null;
  const PANES = {};
  let playTimer = null;
  let toastTimer = null;
  let accDrawn = null; // 上次算斑點時的條件（資料、縮放、身分、選取路段）：都沒變就不重算
  let regionMsg = false; // mapMsg 目前顯示的是不是地區載入訊息
  let lastMapView = "spot"; // 從安全指數切回「事故最多」時，回到原本的斑點圖或熱度圖
  let session = null; // 登入狀態：null 或 { id, email, name, role, town }（role 為 null＝還沒設定身分）
  let loginDialog = null;
  let writeCard = null;
  let routePanel = null;
  let aiDialog = null;
  let routeLayer = null;
  let adminView = null;
  let detectView = null;
  const myRole = () => (session ? session.role : null);
  let fillCausesCache = null;
  const FILL_CAUSES_N = 15; // 補填肇因下拉列出歷史資料最常見的幾項

  const $ = (id) => document.getElementById(id);
  const HOVER = window.matchMedia && window.matchMedia("(hover: hover)").matches; // 有滑鼠（電腦）
  const isSimple = () => document.documentElement.dataset.mode === "simple";
  const SIMPLE_TABS = ["hour", "week"]; // 簡易模式的事故分析只留時段、星期
  const persona = () => P.PERSONAS[app.persona];
  const pad2 = (n) => String(n).padStart(2, "0");
  const hasYears = () => app.region === "hualien" && R.dataYears(data.accidents.hualien || []).end !== null;
  const isDefaultPeriod = () => app.period.kind === "last" && app.period.n === 1;

  // 期間文字：「最近 3 年」或「112 年」
  function periodText() {
    if (app.period.kind === "year") return `${app.period.y - ROC} 年（${app.period.y}）`;
    const end = R.dataYears(data.accidents[app.region] || []).end;
    if (!end) return `最近 ${app.period.n} 年`;
    const a = end - app.period.n + 1 - ROC, b = end - ROC;
    return `最近 ${app.period.n} 年（${a === b ? a : `${a}–${b}`} 年）`;
  }

  // info＝一般提示（例：載入中），不用錯誤的紅色
  function showMapMsg(text, info) {
    $("mapMsg").textContent = text;
    $("mapMsg").classList.toggle("is-info", !!info);
    $("mapMsg").hidden = false;
    regionMsg = false;
  }

  function showRegionMsg(text, info) {
    showMapMsg(text, info);
    regionMsg = true;
  }

  function hideRegionMsg() {
    if (regionMsg) $("mapMsg").hidden = true;
    regionMsg = false;
  }

  // 小卡片一律獨立開在地圖上（不綁在點上），點被重畫時小卡片才不會跟著關掉。
  // 手機（地圖窄）改用地圖下方滑出的資料卡：浮在點上的小卡片會蓋住整張地圖、還會把地圖拖走
  function openPopup(lat, lon, content, opts) {
    const w = map.getSize().x;
    if (w < 520) {
      map.closePopup();
      return sheet.open(lat, lon, content);
    }
    sheet.close();
    const o = Object.assign({}, opts || POPUP_OPTS);
    // 小卡片寬度不能超過「地圖寬 − 左右留白 − 小卡片內距」
    const room = w - 70 - 40;
    o.maxWidth = Math.min(o.maxWidth || 300, room);
    o.maxHeight = Math.max(220, map.getSize().y - 90);
    if (o.minWidth) o.minWidth = Math.min(o.minWidth, room);
    return L.popup(o).setLatLng([lat, lon]).setContent(content).openOn(map);
  }

  // 關掉目前的小卡片（電腦版）或資料卡（手機版）
  function closePopup() {
    map.closePopup();
    sheet.close();
  }

  function inTime(ev) {
    if (app.time.mode === "period") return F.inPeriod(F.hourOf(ev.ts), app.time.period);
    if (app.time.mode === "hour") return F.hourOf(ev.ts) === app.time.hour;
    return true;
  }

  // ===== 由 app 狀態推導出畫面要用的資料 =====
  // anyTown：鄉鎮比較圖要算全部鄉鎮，不套用鄉鎮篩選
  // anyTown：鄉鎮比較用——不套鄉鎮、也不套路名搜尋（比的是整個鄉鎮，只剩一條路就沒得比）
  function matchAccident(ev, anyTown) {
    return app.severities.has(ev.severity) &&
      (anyTown || !app.town || ev.town === app.town) &&
      (!app.weathers.size || app.weathers.has(ev.weatherG)) &&
      (!app.types.size || app.types.has(ev.typeG)) &&
      (anyTown || !app.query || R.matchRoad(ev, app.query)) &&
      (anyTown || !app.roadPick || ev.roadKey === app.roadPick);
  }

  // 來源（真實／模擬）三種身分都能選；種類、補填狀態只在員警的篩選列出現，所以只有員警套用
  function matchDetection(ev) {
    const police = app.persona === "police";
    return app.sources.has(ev.source) &&
      (!police || (app.kinds.has(ev.kind) && (app.fill === "all" || (app.fill === "pending") === D.isPending(ev)))) &&
      inTime(ev) &&
      (!app.weathers.size || app.weathers.has(ev.weatherG)) &&
      (!app.town || ev.town === app.town) &&
      (!app.village || ev.village === app.village) &&
      (!app.query || R.matchRoad(ev, app.query)) &&
      (!app.roadPick || ev.roadKey === app.roadPick);
  }

  function compute() {
    const accAll = data.accidents[app.region] || [];
    const span = R.dataYears(accAll);
    const useYears = app.region === "hualien" && span.end !== null;
    const base = accAll.filter((ev) => matchAccident(ev));
    const accNoTime = useYears ? base.filter((ev) => R.inPeriodYears(ev, app.period, span.end)) : base;
    const acc = accNoTime.filter(inTime);
    const det = app.region === "hualien" ? data.detections.filter(matchDetection) : [];
    // 路段排行只算政府的車禍資料（AI 偵測事件的傷亡是人工補填的，混進來會讓數字對不上）
    const roads = R.aggregateRoads(acc, app.metric)
      .filter((r) => r.tier && r.count >= app.minCount);
    let compare = null;
    if (useYears) {
      const timed = base.filter(inTime);
      compare = app.period.kind === "year" ? R.compareYear(timed, app.period.y, span) : R.comparePrev(timed, app.period.n, span);
    }
    // 路線安全用：不受上方路名搜尋、鄉鎮影響（路線會跨鄉鎮），其他條件（嚴重度、天候、型態、期間、時段）照算
    const routeBase = accAll.filter((ev) => app.severities.has(ev.severity) &&
      (!app.weathers.size || app.weathers.has(ev.weatherG)) && (!app.types.size || app.types.has(ev.typeG)));
    const accRoute = (useYears ? routeBase.filter((ev) => R.inPeriodYears(ev, app.period, span.end)) : routeBase).filter(inTime);
    // 道路安全指數：全縣一起算（不受鄉鎮、路名搜尋影響，同一條路在哪裡看分數都一樣）；
    // 件數、嚴重程度跟著期間、嚴重度、天候、型態、時段；趨勢用「不受期間篩選」的資料比近一年 vs 前一年
    const trendEnd = app.period.kind === "year" ? `${app.period.y}-12-31T23:59:59` : lastAccidentTs(accAll);
    const safetyAll = window.HotSafety.scoreRoads(accRoute, routeBase.filter(inTime), trendEnd)
      .map((r) => Object.assign(r, { road: R.normRoad(r.road) })); // 「吉興路1段」→「吉興路一段」，跟其他地方寫法一致
    const keys = app.query ? new Set(acc.map((e) => e.roadKey)) : null;
    const safety = safetyAll.filter((r) => (!app.town || r.town === app.town) && (!keys || keys.has(r.key)));
    // 事故分析：年度趨勢固定看全部年份（不套期間）；鄉鎮比較固定看全部鄉鎮（不套鄉鎮），其他條件照算
    const yearBase = base.filter(inTime);
    const townAll = accAll.filter((ev) => matchAccident(ev, true));
    const townBase = (useYears ? townAll.filter((ev) => R.inPeriodYears(ev, app.period, span.end)) : townAll).filter(inTime);
    return { span, acc, det, roads, hourBase: accNoTime, yearBase, townBase, compare, accRoute, safety, safetyMap: new Map(safetyAll.map((r) => [r.key, r])) };
  }

  // 這個地區車禍資料的最後一筆時間（安全指數算趨勢用；每個地區只算一次）
  const lastTsCache = new Map();
  function lastAccidentTs(list) {
    if (!lastTsCache.has(list)) lastTsCache.set(list, list.reduce((m, e) => (e.ts > m ? e.ts : m), ""));
    return lastTsCache.get(list);
  }

  // ===== 地圖 =====
  function initMap() {
    // 地圖不亂跑：電腦要按住 Ctrl 才用滾輪縮放、手機要兩指才移動，單指照常捲頁面（使用者測試 11/18）
    // 手機、平板（沒有滑鼠）才用手勢套件：單指捲頁面、兩指移地圖。
    // 電腦一律可以直接拖曳；滾輪要先點一下地圖才會縮放（捲網頁時地圖不會突然放大縮小），滑鼠移出地圖就恢復
    const gesture = !!window.leafletGestureHandling && !HOVER;
    map = L.map("map", Object.assign({ preferCanvas: true, maxZoom: 18, scrollWheelZoom: !HOVER }, gesture ? {
      gestureHandling: true,
      gestureHandlingOptions: { text: { touch: "用兩指移動地圖", scroll: "按住 Ctrl＋滾輪縮放地圖", scrollMac: "按住 ⌘＋滾輪縮放地圖" }, duration: 1200 },
    } : {}));
    const home = L.control({ position: "topleft" });
    home.onAdd = () => {
      const b = el("button", "map-home", "回到全景");
      b.type = "button";
      b.title = "地圖拉回一開始的範圍";
      L.DomEvent.disableClickPropagation(b);
      b.addEventListener("click", () => {
        closePopup();
        fitDense();
      });
      return b;
    };
    home.addTo(map);
    // 展示模式開關：比賽現場示範「自動避開」要含模擬／測試事件；正式模式只看真實偵測
    const demoToggle = L.control({ position: "topleft" });
    demoToggle.onAdd = () => {
      const b = el("button", "map-home map-demo" + (app.demo ? " is-on" : ""), app.demo ? "展示模式：開" : "展示模式：關");
      b.type = "button";
      b.title = "展示模式：即時路況圖層與路線自動避開會多看模擬／測試事件（比賽展示用），正式只看真實偵測";
      L.DomEvent.disableClickPropagation(b);
      b.addEventListener("click", () => {
        app.demo = !app.demo;
        b.textContent = app.demo ? "展示模式：開" : "展示模式：關";
        b.classList.toggle("is-on", app.demo);
        setDemoParam(app.demo);
        drawIncidents();
        if (routePanel) routePanel.refresh();
      });
      return b;
    };
    demoToggle.addTo(map);
    if (HOVER) {
      map.on("click focus", () => map.scrollWheelZoom.enable());
      map.getContainer().addEventListener("mouseleave", () => map.scrollWheelZoom.disable());
    }
    // Esri 深灰底圖（免金鑰，雙擊 file:// 打開也不會被擋）
    const ESRI = "https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/";
    const tiles = L.tileLayer(ESRI + "World_Dark_Gray_Base/MapServer/tile/{z}/{y}/{x}", {
      // Esri 深灰底圖在台灣最多到第 16 級；更大就沿用 16 級的圖放大，避免出現「Map data not yet available」灰格子
      maxNativeZoom: 16,
      maxZoom: 18,
      attribution: "Tiles &copy; Esri &mdash; Esri, HERE, Garmin, &copy; OpenStreetMap contributors",
    });
    const labels = L.tileLayer(ESRI + "World_Dark_Gray_Reference/MapServer/tile/{z}/{y}/{x}", { maxNativeZoom: 16, maxZoom: 18, pane: "overlayPane" }).addTo(map);
    // 地名標籤只顯示「目前縮放層級」的圖：Leaflet 換層級時會先把上一層的圖放大頂著、等新圖下載好，
    // 地名一放大就變成整片模糊的大字（例如巨大的「HuaLien」），網路慢或圖卡住時還會一直留在畫面上
    const onlyCurrentLabels = () => {
      const z = labels._tileZoom;
      Object.keys(labels._levels || {}).forEach((k) => (labels._levels[k].el.style.display = Number(k) === z ? "" : "none"));
    };
    labels.on("loading load", onlyCurrentLabels);
    map.on("zoomanim zoomend", onlyCurrentLabels);
    let tileErrorShown = false;
    tiles.on("tileerror", () => {
      if (tileErrorShown) return;
      tileErrorShown = true;
      showMapMsg("地圖底圖載入失敗，請確認網路連線");
    });
    tiles.addTo(map);
    // 熱度圖一直掛在地圖上：leaflet.heat 0.2 在圖層不在地圖上時更新會報錯，放大時改給空資料
    heatLayer = L.heatLayer([], { radius: HEAT.radius, blur: HEAT.blur, maxZoom: POINTS_ZOOM }).addTo(map);
    // 路段圓圈、車禍點、AI 偵測點畫在同一張 canvas：分好幾張的話，最上面那張會把滑鼠點擊全部吃掉，下面的點就點不到。
    // 疊放順序（下→上）由 restack() 控制：路段圓圈 → 車禍點 → AI 偵測點；名次標籤是另一層，在最上面
    [["spotPane", 405], ["vecPane", 410], ["routePane", 415], ["incidentPane", 420], ["rankPane", 425]].forEach(([name, z]) => (map.createPane(name).style.zIndex = z));
    // 斑點圖畫布不接收點擊（點擊由地圖找最近的點），才不會擋住上面的路段圓圈與偵測點
    map.getPane("spotPane").style.pointerEvents = "none";
    // 路線只是畫給人看，不接收點擊，才不會擋住下面的車禍點
    map.getPane("routePane").style.pointerEvents = "none";
    routeLayer = L.layerGroup();
    // bubblingMouseEvents：點到路段圓圈或偵測點時，不要再傳給地圖（不然會同時打開下面車禍點的小卡片）
    const shared = { pane: "vecPane", renderer: L.canvas({ pane: "vecPane" }), bubblingMouseEvents: false };
    PANES.acc = shared;
    PANES.road = shared;
    PANES.det = shared;
    accLayer = new UI.SpotLayer();
    roadLayer = L.layerGroup().addTo(map);
    detLayer = L.layerGroup().addTo(map);
    incidentLayer = L.layerGroup().addTo(map); // 即時路況圖層：不受查詢／篩選影響，只看「未結案」異常事件
    cameraLayer = UI.cameras.create(map, openPopup, {
      canDetect: () => app.persona === "police" && Roles.viewsFor(myRole()).includes("detect"),
      onDetect: (cam) => openDetect(cam),
    });
    legend = UI.legend.create(map);
    weatherLayer = UI.weather.create(map, openPopup);
    sheet = UI.mapSheet.create(map);
    // 手機資料卡：點地圖空白處就收起來（跟電腦版小卡片一樣）
    map.on("preclick", () => sheet.close());
    map.on("moveend", drawAccidents);
    if (window.ResizeObserver) {
      let t = 0;
      new ResizeObserver(() => {
        clearTimeout(t);
        t = setTimeout(() => {
          // 地圖被藏起來（例如切到系統管理畫面）時寬高是 0，這時重畫熱度圖會出錯，等它再出現才量
          const el = $("map");
          if (el.offsetWidth && el.offsetHeight) map.invalidateSize({ pan: false });
        }, 100);
      }).observe($("map"));
    }
    bindSpotEvents();
    map.on("moveend", () => view && drawCameras());
    map.on("moveend", () => weatherLayer.redraw());
    map.on("zoomend", () => view && drawRoads());
    const v = VIEW[app.region];
    map.setView([v[0], v[1]], v[2]);
  }

  const shortTime = (ts) => ts.slice(5, 16).replace("T", " ");

  // 好幾個點疊在一起：小卡片上方「這裡有 N 件，第 1／N 件 ‹ ›」，一件一件看（死亡排前面，再依時間新到舊）
  function stackPopup(list) {
    const byTime = (a, b) => (a.ts < b.ts ? 1 : -1);
    const sorted = list.filter((e) => e.severity === "death").sort(byTime).concat(list.filter((e) => e.severity !== "death").sort(byTime));
    const wrap = el("div", "pop-stack");
    const bar = el("div", "pop-stack__bar");
    const prev = el("button", "pop-stack__btn", "‹");
    const next = el("button", "pop-stack__btn", "›");
    prev.type = next.type = "button";
    prev.setAttribute("aria-label", "上一件");
    next.setAttribute("aria-label", "下一件");
    const label = el("span", "pop-stack__label");
    bar.append(prev, label, next);
    const body = el("div");
    wrap.append(bar, body);
    let i = 0;
    const show = () => {
      const deaths = sorted.filter((e) => e.severity === "death").length;
      label.textContent = `這個位置有 ${sorted.length} 件${deaths ? `（死亡 ${deaths} 件）` : ""}・第 ${i + 1}／${sorted.length} 件`;
      body.replaceChildren(accPopup(sorted[i]));
    };
    prev.addEventListener("click", () => { i = (i - 1 + sorted.length) % sorted.length; show(); });
    next.addEventListener("click", () => { i = (i + 1) % sorted.length; show(); });
    show();
    return wrap;
  }

  function accPopup(ev) {
    const box = el("div", "pop");
    const head = el("div", "pop__head");
    head.append(el("span", `pop__badge pop__badge--${ev.severity}`, ev.severity === "death" ? "死亡事故" : "受傷事故"), el("span", "pop__time", ev.ts.replace("T", " ")));
    const dl = el("dl", "pop__rows");
    [["地點", ev.place], ["確切位置", ev.spot], ["路段", ev.roadKey], ["肇因", ev.cause], ["傷亡", `死亡 ${ev.deaths}、受傷 ${ev.injuries}`], ["天候", ev.weather], ["事故型態", ev.type]]
      .forEach(([k, v]) => dl.append(el("dt", null, k), el("dd", null, v || "—")));
    box.append(head, dl);
    return box;
  }

  // AI 偵測正確率卡片：大數字＋綠紅進度條（正確／誤判）＋確認筆數
  function renderAccuracy(box, c) {
    const bar = el("div", "acc-card__bar");
    const ok = el("i", "acc-card__ok");
    ok.style.width = `${c.correctPct}%`;
    bar.append(ok);
    bar.hidden = c.value === "—";
    box.replaceChildren(el("span", null, "AI 偵測正確率（交通警察隊確認）"), el("b", null, c.value), bar, el("small", null, c.detail));
    if (c.hint) box.append(el("small", "acc-card__hint", c.hint));
  }

  // 交通警察隊看截圖後確認：判斷正確／誤判／看不清楚（看不清楚不列入正確率）
  // 只看「本筆」那一個框：種類對不對、在不在圍籬內、是不是真的停留；其他框不用管
  const VERIFY_TOAST = {
    correct: "已確認：AI 判斷正確",
    wrong: "已確認：AI 誤判（系統管理員可在誤報清單把它從地圖隱藏）",
    unclear: "已記下：看不清楚，這筆不列入正確率",
  };
  function verifyBox(ev, onDone) {
    const box = el("div", "verify");
    const kind = D.KIND_SCOPE[ev.kind] || F.KIND_LABEL[ev.kind] || "物體";
    const claim = el("p", "verify__claim");
    claim.append("AI 判斷：圍籬內有「", el("b", null, kind), "」停留超過設定秒數。");
    if (D.hasTargetMark(ev)) claim.append("只看截圖中", el("b", null, "紅色粗框、標「本筆」"), "的那一個，其他框不用管。");
    else if (D.BOX_LABEL[ev.kind]) claim.append("只看截圖中標示「", el("b", null, D.BOX_LABEL[ev.kind]), "」的紅框，其他框不用管。");
    const checks = el("ul", "verify__checks");
    ["種類對嗎？", "在圍籬（畫的範圍）裡面嗎？", "真的停在那裡，不是剛好經過？"].forEach((t) => checks.append(el("li", null, t)));
    box.append(claim, el("p", "verify__q", "三個都對才按「判斷正確」："), checks);
    const btns = el("div", "verify__btns");
    const msg = el("p", "pop__note");
    const make = (verdict, text, cls) => {
      const b = el("button", `verify__btn ${cls}${ev.verdict === verdict ? " is-on" : ""}`, text);
      b.type = "button";
      b.addEventListener("click", async () => {
        btns.querySelectorAll("button").forEach((x) => (x.disabled = true));
        msg.textContent = "儲存中…";
        try {
          const updated = Object.assign({}, ev, await window.HotData.auth.verify(ev.id, verdict) || {});
          applyUpdate(updated);
          refreshAccuracy();
          showToast(VERIFY_TOAST[verdict]);
          if (onDone) onDone(updated); // 小卡片不關：重畫判斷結果，補填表單打到一半的字還在
        } catch (err) {
          msg.textContent = "確認失敗：" + err.message;
          btns.querySelectorAll("button").forEach((x) => (x.disabled = false));
        }
      });
      return b;
    };
    btns.append(make("correct", "✓ 判斷正確", "is-ok"), make("wrong", "✗ 誤判", "is-bad"), make("unclear", "？ 看不清楚（不列入計算）", "is-unclear"));
    box.append(btns, msg);
    return box;
  }

  // 正確率由資料庫算（含已標誤報的事件）；失敗就留著 null，畫面改用看得到的資料算
  async function refreshAccuracy() {
    data.accuracy = await window.HotData.accuracy();
    if (view && P.visibility(app.persona).panels.detPanel) renderPanels();
  }

  const verdictText = (ev) => (ev.verdict ? `${D.VERDICT_LABEL[ev.verdict]}（${ev.verifiedBy}${ev.verifiedAt ? "・" + ev.verifiedAt.slice(5, 16).replace("T", " ") : ""}）` : "待確認");

  function detPopup(ev) {
    const box = el("div", "pop");
    const head = el("div", "pop__head");
    head.append(el("span", `pop__badge pop__badge--${ev.kind}`, F.KIND_LABEL[ev.kind]), el("span", "pop__time", ev.ts.replace("T", " ")));
    // 跟老師說的「掛號」比喻一樣：偵測當下 AI 自動寫入的欄位，跟事後由交通警察隊補填的欄位分開列
    const cam = CAM.cameraName(ev.camera);
    const auto = [
      ["時間", ev.ts.replace("T", " ")],
      ["種類", F.KIND_LABEL[ev.kind]],
      ["地址", D.shortAddress(ev)],
      ["GPS", `${ev.lat.toFixed(6)}, ${ev.lon.toFixed(6)}`],
      ...(D.weatherText(ev) ? [["天氣", D.weatherText(ev)]] : []),
      ...(cam ? [["監視器", cam]] : []),
      ...(ev.place && !cam && ev.place !== D.shortAddress(ev) && !/^\d+號,/.test(ev.place) ? [["攝影機地點", ev.place]] : []),
      ...(persona().showConfidence ? [["信心分數", Math.round(ev.confidence * 100) + "%"]] : []),
      ["來源", { real: "AI 實際偵測", sim: "模擬資料", test: "AI 偵測（測試時記的）" }[ev.source] || ev.source],
    ];
    const filled = [
      ["傷亡", ev.deaths === null && ev.injuries === null ? "待補填" : `死亡 ${ev.deaths ?? "—"}、受傷 ${ev.injuries ?? "—"}`],
      ["肇因", ev.cause || "待補填"],
      ["事故型態", ev.accidentType || (ev.filledBy ? "—" : "待補填")],
      ...(ev.source !== "sim" ? [["AI 判斷", verdictText(ev)]] : []),
      ...(ev.filledBy ? [["補填者", D.fillText(ev)]] : []),
    ];
    const section = (title, list, cls) => {
      box.append(el("div", `pop__sec ${cls}`, title));
      const dl = el("dl", "pop__rows");
      list.forEach(([k, v]) => {
        const dd = el("dd", null, v || "—");
        if (k === "AI 判斷") dd.dataset.verdictRow = "1";
        dl.append(el("dt", null, k), dd);
      });
      box.append(dl);
    };
    box.append(head);
    section("AI 偵測當下自動寫入", auto, "pop__sec--auto");
    section("事後人工補填（交通警察隊）", filled, "pop__sec--fill");
    if (ev.source !== "sim" && ev.snapshot) {
      const img = el("img", "pop__shot");
      img.alt = "警報截圖";
      img.src = ev.snapshot;
      img.onerror = () => img.replaceWith(el("p", "pop__note", "截圖檔遺失"));
      box.append(UI.zoomable(img));
    } else {
      box.append(el("p", "pop__note", ev.source !== "sim" ? "截圖檔遺失" : "模擬資料，無截圖"));
    }
    if (app.persona === "police" && ev.source !== "sim" && Roles.canFill(myRole())) {
      const slot = el("div");
      const put = (cur) => {
        slot.replaceChildren(verifyBox(cur, put));
        const dd = box.querySelector("[data-verdict-row]");
        if (dd) dd.textContent = verdictText(cur);
      };
      put(ev);
      box.append(slot);
    }
    if (app.persona === "police") {
      if (Roles.canFill(myRole())) box.append(UI.fillForm(ev, fillCauses(), (v) => saveFill(ev, v)));
      else if (!session) box.append(el("p", "pop__note", "交通警察隊登入後可以在這裡補填傷亡與肇因"));
    }
    if (Roles.canDismiss(myRole())) {
      const btn = el("button", "pop__danger", "從地圖上隱藏（誤報）");
      btn.type = "button";
      btn.title = "不是真的事件（例如測試、拍到別的東西）才按";
      btn.addEventListener("click", () => {
        btn.disabled = true;
        window.HotData.auth.dismiss(ev.id, true)
          .then((updated) => {
            applyUpdate(Object.assign({}, ev, updated || {}, { dismissed: true }));
            closePopup();
            showToast("已標為誤報，可在「系統管理」的誤報清單復原");
          })
          .catch((err) => {
            btn.disabled = false;
            btn.textContent = "失敗：" + err.message;
          });
      });
      box.append(btn, el("p", "pop__dismiss-note", "跟上面的「誤判」不同：誤判只是記下 AI 判斷錯了，點還留在地圖上、算進正確率；隱藏是整筆不給一般人看。隱藏後系統管理員可在「誤報清單」復原，每次操作都記在「補填紀錄」。"));
    }
    return box;
  }

  // 補填肇因清單：花蓮歷史車禍最常見的肇因（資料還沒載入就先空著，只能選「其他」）
  function fillCauses() {
    if (!fillCausesCache && data.accidents.hualien) {
      fillCausesCache = A.topCauses(data.accidents.hualien, FILL_CAUSES_N).top.map((x) => x.cause);
    }
    return fillCausesCache || [];
  }

  async function saveFill(ev, values) {
    const updated = await window.HotData.auth.fill(ev.id, values);
    if (!updated) throw new Error("回傳資料不完整");
    applyUpdate(updated);
    openPopup(updated.lat, updated.lon, detPopup(updated)); // 重開小卡片，顯示補填者與新內容
    showToast(`已補填：${D.shortAddress(updated) || updated.place}`);
  }

  // 偵測事件被補填、標誤報或復原（自己或其他人）：換掉／拿掉／加回那筆再重畫
  function applyUpdate(ev) {
    const i = data.detections.findIndex((e) => e.id === ev.id);
    if (ev.dismissed) {
      if (i < 0) return;
      data.detections.splice(i, 1);
    } else {
      R.annotateDetections([ev]);
      if (i < 0) data.detections.push(ev);
      else data.detections[i] = ev;
    }
    if (app.region === "hualien" && app.persona !== "admin") render();
  }

  // 登入狀態改變：決定能看哪些畫面、預設畫面；里長自動選自己的鄉鎮
  async function setSession(state) {
    session = state;
    renderAuth();
    renderRange();
    stopPlay(true);
    closePopup(); // 小卡片要重開才會出現／收起補填表單
    app.persona = Roles.defaultView(myRole());
    app.selectedRoadKey = null;
    // 換人登入／登出：上一個人選的鄉鎮不要留著（里長下面會再選回自己的）
    if (app.town || app.village) {
      app.town = "";
      app.village = "";
      $("townSel").value = "";
      fillVillages();
    }
    if (myRole() === "mayor" && session.town) {
      if (app.region !== "hualien") {
        $("regionSel").value = "hualien";
        await switchRegion("hualien");
      }
      if (R.towns(data.accidents.hualien || []).includes(session.town)) {
        app.town = session.town;
        app.village = "";
        $("townSel").value = session.town;
        fillVillages();
        render();
        if (view) fitTo(view.acc.length ? view.acc : view.det, 14);
        return;
      }
    }
    render();
  }
  function renderAuth() {
    UI.login.render($("authBox"), session, {
      openLogin: () => loginDialog.open(),
      signOut: () => window.HotData.auth.signOut().then(() => setSession(null)),
    });
  }


  const POPUP_OPTS = { className: "hot-popup", maxWidth: 300, offset: [0, -4], autoPanPaddingTopLeft: [60, 20] };
  const TIP_OPTS = { direction: "top", offset: [0, -6], className: "hot-tip" };

  function drawAccidents() {
    if (!view) return;
    // 斑點圖：每件事故一個點；熱度圖：不論縮放都只畫熱度（兩種畫面才看得出差別）
    const zoom = map.getZoom();
    if (app.accView === "safety") { // 安全指數畫面只畫路段圓圈，車禍點不畫（不然太擠）
      heatLayer.setLatLngs([]);
      map.removeLayer(accLayer);
      accDrawn = null;
      return;
    }
    const spot = app.accView === "spot";
    const showPts = spot;
    // 資料、縮放、身分、選取的路段都沒變就不用重算（平移地圖由斑點圖層自己重畫）
    const key = { view, spot, zoom, showPts, persona: app.persona, sel: app.selectedRoadKey };
    if (accDrawn && Object.keys(key).every((k) => accDrawn[k] === key[k])) return;
    accDrawn = key;
    heatLayer.setLatLngs(showPts ? [] : view.acc.map((e) => [e.lat, e.lon, HEAT.intensity]));
    if (!showPts) {
      map.removeLayer(accLayer);
      return;
    }
    const scale = R.spotScale(zoom); // 縮小時點小一點，才不會糊成一片
    const sel = app.selectedRoadKey;
    // 死亡事故後畫（疊在最上面）、點大一點，才不會被一大片受傷事故蓋住
    const ordered = view.acc.filter((e) => e.severity !== "death").concat(view.acc.filter((e) => e.severity === "death"));
    accLayer.setItems(ordered.map((ev) => {
      const dim = sel && ev.roadKey !== sel;
      return {
        lat: ev.lat,
        lon: ev.lon,
        r: Math.max(2, (5.5 + (ev.severity === "death" ? 2.5 : 0)) * scale),
        fill: UI.sevColor(ev.severity, F.hourOf(ev.ts)), // 白天淺、晚上深
        alpha: dim ? 0.15 : 0.95,
        ring: ev.severity === "death", // 死亡點加白框：色弱的人也分得出死亡和受傷
        ref: ev,
      };
    }));
    if (!map.hasLayer(accLayer)) accLayer.addTo(map);
  }

  // 斑點圖的點不是 Leaflet 物件：點擊、滑鼠移過時由地圖找最近的點
  function bindSpotEvents() {
    let spotTip = null;
    let pending = null;
    let raf = 0;
    const pickingRoute = () => map.getContainer().classList.contains("is-picking");
    map.on("click", (e) => {
      if (!map.hasLayer(accLayer) || pickingRoute()) return;
      const hit = accLayer.hit(e.containerPoint, HOVER ? 3 : 10); // 手指比滑鼠粗，容許誤差大一點
      const hits = accLayer.hitAll(e.containerPoint, HOVER ? 3 : 10);
      if (hit && hits.length > 1) openPopup(hits[0].lat, hits[0].lon, stackPopup(hits.map((h) => h.ref)));
      else if (hit) openPopup(hit.lat, hit.lon, accPopup(hit.ref));
    });
    if (!HOVER) return; // 手機沒有「滑鼠移過」
    const hideTip = () => {
      if (spotTip && map.hasLayer(spotTip)) map.removeLayer(spotTip);
      map.getContainer().classList.remove("is-over-spot");
    };
    // 滑鼠移動很頻繁，每一畫格最多找一次最近的點
    map.on("mousemove", (e) => {
      pending = e.containerPoint;
      if (raf) return;
      raf = requestAnimationFrame(() => {
        raf = 0;
        const hit = map.hasLayer(accLayer) ? accLayer.hit(pending, 2) : null;
        if (!hit) return hideTip();
        map.getContainer().classList.add("is-over-spot");
        if (!spotTip) spotTip = L.tooltip(Object.assign({}, TIP_OPTS, { offset: [0, -8] }));
        spotTip.setLatLng([hit.lat, hit.lon]).setContent(el("span", null, `${shortTime(hit.ref.ts)}　${hit.ref.cause}`));
        if (!map.hasLayer(spotTip)) spotTip.addTo(map);
      });
    });
    map.on("mouseout", hideTip);
  }


  // 同一張 canvas 依加入順序疊放；每次重畫完把路段圓圈壓到最下面、AI 偵測點拉到最上面
  function restack() {
    roadLayer.eachLayer((l) => l instanceof L.Path && l.bringToBack());
    detLayer.eachLayer((l) => l instanceof L.Path && l.bringToFront());
  }

  const legendState = () => ({
    persona: app.persona, metric: app.metric, region: app.region, accView: app.accView, road: !!app.selectedRoadKey || !!app.query,
    weather: $("weatherToggle").checked && app.region === "hualien",
  });

  // ===== 道路安全指數 =====
  const SAFETY_COLOR = { danger: "#5a189a", warn: "#9d4edd", safe: "#e0aaff" };
  const SAFETY_TEXT = "危險度 0～100，越高越危險：事故件數 40%＋嚴重程度（死亡×30、受傷×1）50%＋近一年趨勢 10%。危險度最高的前 10% 路段標「危險」，接下來 30% 標「注意」";
  const danger = (r) => (r.score === null ? null : 100 - r.score); // 安全指數反過來，一般人比較直覺

  function safetyPopup(r) {
    const S = window.HotSafety;
    const box = el("div", "pop");
    box.append(el("div", "pop__head", `${r.town} ${r.road}`));
    const big = el("p", `safety-big is-${r.level.key}`);
    big.append(el("b", null, r.score === null ? "—" : String(danger(r))), el("span", null, r.score === null ? "資料不足（少於 3 件）" : `・${r.level.label}（危險度，越高越危險）`));
    box.append(big);
    const dl = el("dl", "pop__rows");
    const pct = (p) => `${Math.round(p * 100)}%`;
    [
      ["出事次數", `${r.count.toLocaleString()} 件${r.parts ? `（比 ${pct(r.parts.count)} 的路段多）` : ""}`],
      ["嚴重程度", `死亡 ${r.deaths} 人、受傷 ${r.injuries.toLocaleString()} 人`],
      ["近期趨勢", S.trendText(r.trend)],
    ].forEach(([k, v]) => dl.append(el("dt", null, k), el("dd", null, v)));
    box.append(dl, el("p", "pop__note", SAFETY_TEXT));
    return box;
  }

  function drawSafety() {
    const rows = view.safety.filter((r) => r.score !== null);
    const max = rows.reduce((m, r) => Math.max(m, r.count), 0);
    const zoom = map.getZoom();
    const scale = R.zoomScale(zoom);
    const rankOf = new Map(rows.slice(0, 10).map((r, i) => [r.key, i + 1]));
    R.visibleRoads(rows, zoom, null).forEach((r) => {
      const color = SAFETY_COLOR[r.level.key];
      const m = L.circleMarker([r.lat, r.lon], {
        ...PANES.road,
        radius: Math.max(6, Math.round(R.circleRadius(r.count, max) * scale)),
        // 等級除了紫色深淺，也用外框分：危險＝白色粗框、注意＝白色虛線、安全＝沒有框（色弱也分得出來）
        ...(r.level.key === "danger" ? { color: "#ffffff", weight: 3 } : r.level.key === "warn" ? { color: "#ffffff", weight: 2, dashArray: "4 4" } : { color, weight: 1 }),
        fillColor: color, fillOpacity: 0.55,
      });
      m.bindTooltip(() => el("span", null, `${r.town} ${r.road}：危險度 ${danger(r)}・${r.level.label}`), TIP_OPTS);
      m.on("click", () => openPopup(r.lat, r.lon, safetyPopup(r)));
      m.addTo(roadLayer);
      const rank = rankOf.get(r.key);
      if (rank) {
        const icon = L.divIcon({ className: "road-rank" + UI.medalClass(rank), html: el("span", null, String(rank)), iconSize: [22, 22] });
        L.marker([r.lat, r.lon], { icon, pane: "rankPane", keyboard: false })
          .on("click", () => openPopup(r.lat, r.lon, safetyPopup(r)))
          .addTo(roadLayer);
      }
    });
    restack();
  }

  // 沒有右側排行的畫面（交通警察隊）：安全指數排行放地圖下方
  function renderSafetyPanel() {
    const box = $("safetyPanel");
    box.hidden = app.accView !== "safety" || P.visibility(app.persona).panels.rankPanel; // 交通警察隊沒有右側排行：切到安全指數時放這裡
    if (box.hidden || !view) return;
    box.replaceChildren(el("h2", "safety-panel__title", "最該優先改善的路段"));
    safetyList(box);
  }

  // 安全指數前 10 名（越低越危險）
  function safetyList(box) {
    const all = view.safety.filter((r) => r.score !== null);
    const rows = all.slice(0, 10);
    box.append(el("p", "safety-panel__note", `把出事次數、死傷（死亡特別加重）、近一年有沒有變多一起算成「危險度」0～100，越高越該先改善，所以不一定是出事最多的路排第一。` +
      (all.length > 10 ? `前 10 名（共 ${all.length.toLocaleString()} 條有分數）` : `共 ${all.length} 條有分數`)));
    if (!rows.length) {
      box.append(el("p", "search__hint", "這個條件下沒有足夠的事故資料（每條路段至少要 3 件才會計算）"));
      return;
    }
    const ol = el("ol", "safety-list");
    rows.forEach((r, i) => {
      const b = el("button", "safety-item" + UI.medalClass(i + 1) + (r.key === app.safetyPick ? " is-on" : ""));
      b.type = "button";
      const arrow = r.trend.recent > r.trend.prev ? "↑" : r.trend.recent < r.trend.prev ? "↓" : "→";
      b.append(
        el("span", "safety-item__no", String(i + 1)),
        el("span", "safety-item__name", `${r.town} ${r.road}`),
        el("span", `safety-item__score is-${r.level.key}`, `危險度 ${danger(r)}・${r.level.label}`),
        el("span", "safety-item__sub", `${r.count.toLocaleString()} 件・死亡 ${r.deaths}・受傷 ${r.injuries.toLocaleString()}・趨勢 ${arrow}`),
      );
      b.addEventListener("click", () => {
        app.safetyPick = r.key;
        box.querySelectorAll(".safety-item.is-on").forEach((x) => x.classList.remove("is-on"));
        b.classList.add("is-on");
        map.setView([r.lat, r.lon], Math.max(map.getZoom(), 15));
        openPopup(r.lat, r.lon, safetyPopup(r));
        UI.showMap($("map"));
      });
      const li = el("li");
      li.append(b);
      ol.append(li);
    });
    box.append(ol, el("p", "safety-panel__note safety-panel__how", SAFETY_TEXT));
  }

  // 查路名時：查到的車禍裡最常出事的 3 個路口／門牌，地圖上標「熱點」，第 1 名直接寫出來
  function drawSearchSpots() {
    if (!app.query || app.selectedRoadKey || !view.acc.length) return;
    UI.topSpotsByTown(view.acc).forEach((sp, i) => {
      const icon = L.divIcon({ className: "spot-pin" + (i === 0 ? " spot-pin--top" : ""), html: el("span", null, `熱點${i + 1}`), iconSize: [46, 20] });
      const mk = L.marker([sp.lat, sp.lon], { icon, pane: "rankPane", keyboard: false, zIndexOffset: 2000 - i })
        .bindTooltip(() => el("span", null, `熱點${i + 1}＝這條路第 ${i + 1} 常出事的地方：${sp.label}（${sp.count} 件）`), Object.assign({}, TIP_OPTS, { permanent: i === 0, direction: "top", offset: [0, -12] }))
        .addTo(roadLayer);
      if (i === 0) mk.openTooltip();
    });
  }

  function drawRoads() {
    roadLayer.clearLayers();
    if (app.accView === "safety") return drawSafety(); // 安全指數畫面：每種身分都看路段安全等級
    drawSearchSpots();
    if (!persona().layers.roads || !app.selectedRoadKey) return;
    const max = view.roads.reduce((m, r) => Math.max(m, r.value), 0);
    const zoom = map.getZoom();
    const scale = R.zoomScale(zoom);
    const rankOf = new Map(view.roads.slice(0, 10).map((r, i) => [r.key, i + 1]));
    view.roads.filter((r) => r.key === app.selectedRoadKey).forEach((r) => {
      const selected = r.key === app.selectedRoadKey;
      const color = UI.TIER_COLOR[r.tier];
      const radius = Math.max(6, Math.round(R.circleRadius(r.value, max) * scale));
      const m = L.circleMarker([r.lat, r.lon], {
        ...PANES.road,
        radius,
        color: selected ? "#ffffff" : color,
        weight: selected ? 3 : 1,
        fillColor: color,
        fillOpacity: 0.45,
      });
      m.bindTooltip(() => {
        const box = el("div");
        box.append(el("b", null, `${r.town} ${r.road}`), el("div", null, `${r.count.toLocaleString()} 件・死亡 ${r.deaths}・受傷 ${r.injuries}`));
        if (r.topCause) box.append(el("div", null, `常見肇因：${r.topCause}`));
        if (r.topSpots.length) box.append(el("div", null, `最常出事：${R.spotsText(r.topSpots)}`));
        return box;
      }, TIP_OPTS);
      m.on("click", () => pickRoad(r.key));
      m.addTo(roadLayer);
      // 前 10 名在圓圈中間寫名次，對應右邊排行榜
      const rank = rankOf.get(r.key);
      if (rank) {
        const icon = L.divIcon({ className: "road-rank" + UI.medalClass(rank) + (selected ? " is-on" : ""), html: el("span", null, String(rank)), iconSize: [22, 22] });
        L.marker([r.lat, r.lon], { icon, pane: "rankPane", interactive: true, keyboard: false })
          .on("click", () => pickRoad(r.key))
          .bindTooltip(() => el("span", null, `${rank}. ${r.town} ${r.road}（${r.count.toLocaleString()} 件）`), TIP_OPTS) // 路名來自外部資料，用 DOM 節點不用字串
          .addTo(roadLayer);
      }
      // 選到的路段：在最常出事的路口／門牌上標出位置
      if (selected) {
        r.topSpots.forEach((sp, i) => {
          const icon = L.divIcon({ className: "spot-pin", html: el("span", null, `熱點${i + 1}`), iconSize: [46, 20] });
          L.marker([sp.lat, sp.lon], { icon, pane: "rankPane", keyboard: false })
            .bindTooltip(() => el("span", null, `${R.spotLabel(sp.spot)}（${sp.count} 件）`), TIP_OPTS)
            .addTo(roadLayer);
        });
      }
    });
    restack();
  }

  // 偵測時間 → 「今天」「昨天」「3 天前」「11-03」
  function agoText(ts) {
    const today = D.taiwanDate();
    const day = ts.slice(0, 10);
    if (day === today) return "今天";
    const diff = Math.round((Date.parse(today) - Date.parse(day)) / 86400000);
    if (diff === 1) return "昨天";
    if (diff > 1 && diff < 30) return `${diff} 天前`;
    return day.slice(5);
  }

  function drawDetections() {
    detLayer.clearLayers();
    if (!persona().layers.detections) return;
    view.det.forEach((ev) => {
      const color = UI.KIND_COLOR[ev.kind];
      const sim = ev.source === "sim";
      const testing = ev.source === "test";
      // 真實事件：實心＋白框；模擬資料：空心虛線；測試資料：半透明＋灰框（才不會搶走真實事件的注意力）
      const look = sim
        ? { fillOpacity: 0.15, color, weight: 2, dashArray: "3 3" }
        : testing ? { fillOpacity: 0.45, color: "#9aa5b1", weight: 2, dashArray: "1 3" }
          : { fillOpacity: 0.95, color: "#ffffff", weight: 2 };
      const style = Object.assign({ radius: 8, fillColor: color }, look, PANES.det);
      const m = L.circleMarker([ev.lat, ev.lon], style);
      const ago = agoText(ev.ts);
      m.bindTooltip(() => el("span", null, `${sim ? "［模擬］" : testing ? "［測試］" : ""}${ago}（${shortTime(ev.ts)}）　${F.KIND_LABEL[ev.kind]}`), TIP_OPTS);
      if (!sim && ago === "今天") { // 今天的偵測：旁邊寫「今天」，一眼看出是現在的事
        L.marker([ev.lat, ev.lon], { icon: L.divIcon({ className: "det-today", html: el("span", null, "今天"), iconSize: [38, 18], iconAnchor: [-8, 22] }), interactive: false, keyboard: false }).addTo(detLayer);
      }
      m.on("click", () => focusDetection(ev)); // 先放大到街道，交通警察隊才看得清楚、好判斷
      m.on("mouseover", () => m.setStyle({ radius: 12 }));
      m.on("mouseout", () => m.setStyle(style));
      m.addTo(detLayer);
    });
    restack();
  }

  // 展示模式開關狀態存進網址（?demo=1），分享網址或重新整理都會記得
  function setDemoParam(on) {
    const url = new URL(location.href);
    if (on) url.searchParams.set("demo", "1");
    else url.searchParams.delete("demo");
    history.replaceState(null, "", url);
  }

  // 即時路況圖層：地圖上直接看到目前「未結案」的異常事件，不用查路線；展示模式會多看模擬／測試事件
  function drawIncidents() {
    incidentLayer.clearLayers();
    if (app.region !== "hualien") return;
    Route.activeIncidents(data.detections, { demo: app.demo }).forEach((ev) => {
      const m = L.circleMarker([ev.lat, ev.lon], {
        pane: "incidentPane",
        renderer: L.svg({ pane: "incidentPane" }),
        radius: 11,
        color: "#ffffff",
        weight: 2,
        fillColor: "#ff4fd8",
        fillOpacity: 0.55,
        dashArray: ev.source === "real" ? null : "4 3", // 模擬／測試事件虛線框，跟真實事件分開
      });
      m.bindTooltip(() => el("span", null, `即時路況：${agoText(ev.ts)}　${F.KIND_LABEL[ev.kind]}${ev.source !== "real" ? `［${SOURCE_LABEL[ev.source]}］` : ""}`), TIP_OPTS);
      m.on("click", () => openPopup(ev.lat, ev.lon, detPopup(ev)));
      m.addTo(incidentLayer);
    });
  }

  function drawCameras() {
    const mode = persona().layers.cameras;
    // 「顯示攝影機」開關只在交通警察隊的篩選列；其他畫面一律顯示公路局監視器
    const visible = app.region === "hualien" && !!mode && (mode !== "all" || app.showCameras);
    const bounds = map.getBounds().pad(0.2);
    const cams = CAM.camerasFor(CAM.withStats(CAM.ALL, data.detections), mode);
    // 縮小只顯示代表性的監視器，放大到街道才顯示畫面範圍內全部（花蓮有兩百多支）
    // 正在偵測的那台不論縮放都顯示
    const shown = CAM.visibleCameras(cams, map.getZoom(), (c) => bounds.contains([c.lat, c.lon]));
    const on = detecting && cams.find((c) => c.id === detecting.id);
    if (on && !shown.includes(on)) shown.push(on);
    const chosen = detectView && detectView.selected();
    const pickedId = detecting ? detecting.id : chosen ? chosen.id : "";
    const picked = pickedId && cams.find((c) => c.id === pickedId);
    if (picked && !shown.includes(picked)) shown.push(picked);
    cameraLayer.update(shown, visible, detecting ? detecting.id : "", pickedId);
  }

  // ===== 側邊面板 =====
  function setLabel(id, text, dotClass) {
    $(id).replaceChildren(...(dotClass ? [el("i", "dot " + dotClass)] : []), el("span", null, text));
  }

  function renderCards() {
    const delta = $("statDelta");
    delta.className = "card__delta";
    delta.textContent = "";
    if (app.persona === "police") {
      const today = D.taiwanDate();
      setLabel("statTotalLabel", "偵測件數（目前條件）");
      setLabel("statDeathsLabel", "待補填");
      setLabel("statInjuriesLabel", "今天新增");
      $("statTotal").textContent = view.det.length.toLocaleString();
      $("statDeaths").textContent = view.det.filter(D.isPending).length.toLocaleString();
      $("statInjuries").textContent = view.det.filter((e) => e.ts.slice(0, 10) === today).length.toLocaleString();
      return;
    }
    setLabel("statTotalLabel", hasYears() ? `車禍件數・${periodText()}` : "車禍件數");
    setLabel("statDeathsLabel", "死亡人數", "dot--death");
    setLabel("statInjuriesLabel", "受傷人數", "dot--injury");
    $("statTotal").textContent = view.acc.length.toLocaleString();
    $("statDeaths").textContent = view.acc.reduce((s, e) => s + (e.deaths || 0), 0).toLocaleString();
    $("statInjuries").textContent = view.acc.reduce((s, e) => s + (e.injuries || 0), 0).toLocaleString();
    if (!view.compare || !view.acc.length) return; // 查不到東西時不寫「增加 0 件（+0%）」
    if (view.compare.previous === null) {
      delta.textContent = "沒有更早的資料可以比較";
      return;
    }
    const diff = view.compare.current - view.compare.previous;
    const pct = view.compare.previous ? Math.round((diff / view.compare.previous) * 100) : 0;
    const than = app.period.kind === "year" ? `比 ${app.period.y - 1 - ROC} 年` : `比前 ${app.period.n} 年`;
    delta.textContent = `${than}${diff >= 0 ? "增加" : "減少"} ${Math.abs(diff).toLocaleString()} 件（${diff >= 0 ? "+" : ""}${pct}%）`;
    delta.classList.add(diff > 0 ? "is-up" : "is-down");
  }

  function renderPanels() {
    const vis = P.visibility(app.persona);
    Object.entries(vis.panels).forEach(([id, on]) => ($(id).hidden = !on));
    if (vis.panels.rankPanel) {
      // 兩份排行放同一個面板、用頁籤切換：「事故最多」只看次數；「最該優先改善」再加上嚴重程度與趨勢
      const safetyTab = app.rankTab === "safety" || isSimple(); // 簡易模式只留一份「最危險的路」
      document.querySelectorAll("#rankTabs button").forEach((b) => setPressed(b, (b.dataset.rank === "safety") === safetyTab));
      $("rankCount").hidden = safetyTab;
      $("rankSafety").hidden = !safetyTab;
      if (safetyTab) {
        $("rankSafety").replaceChildren();
        safetyList($("rankSafety"));
      } else {
        const n = view.roads.length;
        const notes = [`依${R.METRIC_LABEL[app.metric]}排名，點一條路會在地圖上標出它和最常出事的地方。` +
          (n > 10 ? `前 10 名（共 ${n.toLocaleString()} 條出事 ${app.minCount} 次以上）` : `共 ${n} 條出事 ${app.minCount} 次以上`) +
          "。這裡只看件數；要看「該先改善哪條」請按「最該優先改善」（再加上死傷和趨勢）"];
        if (app.village) notes.push("車禍資料沒有里別，路段以鄉鎮統計；里別只篩選 AI 偵測事件");
        UI.rankings.render($("rankList"), $("rankNote"), view.roads, { metric: app.metric, selectedKey: app.selectedRoadKey, note: notes.join("。") }, pickRoad);
      }
      $("csvBtn").disabled = safetyTab ? !view.safety.some((r) => r.score !== null) : !view.roads.length;
      // AI 分析：只有登入的公路局、系統管理員看得到（後台也會再核對身分）
      $("aiBtn").hidden = !(myRole() === "mayor" || myRole() === "admin");
      $("aiBtn").disabled = !view.acc.length;
    }
    if (vis.panels.detPanel) {
      const acc = data.accuracy || D.accuracy(data.detections);
      const lv = D.listView(view.det, { verifyOnly: app.verifyOnly, shown: app.detShown });
      $("detNote").textContent = app.region !== "hualien" ? "這個地區沒有 AI 偵測資料"
        : `${app.verifyOnly ? "待確認" : "共"} ${lv.total.toLocaleString()} 筆，顯示最新 ${lv.items.length} 筆`;
      $("verifyOnly").checked = app.verifyOnly;
      renderAccuracy($("detAccuracy"), D.accuracyCard(acc));
      UI.detList.render($("detList"), lv.items, focusDetection, app.verifyOnly ? "這個條件下沒有待確認的偵測事件，都確認完了" : "");
      $("detMore").hidden = !lv.more;
      $("detMore").textContent = `顯示更多（還有 ${lv.more.toLocaleString()} 筆）`;
    }
    if (vis.panels.searchPanel) {
      const periodLabel = hasYears() ? periodText() : "";
      UI.search.render($("searchBody"), $("searchTitle"), {
        query: app.query, acc: view.acc, det: view.det, periodLabel, safety: view.safetyMap,
        groups: searchGroups(), picked: app.roadPick, onPick: pickSearchRoad,
        suggestions: app.query && !view.acc.length && !view.det.length ? suggestFor(app.query) : [], onSuggest: runSearch,
      });
    }
    if (vis.panels.analysisBox) renderAnalysis();
  }

  // ===== 事故分析：一個框、六個分頁（老師 11/9：管理單位和民眾關心的數據做成圖）=====
  let ANA_TEAL = "#48c3ac", ANA_TOP = "#f2f6fa", ANA_SEL = "#38bdf8"; // 紅色只留給死亡、黃色只留給受傷；前幾名用白色，選中的鄉鎮用天藍色
  const TICK = { color: "#a2b0c0" };
  const GRID = { color: "rgba(255,255,255,0.08)" };
  const cssVar = (name) => getComputedStyle(document.documentElement).getPropertyValue(name).trim();
  // 圖表顏色跟著畫面風格（深色／淺色／高對比）
  function themeCharts() {
    const light = document.documentElement.dataset.theme === "light";
    const printing = document.documentElement.dataset.printing === "1";
    ANA_TOP = printing ? "#1a1a1a" : cssVar("--text") || "#f2f6fa"; // 黃色只留給「受傷」，「最多」用跟文字同色；列印在白紙上改深色
    ANA_SEL = "#38bdf8"; // 選中的鄉鎮：天藍色
    ANA_TEAL = cssVar("--accent") || "#48c3ac";
    TICK.color = printing ? "#333333" : cssVar("--text-mut") || "#a2b0c0";
    GRID.color = document.documentElement.dataset.theme === "light" ? "rgba(0,0,0,0.1)" : "rgba(255,255,255,0.08)";
  }
  const shortLabel = (n) => function (v) { const s = this.getLabelForValue(v); return s.length > n ? s.slice(0, n) + "…" : s; };
  const barChart = (labels, data, colors, horizontal) => ({
    type: "bar",
    data: { labels, datasets: [{ data, backgroundColor: colors, borderRadius: 3 }] },
    options: {
      indexAxis: horizontal ? "y" : "x",
      animation: false, responsive: true, maintainAspectRatio: false,
      plugins: { legend: { display: false }, tooltip: { callbacks: { label: (item) => `${item.raw.toLocaleString()} 件` } } },
      scales: horizontal
        ? { x: { beginAtZero: true, ticks: { ...TICK, precision: 0 }, grid: GRID }, y: { ticks: { ...TICK, font: { size: 11 }, callback: shortLabel(9) }, grid: { display: false } } }
        : { x: { ticks: TICK, grid: { display: false } }, y: { beginAtZero: true, ticks: { ...TICK, precision: 0 }, grid: GRID } },
    },
  });

  // 每個分頁：回傳 { lead（一句結論）, note（註記）, tall（圖要不要高一點）, config（Chart.js 設定）}
  function analysisSpec(tab) {
    const AN = window.HotAnalysis;
    if (tab === "hour") {
      const hours = new Array(24).fill(0);
      view.hourBase.forEach((ev) => (hours[F.hourOf(ev.ts)] += 1));
      const top = AN.topIndexes(hours, 3); // 最多的 3 個時段特別標出；選了某個時段時，其他時段變淡
      const colors = hours.map((_, h) => {
        const on = F.isHourHighlighted(h, app.time);
        if (top.includes(h)) return on ? ANA_TOP : "rgba(150,160,175,0.35)";
        return on ? ANA_TEAL : "rgba(72,195,172,0.22)";
      });
      const topWord = (document.documentElement.dataset.theme === "light" ? "深色" : "白色");
      if (app.time.mode !== "all") { // 選了時段：結論講選到的時段，圖仍顯示全天方便比較
        const inSel = hours.map((n, h) => (F.isHourHighlighted(h, app.time) ? n : 0));
        const total = inSel.reduce((s, n) => s + n, 0);
        return {
          lead: `「${timeText()}」共 ${total.toLocaleString()} 件。` + (total ? AN.peakText(inSel).replace("車禍最多的時段是", "這段時間裡最多是") : ""),
          note: `圖仍顯示全天 24 小時方便比較：亮的是你選的時段，${topWord}＝全天最多的 3 個時段`,
          config: barChart(hours.map((_, h) => String(h)), hours, colors),
        };
      }
      return { lead: AN.peakText(hours), note: `${topWord}＝最多的 3 個時段`, config: barChart(hours.map((_, h) => String(h)), hours, colors) };
    }
    if (tab === "week") {
      const c = AN.weekdayCounts(view.acc);
      const top = AN.topIndexes(c, 1);
      return { lead: AN.weekdayText(c), note: `${(document.documentElement.dataset.theme === "light" ? "深色" : "白色")}＝最多的一天`, config: barChart(AN.WEEKDAYS.map((d) => "週" + d), c, c.map((_, i) => (top.includes(i) ? ANA_TOP : ANA_TEAL))) };
    }
    if (tab === "year") {
      const rows = AN.yearlyStats(view.yearBase);
      return {
        lead: AN.yearlyText(rows),
        note: "固定顯示全部年份（不受上方「期間」影響）；長條＝事故件數，黃線＝傷亡人數",
        config: {
          type: "bar",
          data: {
            labels: rows.map((r) => `${r.year - ROC} 年`),
            datasets: [
              { type: "bar", label: "事故件數", data: rows.map((r) => r.count), backgroundColor: ANA_TEAL, borderRadius: 3, order: 2 },
              { type: "line", label: "傷亡人數", data: rows.map((r) => r.casualties), borderColor: "#ffe100", backgroundColor: "#ffe100", pointRadius: 4, tension: 0.2, order: 1 },
            ],
          },
          options: {
            animation: false, responsive: true, maintainAspectRatio: false,
            plugins: { legend: { labels: { color: TICK.color, boxWidth: 12 } }, tooltip: { callbacks: { label: (item) => `${item.dataset.label} ${item.raw.toLocaleString()}` } } },
            scales: { x: { ticks: TICK, grid: { display: false } }, y: { beginAtZero: true, ticks: { ...TICK, precision: 0 }, grid: GRID } },
          },
        },
      };
    }
    if (tab === "town") {
      const rows = AN.townCounts(view.townBase);
      // 選了某條路（「花蓮市 中山路」）但沒選鄉鎮：標出那條路所在的鄉鎮
      const selTown = app.town || (app.roadPick ? app.roadPick.split(" ")[0] : "");
      const sel = { town: selTown };
      const lead = AN.townText(rows, selTown) + (app.query ? "（比的是整個鄉鎮的全部道路，不只搜尋的路）" : "");
      return {
        lead,
        note: `固定比較全部鄉鎮；${(document.documentElement.dataset.theme === "light" ? "深色" : "白色")}＝前 3 名` + (selTown ? `；天藍色＝目前選的「${selTown}」` : "；上方選了鄉鎮，那一條會變天藍色"),
        tall: true,
        config: barChart(rows.map((r) => r.town), rows.map((r) => r.count), rows.map((r, i) => (r.town === sel.town ? ANA_SEL : i < 3 ? ANA_TOP : ANA_TEAL)), true),
      };
    }
    if (tab === "cause") {
      const r = A.topCauses(view.acc, 10);
      return {
        lead: r.top.length ? `最常見的原因是「${r.top[0].cause}」（${r.top[0].count.toLocaleString()} 件）。` : "",
        note: `${(document.documentElement.dataset.theme === "light" ? "深色" : "白色")}＝前 3 名` + (r.unknown ? `；另有 ${r.unknown.toLocaleString()} 件未提供肇因（110 年官方資料無此欄位）` : ""),
        tall: true,
        config: barChart(r.top.map((x) => x.cause), r.top.map((x) => x.count), r.top.map((_, i) => (i < 3 ? ANA_TOP : ANA_TEAL)), true),
      };
    }
    const r = AN.typeCounts(view.acc); // 事故型態
    return {
      lead: AN.typeText(r),
      note: `${(document.documentElement.dataset.theme === "light" ? "深色" : "白色")}＝前 3 名` + (r.unknown ? `；另有 ${r.unknown.toLocaleString()} 件未提供事故型態（110 年官方資料無此欄位）` : ""),
      tall: true,
      config: barChart(r.rows.map((x) => x.type), r.rows.map((x) => x.count), r.rows.map((_, i) => (i < 3 ? ANA_TOP : ANA_TEAL)), true),
    };
  }

  function renderAnalysis() {
    document.querySelectorAll("#anaTabs button").forEach((b) => {
      setPressed(b, b.dataset.tab === app.anaTab);
      b.setAttribute("aria-selected", String(b.dataset.tab === app.anaTab));
    });
    themeCharts();
    if (isSimple() && !SIMPLE_TABS.includes(app.anaTab)) app.anaTab = "hour";
    const spec = analysisSpec(app.anaTab);
    $("anaLead").textContent = spec.lead || "這個條件下沒有資料。";
    $("anaNote").textContent = spec.note || "";
    $("anaCanvasBox").classList.toggle("chart-box__canvas--tall", !!spec.tall);
    if (anaChart) anaChart.destroy(); // 每個分頁的圖種類不同（直條／橫條／長條＋折線），直接重建最單純
    anaChart = new Chart($("anaChart"), spec.config);
  }

  // 分段按鈕：外觀（is-on）和螢幕閱讀器狀態（aria-pressed）一起更新
  function setPressed(b, on) {
    b.classList.toggle("is-on", on);
    b.setAttribute("aria-pressed", String(on));
  }

  const setChecks = (attr, isOn) => document.querySelectorAll(`input[data-${attr}]`).forEach((cb) => (cb.checked = isOn(cb.dataset[attr])));

  function renderControls() {
    const vis = P.visibility(app.persona);
    Object.entries(vis.filters).forEach(([id, on]) => ($(id).hidden = !on));
    document.querySelectorAll("#personaSeg button").forEach((b) => setPressed(b, b.dataset.persona === app.persona));
    $("personaHint").textContent = persona().hint;
    renderTimeFold();
    $("regionNote").hidden = app.region !== "tainan";
    $("mapTip").textContent = HOVER
      ? "小技巧：點地圖上的點看詳細資料；按住拖曳移動；先點一下地圖，滾輪就能放大縮小；左上角「回到全景」拉回整個花蓮。"
      : "小技巧：點地圖上的點看詳細資料；兩指放大縮小、移動地圖（單指是捲動網頁）；左上角「回到全景」拉回整個花蓮。";
    $("yearsBox").hidden = !hasYears();
    $("sourceLine").hidden = app.region !== "hualien";
    document.querySelectorAll("#yearsSeg button").forEach((b) => setPressed(b, app.period.kind === "last" && Number(b.dataset.years) === app.period.n));
    $("yearSel").value = app.period.kind === "year" ? String(app.period.y) : "";
    $("yearSel").classList.toggle("is-on", app.period.kind === "year");
    document.querySelectorAll("#periodSeg button").forEach((b) => {
      const p = b.dataset.period;
      setPressed(b, (app.time.mode === "all" && p === "all") || (app.time.mode === "period" && app.time.period === p));
    });
    const hourOn = app.time.mode === "hour";
    $("hourRange").value = String(app.time.hour);
    $("hourRange").classList.toggle("is-off", !hourOn);
    $("hourLabel").textContent = hourOn ? pad2(app.time.hour) + ":00" : "--:--";
    $("hourLabel").classList.toggle("is-on", hourOn);
    $("hourLabel").classList.toggle("is-off", !hourOn);
    $("playBtn").textContent = playTimer ? "⏸ 暫停" : "▶ 自動播放 24 小時";
    setChecks("sev", (v) => app.severities.has(v));
    setChecks("weather", (v) => app.weathers.has(v));
    setChecks("type", (v) => app.types.has(v));
    setChecks("source", (v) => app.sources.has(v));
    setChecks("kind", (v) => app.kinds.has(v));
    $("typeCount").textContent = app.types.size ? `（已選 ${app.types.size}）` : "";
    $("townSel").value = app.town;
    // 車禍資料只到鄉鎮、沒有里：里選單只給交通警察隊（篩 AI 偵測）用，其他畫面拿掉，才不會選了里數字卻沒變
    $("villageSel").hidden = app.persona !== "police";
    if (app.persona !== "police" && app.village) app.village = "";
    $("villageSel").value = app.village;
    $("metricSel").value = app.metric;
    $("minCount").value = String(app.minCount);
    $("fillSel").value = app.fill;
    $("camLayerChk").checked = app.showCameras;
    $("regionSel").value = app.region;
    renderFold();
    renderChips();
  }

  // localStorage 在無痕模式、封鎖網站資料時可能讀寫失敗，失敗就用預設（收起）
  function loadFoldOpen() {
    try {
      return window.localStorage.getItem(FOLD_KEY) === "1";
    } catch (err) {
      return false;
    }
  }

  function loadAccView() {
    try {
      const v = window.localStorage.getItem(ACC_VIEW_KEY);
      return v === "heat" || v === "safety" ? v : "spot";
    } catch (err) {
      return "spot";
    }
  }
  function saveAccView(v) {
    try {
      window.localStorage.setItem(ACC_VIEW_KEY, v);
    } catch (err) {
      /* 記不住就算了，不影響使用 */
    }
  }
  function saveFoldOpen(open) {
    try {
      window.localStorage.setItem(FOLD_KEY, open ? "1" : "0");
    } catch (err) {
      /* 記不住就算了，不影響使用 */
    }
  }

  // 「看哪種」收起時只顯示一行摘要；身分專屬的非預設條件也寫進摘要
  function kindSummaryText() {
    const extras = [];
    if (app.persona === "mayor") {
      if (app.metric !== "count") extras.push(`依${R.METRIC_LABEL[app.metric]}分級`);
      if (app.minCount !== MIN_COUNT_FLOOR) extras.push(`至少 ${app.minCount} 件`);
    }
    if (app.persona === "police" && app.region === "hualien") {
      if (app.kinds.size < F.KINDS.length) extras.push(app.kinds.size ? `只看${F.KINDS.filter((k) => app.kinds.has(k)).map((k) => F.KIND_LABEL[k]).join("、")}` : "不看偵測種類");
      if (app.fill !== "all") extras.push(FILL_LABEL[app.fill]);
      if (!app.showCameras) extras.push("不顯示攝影機");
    }
    return F.kindSummary({
      severities: app.severities,
      weathers: app.weathers,
      types: app.types,
      sources: app.region === "hualien" ? app.sources : null,
      extras,
    });
  }

  let timeOpen = false; // 手機版「看什麼時候」展開了沒（電腦版一直展開，見 style.css）
  function renderTimeFold() {
    $("timeSummary").textContent = `${hasYears() ? periodText() : "全部資料"}・${timeText()}`;
    $("timeToggle").textContent = timeOpen ? "收起 ▴" : "展開 ▾";
    $("timeToggle").setAttribute("aria-expanded", String(timeOpen));
    $("timeGroup").classList.toggle("is-mopen", timeOpen);
  }

  function renderFold() {
    const open = app.filtersOpen;
    $("kindBody").hidden = !open;
    $("kindSummary").hidden = open;
    $("kindSummary").textContent = kindSummaryText();
    $("kindToggle").textContent = open ? "收起 ▴" : "展開 ▾";
    $("kindToggle").setAttribute("aria-expanded", String(open));
    $("kindGroup").classList.toggle("is-closed", !open);
  }

  // 「其他」「未提供」天候和事故型態都有，標籤前面加上是哪一種
  const groupChip = (prefix, v) => (v === "其他" || v === "未提供" ? `${prefix}${v}` : v);

  function activeConditions() {
    const out = [];
    const add = (text, remove) => out.push({ text, remove });
    if (app.town) add(app.town, () => { app.town = ""; app.village = ""; fillVillages(); });
    if (app.village) add(app.village, () => (app.village = ""));
    if (app.query) add(`查詢：${app.roadPick || app.query}`, () => { app.query = ""; app.roadPick = ""; $("searchInput").value = ""; });
    if (hasYears() && !isDefaultPeriod()) add(periodText(), () => (app.period = defaultPeriod()));
    if (app.time.mode === "period") add(F.PERIODS[app.time.period].label, () => { app.time.mode = "all"; app.time.period = null; });
    if (app.time.mode === "hour") add(pad2(app.time.hour) + ":00", () => { stopPlay(); app.time.mode = "all"; });
    if (app.severities.size < 2) {
      const text = app.severities.size ? `只看${SEV_LABEL[[...app.severities][0]]}` : "不看車禍";
      add(text, () => (app.severities = new Set(["death", "injury"])));
    }
    C.WEATHER_GROUPS.filter((w) => app.weathers.has(w)).forEach((w) => add(groupChip("天候", w), () => app.weathers.delete(w)));
    C.TYPE_GROUPS.filter((t) => app.types.has(t)).forEach((t) => add(groupChip("型態", t), () => app.types.delete(t)));
    const sourcesDefault = app.sources.size === DEFAULT_SOURCES.length && DEFAULT_SOURCES.every((s) => app.sources.has(s));
    if (app.region === "hualien" && !sourcesDefault) {
      const text = app.sources.size ? `偵測來源：${[...app.sources].map((s) => SOURCE_LABEL[s]).join("＋")}` : "不看偵測來源";
      add(text, () => (app.sources = new Set(DEFAULT_SOURCES)));
    }
    if (app.persona === "police" && app.region === "hualien") {
      if (app.kinds.size < F.KINDS.length) {
        const text = app.kinds.size ? `只看${F.KINDS.filter((k) => app.kinds.has(k)).map((k) => F.KIND_LABEL[k]).join("、")}` : "不看偵測種類";
        add(text, () => (app.kinds = new Set(F.KINDS)));
      }
      if (app.fill !== "all") add(FILL_LABEL[app.fill], () => (app.fill = "all"));
    }
    return out;
  }

  function renderChips() {
    const list = $("chipList");
    const conds = activeConditions();
    list.replaceChildren();
    if (!conds.length) list.append(el("span", "active__none", "全部（預設）"));
    conds.forEach((c) => {
      const btn = el("button", "chip");
      btn.type = "button";
      btn.title = "移除這個條件";
      btn.setAttribute("aria-label", `移除條件：${c.text}`);
      btn.append(el("span", null, c.text), el("span", "chip__x", "×"));
      btn.addEventListener("click", () => {
        c.remove();
        app.selectedRoadKey = null;
        render();
      });
      list.append(btn);
    });
    $("resetBtn").disabled = !conds.length;
    $("resetBtn").title = conds.length ? "把上面所有篩選條件（路名、鄉鎮、期間、時段…）一次清掉，回到一開始的樣子" : "目前沒有篩選條件，不用重設";
    if (!view) return;
    const parts = [`共 ${view.acc.length.toLocaleString()} 件車禍`];
    if (app.region === "hualien" && persona().layers.detections) parts.push(`${view.det.length.toLocaleString()} 筆偵測`);
    $("countSummary").textContent = parts.join("・");
  }

  function renderRange() {
    const acc = data.accidents[app.region] || [];
    if (acc.length) {
      const span = R.dataYears(acc);
      $("rangeAcc").textContent = `車禍：${REGION_LABEL[app.region]} ${span.start - ROC}–${span.end - ROC} 年（${span.start}–${span.end}，${acc.length.toLocaleString()} 筆）`;
    } else {
      $("rangeAcc").textContent = "車禍：--";
    }
    const det = $("rangeDet");
    det.hidden = app.region !== "hualien";
    const n = (s) => data.detections.filter((e) => e.source === s).length;
    const staff = app.persona === "police";
    const extra = staff ? [["測試", n("test")], ["模擬", n("sim")]].filter(([, c]) => c).map(([k, c]) => `${k} ${c.toLocaleString()}`) : [];
    det.textContent = data.detError ? "AI 偵測：載入失敗" : `AI 偵測：真實 ${n("real").toLocaleString()} 筆${extra.length ? "（另有" + extra.join("、") + "）" : ""}`;
  }

  // 路線安全只在民眾畫面：其他畫面把路線收起來
  function renderRoute() {
    if (!routePanel) return;
    if (P.visibility(app.persona).panels.routePanel && app.region === "hualien") {
      routeLayer.addTo(map);
      routePanel.refresh();
    } else {
      map.removeLayer(routeLayer);
      routePanel.hide();
    }
  }

  // 畫面切換鈕：只顯示這個身分能看的畫面；只有一個時整組藏起來
  function renderPersonaSeg() {
    const views = Roles.viewsFor(myRole());
    $("personaField").hidden = views.length <= 1;
    document.querySelectorAll("#personaSeg button").forEach((b) => {
      b.hidden = !views.includes(b.dataset.persona);
      setPressed(b, b.dataset.persona === app.persona);
    });
  }

  // 系統管理、AI 偵測是整頁畫面：藏起篩選與地圖；切回地圖畫面時 Leaflet 要重新量一次大小
  let adminShown = false;
  let fullShown = false;
  function renderAdminSwitch() {
    const isAdmin = app.persona === "admin";
    const isDetect = app.persona === "detect";
    const full = isAdmin || isDetect;
    document.querySelector(".controls").hidden = full;
    document.querySelector(".layout").hidden = full;
    $("adminView").hidden = !isAdmin;
    $("detectView").hidden = !isDetect;
    if (isAdmin && !adminShown) adminView.show();
    if (isDetect) detectView.show();
    else detectView.hide();
    if (!full && fullShown) setTimeout(() => map.invalidateSize(), 0);
    adminShown = isAdmin;
    fullShown = full;
    return full;
  }

  // 從資料庫重新讀偵測事件，補上還沒收到的（即時通知偶爾會漏或比較慢）
  async function syncDetections() {
    try {
      const d = await window.HotData.loadEvents();
      const have = new Set(data.detections.map((e) => e.id));
      const add = d.events.filter((e) => !have.has(e.id));
      if (!add.length) return detectView.refreshHistory();
      R.annotateDetections(add);
      data.detections.push(...add);
      render();
    } catch (err) {
      console.warn("重新讀偵測事件失敗：" + err.message);
    }
  }

  // AI 偵測狀態：交通警察隊／系統管理員才去問本機偵測服務（一般民眾不會連到本機）。
  // 地圖畫面上方顯示「AI 偵測中：○○」或「AI 偵測已選：○○」，監視器圖示也會標出正在偵測的那台
  let detecting = null; // 偵測主機正在偵測的監視器 { id, name } 或 null
  async function checkDetecting() {
    if (!Roles.viewsFor(myRole()).includes("detect") || document.visibilityState !== "visible") {
      detecting = null;
    } else {
      try {
        const s = await window.HotDetect.status();
        detecting = s.running && s.camera ? s.camera : null;
      } catch {
        detecting = null;
      }
    }
    renderDetecting();
  }
  function renderDetecting(redraw = true) {
    const box = $("mapDetecting");
    const chosen = detectView && detectView.selected();
    const can = Roles.viewsFor(myRole()).includes("detect");
    const showIt = can && app.persona !== "detect" && app.persona !== "admin" && (detecting || chosen);
    box.hidden = !showIt;
    box.classList.toggle("is-on", !!detecting);
    if (showIt) {
      $("mapDetectingText").textContent = detecting
        ? `AI 偵測中：${detecting.name}${chosen && chosen.id !== detecting.id ? `（你另外選了：${chosen.name}）` : ""}`
        : `AI 偵測已選：${chosen.name}（還沒開始偵測）`;
    }
    const tab = document.querySelector('#personaSeg [data-persona="detect"]');
    if (tab) tab.textContent = detecting ? "AI 偵測 ●" : "AI 偵測";
    if (redraw && view) drawCameras();
  }

  // 監視器小卡片按「用這台偵測」：切到 AI 偵測畫面並帶入這支監視器
  function openDetect(cam) {
    closePopup();
    app.persona = "detect";
    app.selectedRoadKey = null;
    render();
    detectView.pickCamera(cam);
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  function render() {
    renderPersonaSeg();
    if (detectView) renderDetecting(false);
    if (renderAdminSwitch()) return renderRoute();
    if (!data.accidents[app.region]) return;
    view = compute();
    renderRoute(); // 篩選結果算好後，沿線車禍跟著重算
    drawAccidents();
    drawRoads();
    drawDetections();
    drawIncidents();
    drawCameras();
    renderSafetyPanel();
    legend.update(legendState());
    weatherLayer.setVisible($("weatherToggle").checked && app.region === "hualien");
    document.querySelectorAll("#accViewSeg button").forEach((b) => setPressed(b, b.dataset.accview === app.accView));
    renderCards();
    renderRange();
    renderPanels();
    $("anaScope").textContent = scopeText();
    $("cardScope").textContent = scopeText();
    renderControls();
    renderSearchSummary();
    const empty = !(view.acc.length > 0 || view.det.length > 0);
    $("emptyHint").hidden = !empty || !!app.query; // 查路名查不到：搜尋框下方已經說明、給建議，地圖上不再蓋一層
    if (empty) {
      const why = [];
      if (app.query) why.push(`路名「${app.query}」`);
      if (app.town) why.push(`鄉鎮「${app.town}」`);
      if (app.time.mode !== "all") why.push(`時段「${timeText()}」`);
      if (app.period.kind === "year") why.push(`年份「${periodText()}」`);
      $("emptyWhy").textContent = why.length ? `可能是 ${why.join("、")} 的範圍太小，按下面的按鈕回到一開始的樣子。` : "按下面的按鈕回到一開始的樣子。";
    }
  }

  // ===== 顯示設定、簡易模式 =====
  // 進簡易模式：藏起來的篩選回到預設（看不到的條件還開著會讓人搞不懂），地圖用斑點圖
  function enterSimple() {
    stopPlay(true);
    closePopup();
    app.accView = "spot";
    if (!(app.period.kind === "last" && (app.period.n === 1 || app.period.n === 5))) app.period = defaultPeriod();
    Object.assign(app, {
      time: { mode: "all", period: null, hour: app.time.hour },
      severities: new Set(["death", "injury"]),
      weathers: new Set(),
      types: new Set(),
      village: "",
      sources: new Set(DEFAULT_SOURCES),
      selectedRoadKey: null,
    });
    if (!SIMPLE_TABS.includes(app.anaTab)) app.anaTab = "hour";
  }
  function onDisplayChange(s, key) {
    if (key === "cvd") accDrawn = null; // 點的顏色要重算
    if (key === "mode") {
      if (s.mode === "simple") enterSimple();
      else app.accView = loadAccView();
    }
    render();
    setTimeout(() => map.invalidateSize(), 50); // 字變大、版面變了，地圖重新量大小
  }
  // 跳到某個區塊時加框（同時只框一個），使用者才知道「現在在哪裡、在做什麼」
  function focusBox(node) {
    document.querySelectorAll(".is-focus").forEach((x) => x !== node && x.classList.remove("is-focus"));
    if (node) node.classList.add("is-focus");
  }
  function bindSimpleBar() {
    const go = {
      search: () => {
        focusBox(document.querySelector(".fgroup"));
        $("searchInput").scrollIntoView({ behavior: "smooth", block: "center" });
        $("searchInput").focus({ preventScroll: true });
      },
      route: () => {
        focusBox($("routePanel"));
        $("routePanel").scrollIntoView({ behavior: "smooth", block: "start" });
        const input = $("routeBody").querySelector("input");
        if (input) input.focus({ preventScroll: true });
      },
      danger: () => {
        focusBox($("rankPanel"));
        $("rankPanel").scrollIntoView({ behavior: "smooth", block: "start" });
      },
      cams: () => {
        focusBox(document.querySelector(".map-wrap"));
        UI.showMap($("map"));
        closePopup();
        // 帶到離目前地圖中心最近、有即時畫面的監視器（選了鄉鎮時畫面裡可能一支都沒有）
        const c = map.getCenter();
        const d2 = (cam) => (cam.lat - c.lat) ** 2 + (cam.lon - c.lng) ** 2;
        const near = CAM.ALL.filter((cam) => CAM.streamUrl(cam)).sort((a, b) => d2(a) - d2(b))[0];
        if (near) map.setView([near.lat, near.lon], Math.max(map.getZoom(), CAM.ALL_CAMS_ZOOM || 14));
        showToast("點地圖上的攝影機圖示（方形、裡面有攝影機），就能看現在的路況", 6000);
      },
    };
    let lastGo = 0; // 防連點：手抖連按時只算第一下，地圖才不會亂飛
    document.querySelectorAll("#simpleBar button").forEach((b) => b.addEventListener("click", () => {
      if (Date.now() - lastGo < 900) return;
      lastGo = Date.now();
      document.querySelectorAll("#simpleBar button").forEach((x) => setPressed(x, x === b));
      go[b.dataset.go]();
    }));
  }
  // 回報問題時一起送的「目前畫面」
  function pageText() {
    const btn = document.querySelector(`#personaSeg [data-persona="${app.persona}"]`);
    const parts = [btn ? btn.textContent.replace(/[●\s]/g, "") : app.persona, isSimple() ? "簡易模式" : "完整模式"];
    if (app.region !== "hualien") parts.push(REGION_LABEL[app.region]);
    if (app.town) parts.push(app.town);
    if (app.query) parts.push(`查詢 ${app.query}`);
    return parts.join("・").slice(0, 120);
  }

  // ===== 網址記住查詢條件（#q=中正路&town=花蓮市&view=heat）=====
  function saveHash(push) {
    const h = new URLSearchParams();
    if (app.query) h.set("q", app.query);
    if (app.query && app.roadPick) h.set("road", app.roadPick);
    if (app.town) h.set("town", app.town);
    if (app.region !== "hualien") h.set("region", app.region);
    const s = h.toString();
    const url = location.pathname + location.search + (s ? "#" + s : "");
    if (url === location.pathname + location.search + location.hash) return;
    try {
      if (push) history.pushState(null, "", url);
      else history.replaceState(null, "", url);
    } catch (e) {
      /* file:// 打開時有些瀏覽器不給改網址，不影響使用 */
    }
  }
  function readHash() {
    const h = new URLSearchParams(location.hash.replace(/^#/, ""));
    return { q: R.normalizeQuery(h.get("q") || ""), road: (h.get("road") || "").slice(0, 40), town: h.get("town") || "", region: h.get("region") === "tainan" ? "tainan" : "hualien" };
  }
  async function applyHash() {
    const s = readHash();
    if (s.region !== app.region) {
      $("regionSel").value = s.region;
      await switchRegion(s.region);
    }
    if (!data.accidents[app.region]) return;
    const towns = R.towns(data.accidents[app.region]);
    app.town = towns.includes(s.town) ? s.town : "";
    app.village = "";
    app.query = s.q;
    app.roadPick = s.q ? s.road : "";
    app.selectedRoadKey = null;
    $("townSel").value = app.town;
    $("searchInput").value = app.query;
    fillVillages();
    render();
    if (!view) return;
    if (app.query) fitSearch(view.acc.concat(view.det));
    else if (app.town) fitTo(view.acc.length ? view.acc : view.det, 14);
    else fitDense();
  }

  // ===== 互動 =====
  // 搜尋結果：同名的路可能在好幾個鄉鎮（例如中正路），飛到事故最多的那一條，再框它最密集的一段
  function fitSearch(points) {
    if (!points.length) return; // 查不到：地圖留在原地，搜尋框下方和查詢結果會說明

    const groups = new Map();
    points.forEach((p) => {
      const k = p.roadKey || "";
      if (!groups.has(k)) groups.set(k, []);
      groups.get(k).push(p);
    });
    const top = [...groups.entries()].filter(([k]) => k).sort((a, b) => b[1].length - a[1].length)[0];
    const pts = top ? top[1] : points;
    const b = pts.length >= 20 ? R.denseBounds(pts) : null;
    if (b) map.fitBounds(b, { padding: [30, 30], maxZoom: 16 });
    else fitTo(pts, 16);
    // 同名路段有好幾條：地圖先帶到事故最多的那條，搜尋框下方與查詢結果會列出全部
  }

  // 查到的車禍依路段分組（同名的路在不同鄉鎮、不同段要分開，數字才跟排行對得上）
  function searchGroups() {
    if (!app.query || app.roadPick || !view) return [];
    const m = new Map();
    view.acc.forEach((e) => e.roadKey && m.set(e.roadKey, (m.get(e.roadKey) || 0) + 1));
    return [...m.entries()].sort((a, b) => b[1] - a[1]).map(([key, count]) => ({ key, count }));
  }
  function suggestFor(q) {
    return R.suggestRoads(q, (data.accidents[app.region] || []).map((e) => e.road));
  }
  // 點查詢結果裡的某一條路段：只看那一條；key 空字串＝回到全部同名路段
  function pickSearchRoad(key) {
    closePopup();
    app.roadPick = key || "";
    app.selectedRoadKey = null;
    render();
    saveHash(true);
    if (view) fitSearch(view.acc.concat(view.det));
    UI.showMap($("map"));
  }

  // 目前算的範圍：「花蓮・吉安鄉・中山路・最近 1 年（114 年）・全天」（事故分析、數字卡上方都寫，拿到數字才知道是算誰）
  function scopeText() {
    const parts = [REGION_LABEL[app.region], app.town || "全部鄉鎮"];
    if (app.roadPick) parts.push(app.roadPick);
    else if (app.query) parts.push(`路名「${app.query}」`);
    if (hasYears()) parts.push(periodText());
    parts.push(timeText());
    return "範圍：" + parts.join("・");
  }

  // 搜尋框下方一句話：查到幾件、查不到怎麼辦（使用者測試：按查詢後看不出有沒有反應）
  function renderSearchSummary() {
    const box = $("searchSummary");
    box.replaceChildren();
    box.hidden = !app.query || !view;
    if (box.hidden) return;
    const label = hasYears() ? periodText() : "";
    if (view.acc.length || view.det.length) {
      const parts = [`${view.acc.length.toLocaleString()} 件車禍`];
      if (view.det.length) parts.push(`${view.det.length.toLocaleString()} 筆 AI 偵測`);
      box.className = "search-sum is-ok";
      const groups = searchGroups();
      if (app.roadPick) box.append(el("b", null, `「${app.roadPick}」`), `${label}${parts.join("、")}（跟路段排行同一個數字）。`);
      else if (groups.length > 1) box.append(el("b", null, `「${app.query}」`), `有 ${groups.length} 條同名或相近的路段，${label}合計 ${parts.join("、")}。下方「查詢結果」可以選一條看。`);
      else box.append(el("b", null, `「${app.query}」`), `${label}找到 ${parts.join("、")}，地圖已移到這條路。`);
      if (view.acc.length) box.append(el("span", "search-sum__tip", "地圖上的「熱點 1、2、3」＝這條路最常出事的前 3 個地方（1 最多）。"));
      return;
    }
    box.className = "search-sum is-none";
    const all = data.accidents[app.region] || [];
    if (all.some((e) => R.matchRoad(e, app.query))) { // 路名沒打錯，是鄉鎮、期間、時段等其他條件太窄
      box.append(`「${app.query}」有車禍紀錄，但加上目前其他條件（${activeConditions().filter((c) => !/查詢/.test(c.text)).map((c) => c.text).join("、") || "期間"}）後是 0 件。可以放寬條件，或按「全部重設」。`);
      return;
    }
    box.append(R.noResultText(app.query, label));
    const sug = suggestFor(app.query);
    if (sug.length) {
      const line = el("span", "search-sum__sug", "你是不是要找：");
      sug.forEach((name) => {
        const b = el("button", "search-sum__btn", name);
        b.type = "button";
        b.addEventListener("click", () => runSearch(name));
        line.append(b);
      });
      box.append(line);
    }
  }

  function runSearch(text) {
    stopPlay(true);
    closePopup();
    const q = R.normalizeQuery(text);
    if (!q) { // 什麼都沒打：清掉原本的路名條件（輸入框跟條件才對得上），再提醒一聲
      $("searchInput").value = "";
      if (app.query) {
        app.query = "";
        app.roadPick = "";
        render();
        saveHash(true);
      }
      $("searchInput").focus();
      const box = $("searchSummary");
      box.hidden = false;
      box.className = "search-sum is-none";
      box.textContent = "請先輸入路名，例如：中山路、建國路、台9線。";
      return;
    }
    app.query = q;
    app.roadPick = "";
    $("searchInput").value = app.query;
    app.selectedRoadKey = null;
    render();
    saveHash(true);
    if (!view) return; // 地區資料還在載入或載入失敗
    focusBox($("searchPanel").hidden ? null : $("searchPanel"));
    document.querySelectorAll("#simpleBar button").forEach((x) => setPressed(x, x.dataset.go === "search"));
    fitSearch(view.acc.concat(view.det));
    // 手機：地圖在搜尋框下面，捲到地圖讓人看到結果
    if (window.innerWidth <= 860 && (view.acc.length || view.det.length)) UI.showMap($("map"));
  }

  function fitTo(points, maxZoom) {
    if (!points.length) return;
    map.fitBounds(L.latLngBounds(points.map((p) => [p.lat, p.lon])), { padding: [40, 40], maxZoom });
  }

  // 一打開／切換地區：飛到資料最集中的範圍（不被零星離群點拉遠）；
  // 有預設關注鄉鎮（花蓮：花蓮市＋吉安鄉）就只用那些鄉鎮的車禍點算範圍，拉得更近
  function fitDense() {
    const all = data.accidents[app.region] || [];
    const focus = FOCUS_TOWNS[app.region];
    const pts = focus ? all.filter((e) => focus.includes(e.town)) : [];
    const narrow = map.getSize().x < 600; // 手機畫面小，拉遠一級才看得到整個市區
    if (pts.length) {
      map.fitBounds(R.denseBounds(pts), { padding: [20, 20], maxZoom: narrow ? 13 : 14 });
      return;
    }
    const b = R.denseBounds(all);
    if (b) map.fitBounds(b, { padding: [20, 20], maxZoom: 13 });
  }

  // 時段文字：「全天」「傍晚 17–20」「08:00」
  function timeText() {
    if (app.time.mode === "period") {
      const p = F.PERIODS[app.time.period];
      return `${p.label} ${pad2(p.start)}–${pad2(p.end)}`;
    }
    if (app.time.mode === "hour") return pad2(app.time.hour) + ":00";
    return "全天";
  }

  // 里長下載報表：目前條件下所有達門檻的路段（不只前 10 名）
  async function runAiAnalysis() {
    if (!view) return;
    const meta = { region: REGION_LABEL[app.region], town: app.town, period: hasYears() ? periodText() : "全部資料", time: timeText() };
    const scope = `條件：${meta.region}・${meta.town || "全部鄉鎮"}・${meta.period}・${meta.time}（共 ${view.acc.length.toLocaleString()} 件）`;
    const stats = window.HotAnalysis.buildPayload(view.acc, view.roads, meta);
    $("aiBtn").disabled = true;
    aiDialog.loading(scope);
    try {
      const r = await window.HotData.ai.analyze(stats);
      aiDialog.show(scope, r.text, r.model);
    } catch (err) {
      aiDialog.error("AI 分析失敗：" + err.message);
    } finally {
      $("aiBtn").disabled = false;
    }
  }

  function downloadCsv() {
    if (!view) return;
    const now = new Date();
    if (app.rankTab === "safety" || isSimple()) {
      const rows = view.safety.filter((r) => r.score !== null);
      if (!rows.length) return;
      return saveCsv(RP.toSafetyCsv(rows, {
        region: REGION_LABEL[app.region], town: app.town, period: hasYears() ? periodText() : "全部資料", time: timeText(), now,
      }), RP.fileName(REGION_LABEL[app.region], now, "危險度"));
    }
    if (!view.roads.length) return;
    const csv = RP.toCsv(view.roads, {
      region: REGION_LABEL[app.region],
      town: app.town,
      period: hasYears() ? periodText() : "全部資料",
      time: timeText(),
      metric: R.METRIC_LABEL[app.metric],
      minCount: app.minCount,
      now,
    });
    saveCsv(csv, RP.fileName(REGION_LABEL[app.region], now));
  }

  function saveCsv(csv, name) {
    const url = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" }));
    const a = el("a");
    a.href = url;
    a.download = name;
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 0); // 等瀏覽器開始下載再收回
  }

  function resetFilters() {
    stopPlay();
    closePopup();
    Object.assign(app, {
      period: defaultPeriod(),
      time: { mode: "all", period: null, hour: app.time.hour },
      severities: new Set(["death", "injury"]),
      weathers: new Set(),
      types: new Set(),
      town: "",
      village: "",
      sources: new Set(DEFAULT_SOURCES),
      kinds: new Set(F.KINDS),
      fill: "all",
      query: "",
      roadPick: "",
      selectedRoadKey: null,
    });
    $("searchInput").value = "";
    fillVillages();
    render();
    fitDense();
    saveHash();
  }

  function pickRoad(key) {
    if (!view) return;
    app.selectedRoadKey = app.selectedRoadKey === key ? null : key;
    render();
    if (app.selectedRoadKey) fitTo(view.acc.filter((e) => e.roadKey === key).concat(view.det.filter((e) => e.roadKey === key)), 15);
  }

  function focusDetection(ev) {
    UI.showMap($("map")); // 地圖不在畫面上才捲過去
    map.setView([ev.lat, ev.lon], Math.max(map.getZoom(), 17), { animate: false });
    openPopup(ev.lat, ev.lon, detPopup(ev));
  }

  function stopPlay(quiet) {
    if (playTimer) {
      clearInterval(playTimer);
      playTimer = null;
      if (!quiet) showToast("自動播放已暫停");
    }
  }

  function togglePlay() {
    if (playTimer) {
      stopPlay(true);
      renderControls();
      return;
    }
    // 從目前拉桿的小時往後播；已經在最後一小時就從 0 點開始
    if (app.time.hour >= 23) app.time.hour = 0;
    app.time.mode = "hour";
    playTimer = setInterval(() => {
      if (app.time.hour >= 23) {
        stopPlay(true);
        renderControls();
        showToast("24 小時播完了");
        return;
      }
      app.time.hour += 1;
      render();
    }, PLAY_INTERVAL_MS);
    render();
  }

  function fillYears() {
    const sel = $("yearSel");
    const span = R.dataYears(data.accidents.hualien || []);
    sel.replaceChildren(new Option("單一年份…", ""));
    if (span.end === null) return;
    for (let y = span.end; y >= span.start; y--) sel.appendChild(new Option(`${y - ROC} 年（${y}）`, String(y)));
  }

  // 天候、事故型態、偵測種類的勾選框依分類清單產生
  function buildCheckboxes() {
    const box = (attr, value, text, color) => {
      const lab = el("label", "chk");
      const cb = el("input");
      cb.type = "checkbox";
      cb.dataset[attr] = value;
      lab.append(cb);
      if (color) {
        const d = el("i", "dot");
        d.style.background = color;
        lab.append(d);
      }
      lab.append(el("span", null, text));
      return lab;
    };
    C.WEATHER_GROUPS.forEach((w) => $("weatherBox").append(box("weather", w, w)));
    C.TYPE_GROUPS.forEach((t) => $("typeBox").append(box("type", t, t)));
    F.KINDS.forEach((k) => $("kindBox").append(box("kind", k, F.KIND_LABEL[k], UI.KIND_COLOR[k])));
    document.querySelectorAll("#periodSeg button").forEach((b) => {
      const p = F.PERIODS[b.dataset.period];
      if (p) b.textContent = `${p.label} ${pad2(p.start)}–${pad2(p.end)}`;
    });
  }

  // 勾選框共用：勾＝加進集合，取消＝拿掉
  function bindSet(attr, getSet) {
    document.querySelectorAll(`input[data-${attr}]`).forEach((cb) =>
      cb.addEventListener("change", () => {
        const set = getSet();
        cb.checked ? set.add(cb.dataset[attr]) : set.delete(cb.dataset[attr]);
        app.selectedRoadKey = null;
        render();
      })
    );
  }

  function fillTowns() {
    const sel = $("townSel");
    sel.replaceChildren(new Option(app.region === "tainan" ? "全部行政區" : "全部鄉鎮", ""));
    R.towns(data.accidents[app.region] || []).forEach((t) => sel.appendChild(new Option(t, t)));
  }

  function fillVillages() {
    const sel = $("villageSel");
    const list = app.region === "hualien" ? R.villages(data.detections, app.town) : [];
    sel.replaceChildren(new Option(list.length ? "全部村里" : "（這裡沒有偵測資料）", ""));
    list.forEach((v) => sel.appendChild(new Option(v, v)));
    sel.disabled = !list.length;
    if (app.village && !list.includes(app.village)) app.village = "";
  }

  async function ensureRegion(region) {
    if (data.accidents[region]) {
      hideRegionMsg(); // 收掉前一次留下的「載入中…」或失敗訊息
      return true;
    }
    const t0 = Date.now();
    let got = 0, total = 0;
    const tick = () => showRegionMsg(`${REGION_LABEL[region]}車禍資料下載中${total ? `：${got.toLocaleString()} / ${total.toLocaleString()} 筆（${Math.round((got / total) * 100)}%）` : "…"}（${Math.round((Date.now() - t0) / 1000)} 秒）。第一次打開比較久，之後會快很多`, true);
    tick();
    const timer = setInterval(tick, 1000);
    try {
      data.accidents[region] = C.annotateAccidents(R.annotateAccidents(await window.HotData.loadAccidents(region, (g, t) => { got = g; total = t; tick(); }), region));
      hideRegionMsg();
      return true;
    } catch (err) {
      console.warn(err.message);
      showRegionMsg(`${REGION_LABEL[region]}的車禍資料暫時下載不了，可能是網路不穩。請過一下再按瀏覽器的「重新整理」。`);
      return false;
    } finally {
      clearInterval(timer);
    }
  }

  async function switchRegion(region) {
    if (region === app.region) return;
    const prev = app.region;
    stopPlay();
    closePopup();
    app.region = region;
    app.town = "";
    app.village = "";
    app.query = "";
    app.roadPick = "";
    app.selectedRoadKey = null;
    accLayer.setItems([]);
    roadLayer.clearLayers();
    detLayer.clearLayers();
    heatLayer.setLatLngs([]);
    cameraLayer.update([], false);
    view = null;
    $("searchInput").value = "";
    const v = VIEW[region];
    map.setView([v[0], v[1]], v[2]);
    const ok = await ensureRegion(region);
    if (app.region !== region) return; // 載入期間又切到別的地區
    if (!ok) {
      // 載入失敗：退回原本的地區，之後再選一次這個地區就會重試
      app.region = prev;
      $("regionSel").value = prev;
      const pv = VIEW[prev];
      map.setView([pv[0], pv[1]], pv[2]);
      if (data.accidents[prev]) {
        fillTowns();
        fillVillages();
        renderRange();
        render();
        fitDense();
      }
      return;
    }
    fillTowns();
    if (app.town && !R.towns(data.accidents[region]).includes(app.town)) app.town = "";
    fillVillages();
    renderRange();
    render();
    fitDense();
  }

  function bindControls() {
    $("regionSel").addEventListener("change", (e) => switchRegion(e.target.value));
    const setAccView = (v) => {
      if (app.accView !== "safety") lastMapView = app.accView;
      app.accView = v;
      saveAccView(v);
      render();
    };
    document.querySelectorAll("#accViewSeg button").forEach((b) => b.addEventListener("click", () => setAccView(b.dataset.accview)));
    document.querySelectorAll("#rankTabs button").forEach((b) => b.addEventListener("click", () => {
      app.rankTab = b.dataset.rank === "safety" ? "safety" : "count";
      app.selectedRoadKey = null;
      render();
    }));
    document.querySelectorAll("#personaSeg button").forEach((b) =>
      b.addEventListener("click", () => {
        stopPlay();
        closePopup();
        app.persona = b.dataset.persona;
        app.selectedRoadKey = null;
        render();
      })
    );
    document.querySelectorAll("#yearsSeg button").forEach((b) =>
      b.addEventListener("click", () => {
        app.period = { kind: "last", n: Number(b.dataset.years) };
        render();
      })
    );
    $("yearSel").addEventListener("change", (e) => {
      app.period = e.target.value ? { kind: "year", y: Number(e.target.value) } : defaultPeriod();
      render();
    });
    document.querySelectorAll("#periodSeg button").forEach((b) =>
      b.addEventListener("click", () => {
        stopPlay();
        const p = b.dataset.period;
        app.time.mode = p === "all" ? "all" : "period";
        app.time.period = p === "all" ? null : p;
        render();
      })
    );
    $("hourRange").addEventListener("input", (e) => {
      stopPlay();
      app.time.mode = "hour";
      app.time.hour = Number(e.target.value);
      render();
    });
    $("playBtn").addEventListener("click", togglePlay);
    bindSet("sev", () => app.severities);
    bindSet("weather", () => app.weathers);
    bindSet("type", () => app.types);
    bindSet("source", () => app.sources);
    bindSet("kind", () => app.kinds);
    $("fillSel").addEventListener("change", (e) => {
      app.fill = e.target.value;
      render();
    });
    $("camLayerChk").addEventListener("change", (e) => {
      app.showCameras = e.target.checked;
      render();
    });
    $("townSel").addEventListener("change", (e) => {
      app.town = e.target.value;
      app.village = "";
      app.selectedRoadKey = null;
      fillVillages();
      render();
      saveHash(true);
      if (!view) return; // 地區資料還在載入或載入失敗
      if (app.query) showToast(`還有路名「${app.query}」的條件：數字只算${app.town || "全部鄉鎮"}的這條路。要看整個鄉鎮，請按搜尋框旁的「清除」。`, 8000);
      const pts = view.acc.length ? view.acc : view.det;
      if (app.town) fitTo(pts, 14);
    });
    $("villageSel").addEventListener("change", (e) => {
      app.village = e.target.value;
      render();
    });
    $("metricSel").addEventListener("change", (e) => {
      app.metric = e.target.value;
      app.selectedRoadKey = null;
      render();
    });
    $("minCount").addEventListener("change", (e) => {
      app.minCount = Math.max(MIN_COUNT_FLOOR, Math.floor(Number(e.target.value) || MIN_COUNT_FLOOR));
      e.target.value = String(app.minCount);
      render();
    });
    $("searchForm").addEventListener("submit", (e) => {
      e.preventDefault();
      runSearch($("searchInput").value);
    });
    $("searchClear").addEventListener("click", () => {
      app.query = "";
      app.roadPick = "";
      $("searchInput").value = "";
      render();
      saveHash(true);
    });
    $("resetBtn").addEventListener("click", resetFilters);
    $("emptyReset").addEventListener("click", resetFilters);
    // 顯示天氣：記住上次的選擇；打開才去抓（每 10 分鐘更新）
    const WEATHER_KEY = "hotspot.showWeather";
    let weatherOn = false;
    try {
      weatherOn = window.localStorage.getItem(WEATHER_KEY) === "1";
    } catch (err) {
      /* 記不住就預設關閉 */
    }
    $("weatherToggle").checked = weatherOn;
    const applyWeather = () => {
      weatherLayer.setVisible($("weatherToggle").checked && app.region === "hualien");
      legend.update(legendState());
    };
    $("weatherToggle").addEventListener("change", () => {
      try {
        window.localStorage.setItem(WEATHER_KEY, $("weatherToggle").checked ? "1" : "0");
      } catch (err) {
        /* 不影響使用 */
      }
      applyWeather();
    });
    applyWeather();
    $("accViewHelp").addEventListener("click", () =>
      showToast("斑點圖：一個點＝一件車禍，看得出每件事故的位置。熱度圖：把車禍多的地方畫成一片顏色，越紅＝越密集。安全指數：每條路段的危險度 0～100（越高越危險），依事故件數、嚴重程度、近一年趨勢計算，右邊排行有最危險前 10 名。", 10000));
    $("csvBtn").addEventListener("click", downloadCsv);
    // 列印前把圖表換成白紙看得清楚的顏色，印完換回來
    window.addEventListener("beforeprint", () => {
      document.documentElement.dataset.printing = "1";
      if (view) renderAnalysis();
    });
    window.addEventListener("afterprint", () => {
      delete document.documentElement.dataset.printing;
      if (view) renderAnalysis();
    });
    $("printBtn").addEventListener("click", () => {
      $("printScope").textContent = `${scopeText()}　列印時間：${new Date().toLocaleString("zh-TW", { hour12: false })}`;
      window.print();
    });
    $("aiBtn").addEventListener("click", runAiAnalysis);
    $("timeToggle").addEventListener("click", () => {
      timeOpen = !timeOpen;
      renderTimeFold();
    });
    $("kindToggle").addEventListener("click", () => {
      app.filtersOpen = !app.filtersOpen;
      saveFoldOpen(app.filtersOpen);
      renderFold();
    });
    // 手機：時間、種類的篩選收在「更多篩選」裡，地圖才排得進第一個畫面
    $("moreFilters").addEventListener("click", () => {
      const open = document.querySelector(".controls").classList.toggle("is-more");
      $("moreFilters").textContent = open ? "收起篩選 ▴" : "更多篩選（時間、種類）▾";
      $("moreFilters").setAttribute("aria-expanded", String(open));
    });
  }

  function initDetList() {
    $("verifyOnly").addEventListener("change", (e) => {
      app.verifyOnly = e.target.checked;
      app.detShown = D.LIST_STEP;
      renderPanels();
    });
    $("detMore").addEventListener("click", () => {
      app.detShown += D.LIST_STEP;
      renderPanels();
    });
  }

  function initCharts() {
    document.querySelectorAll("#anaTabs button").forEach((b) => b.addEventListener("click", () => {
      app.anaTab = b.dataset.tab;
      renderAnalysis();
    }));
  }

  // Realtime 收到新偵測事件：加進清單、重畫、閃一下、跳提示
  function onNewDetection(ev) {
    if (data.detections.some((e) => e.id === ev.id)) return;
    R.annotateDetections([ev]);
    data.detections.push(ev);
    if (app.region !== "hualien") return;
    fillVillages();
    renderRange();
    render();
    const icon = L.divIcon({ className: "hot-pulse", iconSize: [36, 36] });
    const marker = L.marker([ev.lat, ev.lon], { icon, interactive: false }).addTo(map);
    setTimeout(() => map.removeLayer(marker), 3000);
    showToast(`新偵測：${F.KIND_LABEL[ev.kind]}　${D.shortAddress(ev) || ev.place}`);
    // 展示資料流程：列出這筆寫進資料庫的欄位（AI 自動寫入／等交通警察隊補填）
    if (app.persona !== "admin") {
      writeCard.show(ev, D.writeFields(ev, { cameraName: CAM.cameraName(ev.camera), kindLabel: F.KIND_LABEL[ev.kind] }));
    }
  }

  function showToast(text, ms = 4000) {
    const box = $("toast");
    box.textContent = text;
    box.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => (box.hidden = true), ms);
  }

  // 登入資訊自動更新：不用按重新整理
  // 1. 系統管理畫面：每 10 秒看一次有沒有新帳號、新申請
  // 2. 已登入的人：每 15 秒看一次自己的身分有沒有被改（例如申請被核可／婉拒），有變就自動切換畫面
  // 網頁在背景（切到別的分頁）時不查，切回來馬上查一次
  const sameSession = (a, b) => ["role", "town", "name"].every((k) => (a[k] || "") === (b[k] || "")) &&
    JSON.stringify(a.request || null) === JSON.stringify(b.request || null);
  let checkingSelf = false;
  async function checkSelf() {
    if (!session || checkingSelf) return;
    checkingSelf = true;
    try {
      const fresh = await window.HotData.auth.current();
      if (!session) return; // 查的途中登出了
      if (!fresh) return; // 登入過期或查不到，維持原狀，下次再查
      if (sameSession(session, fresh)) return;
      const before = session.role || "citizen";
      const after = fresh.role || "citizen";
      if (before !== after || session.town !== fresh.town) {
        await setSession(fresh); // 身分變了：換成新身分的畫面
        showToast(after === "citizen"
          ? "你的身分已被改為一般民眾"
          : `你的身分已更新為「${Roles.ROLE_LABEL[after]}${after === "mayor" && fresh.town ? "・" + fresh.town : ""}」，畫面已自動切換`, 8000);
      } else {
        session = fresh; // 只是申請狀態或名字變了：更新右上角就好
        renderAuth();
        if (fresh.request && fresh.request.status === "rejected") showToast(`你的「${Roles.ROLE_LABEL[fresh.request.role]}」申請未通過，目前是一般民眾`, 8000);
      }
    } catch (err) {
      console.warn("自動更新登入資訊失敗：" + err.message);
    } finally {
      checkingSelf = false;
    }
  }
  function startAutoRefresh() {
    const visible = () => document.visibilityState === "visible";
    const adminOpen = () => !$("adminView").hidden;
    setInterval(() => visible() && adminOpen() && adminView.refresh(), 10000);
    setInterval(() => visible() && checkSelf(), 15000);
    document.addEventListener("visibilitychange", () => {
      if (!visible()) return;
      checkSelf();
      if (adminOpen()) adminView.refresh();
    });
  }

  async function start() {
    // 資料還沒下載完前，數字卡先寫「載入中」，不要顯示 0（看起來像壞掉）
    ["statTotal", "statDeaths", "statInjuries"].forEach((id) => ($(id).textContent = "載入中"));
    $("rangeAcc").textContent = "車禍：載入中…";
    app.filtersOpen = loadFoldOpen();
    app.accView = loadAccView();
    renderFold(); // 資料載入前就先收好，畫面不會先展開再收起
    initMap();
    initCharts();
    initDetList();
    buildCheckboxes();
    bindControls();
    writeCard = UI.writeCard.create($("writeCard"), focusDetection);
    aiDialog = UI.aiDialog.create($("aiDialog"));
    let settings = null;
    // 使用說明最後一頁：直接選「簡單看看／完整功能」（不再另外跳顯示設定視窗）
    const chooser = (close) => {
      const box = el("div", "tour__choose");
      box.append(el("p", "tour__choose-q", "你想怎麼看？（之後可以按右上角「顯示設定」改，也能調字的大小、色弱友善）"));
      [["simple", "簡單看看", "四個大按鈕、大字，直接查路況"], ["full", "完整功能", "所有篩選、圖表、排行"]].forEach(([mode, title, sub]) => {
        const b = el("button", "settings__big" + (document.documentElement.dataset.mode === mode ? " is-on" : ""));
        b.type = "button";
        b.append(el("b", null, title), el("span", null, sub));
        b.addEventListener("click", () => {
          settings.chooseMode(mode);
          close();
        });
        box.append(b);
      });
      return box;
    };
    const tour = UI.tour.create($("tourDialog"), $("helpBtn"), { chooser });
    settings = UI.settings.create($("settingsDialog"), $("settingsBtn"), onDisplayChange);
    if (isSimple()) enterSimple();
    bindSimpleBar();
    UI.feedback.create($("feedbackDialog"), $("feedbackBtn"), pageText);
    document.addEventListener("hotspot:feedback", () => adminView && adminView.refresh());
    routePanel = UI.routePanel.create($("routeBody"), {
      map,
      layer: routeLayer,
      lineOpts: { pane: "routePane", renderer: L.svg({ pane: "routePane" }) },
      accidents: () => (view ? view.accRoute : []),
      safety: () => (view ? view.safetyMap : new Map()),
      allAccidents: () => data.accidents.hualien || [],
      cameras: () => CAM.withStats(CAM.ALL, data.detections).filter((c) => c.liveUrl),
      periodLabel: () => (hasYears() ? periodText() : ""),
      openCam: (c) => cameraLayer.open(c),
      incidents: () => Route.activeIncidents(data.detections, { demo: app.demo }),
      voiceEnabled: () => settings.get().voice !== "off",
    });
    loginDialog = UI.login.bindDialog(
      $("loginDialog"),
      (requestedRole) => window.HotData.auth.signInWithGoogle(requestedRole),
      (email, password) => window.HotData.auth.signIn(email, password).then(setSession),
    );
    detectView = UI.detectConsole.create($("detectView"), {
      cameras: () => window.HotCameras.ALL.filter((c) => window.HotCameras.streamUrl(c)),
      history: (cam) => data.detections
        .filter((d) => d.camera === cam.liveUrl || d.camera === cam.id || d.camera === window.HotCameras.streamUrl(cam))
        .sort((a, b) => (a.ts < b.ts ? 1 : -1)),
      kindLabel: (kind) => F.KIND_LABEL[kind] || kind,
      onShowMap: () => {
        app.persona = Roles.viewsFor(myRole()).includes("police") ? "police" : Roles.defaultView(myRole());
        render();
      },
      // 本次紀錄多一筆：等資料庫寫好（約 2～3 秒）再重新讀一次偵測事件，第 7 步歷史紀錄就會出現
      onRecorded: () => setTimeout(syncDetections, 3000),
    });
    adminView = UI.admin.create($("adminView"), {
      api: window.HotData.admin,
      auth: window.HotData.auth,
      towns: () => R.towns(data.accidents.hualien || []),
      selfId: () => (session ? session.id : ""),
      onRestore: applyUpdate,
    });
    renderAuth();
    const sessionPromise = window.HotData.auth.current().catch((err) => {
      console.warn("讀取登入狀態失敗：" + err.message);
      showToast(err.message, 15000); // 例如 Google 登入失敗的原因，要讓使用者看得到
      return null;
    });
    const detPromise = window.HotData.loadEvents()
      .then((d) => (data.detections = R.annotateDetections(d.events)))
      .catch((err) => {
        data.detError = err.message;
        console.warn(err.message);
      });
    const ok = await ensureRegion(app.region);
    await detPromise;
    fillTowns();
    fillVillages();
    fillYears();
    renderRange();
    if (ok) {
      render();
      fitDense();
      if (location.hash.length > 1) await applyHash(); // 網址帶著查詢條件（分享、重新整理）
    }
    window.addEventListener("popstate", () => applyHash());
    refreshAccuracy();
    // 第一次來：跳使用說明，最後一頁直接選模式；之後打開網站不再自動跳
    tour.maybeOpen();
    const saved = await sessionPromise; // 上次登入還沒登出：直接進該身分的畫面
    if (saved) await setSession(saved);
    window.HotData.subscribeEvents(onNewDetection, applyUpdate);
    startAutoRefresh();
    $("mapDetectingGo").addEventListener("click", () => {
      app.persona = "detect";
      render();
      window.scrollTo({ top: 0, behavior: "smooth" });
    });
    checkDetecting();
    setInterval(checkDetecting, 5000);
    window.HotApp = { onNewDetection, map }; // 給自動測試用（模擬收到新偵測、查地圖狀態），不會寫進資料庫
  }

  start();
})();
