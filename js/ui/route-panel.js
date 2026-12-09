// 路線安全面板（民眾）：輸入起點、終點或在地圖上點兩個點 → 畫出開車路線，標出危險路段，
// 列出沿線最常出事的地點與公路局監視器。外部文字一律 textContent。
(function (root) {
  const UI = root.HotUI;
  const COORD_RE = /^\s*(-?\d+(?:\.\d+)?)\s*[,，]\s*(-?\d+(?:\.\d+)?)\s*$/;
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

  function input(placeholder, label) {
    const el = UI.el("input", "search__input route__input");
    el.type = "text";
    el.placeholder = placeholder;
    el.setAttribute("aria-label", label);
    el.autocomplete = "off";
    return el;
  }
  function button(text, cls) {
    const b = UI.el("button", cls || "auth__btn", text);
    b.type = "button";
    return b;
  }

  // ctx：{ map, layer, lineOpts（路線畫在哪一層）, accidents()（沿線統計用）, allAccidents()（找門牌用）, cameras(), periodLabel(), openCam(cam), incidents()（未結案 AI 偵測事件，自動避開用） }
  UI.routePanel = {
    create(body, ctx) {
      const R = root.HotRoute;
      const from = input("起點，例：花蓮火車站", "起點");
      const to = input("終點，例：慈濟大學、中山路100號", "終點");
      // 打字時跳出常用地點選單（手機也有）
      const list = UI.el("datalist");
      list.id = "routePlaces";
      R.LANDMARKS.forEach((lm) => {
        const o = UI.el("option");
        o.value = lm.names[0];
        list.append(o);
      });
      // 不掛下拉選單：下面已經有「常用地點」按鈕；掛了的話框裡是座標時選單會變成一串座標，看不懂
      const go = button("查路線", "search__go");
      const me = button("用我現在的位置");
      const pick = button("在地圖上點選");
      const clear = button("清除");
      const drive = button("開始行車提醒", "auth__btn route__drive");
      drive.hidden = true;
      const driveMsg = UI.el("p", "route__drive-msg");
      driveMsg.setAttribute("role", "status");
      const driveAlertCard = UI.el("div", "route__drive-alert");
      driveAlertCard.setAttribute("role", "alert"); // 比 status 更強勢，螢幕報讀使用者才不會錯過危險警示
      driveAlertCard.hidden = true;
      // 常用地點：點一下就填進還空著的那一格（兩格都有值就換使用者最後點進去的那一格）
      let lastField = null; // 使用者最後點進去的那一格；沒點過就換終點（手抖點錯終點才改得回來）
      [from, to].forEach((el) => el.addEventListener("focus", () => (lastField = el)));
      // 「用我現在的位置」「在地圖上點選」也用同一個判斷順序：哪一格是空的就填哪一格，
      // 起點終點都可以自由混搭打字／現在位置／地圖點選三種方式，不是起點只能用定位、終點只能用地圖點選
      function targetField() {
        return !from.value.trim() ? from : !to.value.trim() ? to : lastField || to;
      }
      const quick = UI.el("div", "route__quick");
      quick.append(UI.el("span", "route__quick-label", "常用地點："));
      R.QUICK_PLACES.forEach((name) => {
        const b = button(name, "chip route__chip");
        b.addEventListener("click", () => {
          const target = targetField();
          target.value = name;
          pinned[target === from ? "from" : "to"] = null;
          if (from.value.trim() && to.value.trim()) go.click();
        });
        quick.append(b);
      });
      const msg = UI.el("p", "route__msg");
      msg.setAttribute("role", "status");
      const suggestBox = UI.el("div", "route__suggest");
      const result = UI.el("div", "route__result");
      const row = UI.el("div", "route__btns");
      row.append(go, me, pick, clear);
      body.replaceChildren(
        UI.el("p", "search__hint", "輸入起點和終點（地名、地址都可以），或用「用我現在的位置」「在地圖上點選」——起點終點都能自由混搭這三種方式，看看沿路過去哪裡最常出事。"),
        list, from, to, quick, row, msg, suggestBox, result,
        UI.el("p", "route__note", "依過去車禍紀錄提醒，不是即時路況或導航；路線與地名查詢使用 OpenStreetMap／OSRM 公開服務，偶爾較慢。"),
      );

      // 查不到時「你是不是要找」：從真實路名、常用地點裡挑最像的幾個（跟上方大搜尋欄位的拼字容錯用同一套邏輯）。
      // 路名跟地標分開比對：suggestRoads() 會把查詢開頭的「花蓮」去掉再比路名，但地標名稱本身就寫「花蓮火車站」這種含地名的全名，
      // 直接套 suggestRoads 兩邊對不起來（「火車站」vs「花蓮火車站」差 2 個字，超出容錯範圍），所以地標改用原字比編輯距離。
      function suggestPlaces(text) {
        const HR = root.HotRoads;
        if (!HR) return [];
        const roadNames = [...new Set((ctx.allAccidents() || []).map((a) => a.road).filter(Boolean))];
        const roadSug = HR.suggestRoads(text, roadNames, 3);
        const q = text.trim().slice(0, HR.QUERY_MAX);
        const landmarkNames = [...new Set(R.LANDMARKS.flatMap((lm) => lm.names))];
        const landmarkSug = q.length < 2 ? [] : landmarkNames
          .map((name) => ({ name, dist: HR.editDistance(q, name) }))
          .filter((x) => x.dist <= Math.max(1, Math.floor(q.length / 3)))
          .sort((a, b) => a.dist - b.dist)
          .slice(0, 3)
          .map((x) => x.name);
        return [...new Set([...roadSug, ...landmarkSug])].slice(0, 3);
      }
      function showSuggestions(names, field) {
        suggestBox.replaceChildren();
        if (!names.length) return;
        suggestBox.append(UI.el("span", "route__suggest-label", "你是不是要找："));
        names.forEach((name) => {
          const b = button(name, "chip route__chip");
          b.addEventListener("click", () => {
            field.value = name;
            pinned[field === from ? "from" : "to"] = null;
            suggestBox.replaceChildren();
            if (from.value.trim() && to.value.trim()) go.click();
          });
          suggestBox.append(b);
        });
      }

      // pinned.from / pinned.to：這一格是不是已經用「用我現在的位置」或「在地圖上點選」定好座標了（{lat,lon,label}）；
      // 使用者自己打字就會清掉，查詢時優先用 pinned，沒有才去 locate() 打字的文字
      const pinned = { from: null, to: null };
      let pickHandler = null;
      let last = null; // 上次查到的路線，篩選條件改變時重算
      let driveSession = null; // 目前開啟中的行車提醒（R.nextDangerAhead 的持續定位），stop() 關掉

      let myMarker = null; // 行車提醒開著時，標出「你目前在哪裡」的藍色脈動圖釘
      // 使用者按「停止」、跟 GPS 持續失敗時 driveAlert 自己收掉，都要恢復成同一種「沒在追蹤」的畫面狀態；
      // 寫成共用函式，之前只有「按停止」那條路徑會清掉定位圖釘，自動收掉那條忘了清，圖釘留在地圖上不會消失
      function resetDriveUI() {
        driveSession = null;
        drive.textContent = "開始行車提醒";
        driveAlertCard.hidden = true;
        if (myMarker) {
          ctx.layer.removeLayer(myMarker);
          myMarker = null;
        }
      }
      function stopDrive() {
        if (driveSession) driveSession.stop();
        resetDriveUI();
        driveMsg.textContent = "";
        driveMsg.classList.remove("is-error"); // 上次可能是因為定位失敗才關掉，殘留的紅字樣式不該留到下一次的一般提示
      }
      let drivePending = false; // 確認視窗開著時，擋掉重複點擊
      drive.addEventListener("click", async () => {
        if (driveSession) return stopDrive();
        if (!last || drivePending) return;
        drivePending = true;
        const ok = await UI.confirmLocation("開始行車提醒後，會持續取得你的位置，用來判斷快不快到前面統計的危險路段。");
        drivePending = false;
        if (!ok || driveSession) return; // 使用者取消，或等確認視窗開著的時候已經用別的方式啟動了
        // 一併問瀏覽器系統通知授權：這樣分頁切到背景、甚至螢幕鎖定時還是跳得出來；使用者拒絕也不影響原本的視覺＋語音提醒
        if ("Notification" in window && Notification.permission === "default") {
          try {
            await Notification.requestPermission();
          } catch (e) {
            /* 部分瀏覽器對這個 API 的回傳格式不同、或使用者忽略提示，都不影響後續啟動 */
          }
        }
        driveSession = UI.driveAlert.start({
          line: last.line,
          segs: last.segs,
          accidents: ctx.accidents,
          periodLabel: ctx.periodLabel,
          voiceEnabled: ctx.voiceEnabled || (() => true),
          // 下面三個 callback 都先擋掉「已經按了停止之後才慢慢回來」的那一次：clearWatch() 不會取消已經在路上的
          // 回呼，不擋的話警示卡片、狀態文字、定位圖釘都可能在使用者按停止之後又莫名其妙冒出來、永遠清不掉
          onAlert: (text) => {
            if (!driveSession) return;
            driveAlertCard.hidden = false;
            driveAlertCard.textContent = text;
          },
          // 都問定位授權了，至少要在地圖上標出「你現在在哪裡」，不是只在背後默默判斷
          onPosition: (p) => {
            if (!driveSession) return;
            const latlng = [p[0], p[1]];
            if (myMarker) return myMarker.setLatLng(latlng);
            myMarker = L.marker(latlng, {
              icon: L.divIcon({ className: "route-pin route-pin--me", html: UI.el("span", null, "你"), iconSize: [26, 26] }),
              keyboard: false,
              zIndexOffset: 500,
            }).addTo(ctx.layer);
          },
          onStatus: (text, err) => {
            if (!driveSession) return;
            driveMsg.textContent = text;
            driveMsg.classList.toggle("is-error", !!err);
          },
          // 定位持續失敗、driveAlert 自己收掉時，按鈕狀態要跟著同步，不能卡在「停止行車提醒」
          onStopped: resetDriveUI, // 不清 driveMsg：onStatus 剛顯示的錯誤原因要留著，不是悄悄恢復成空白
        });
        if (driveSession) {
          drive.textContent = "停止行車提醒";
          const notified = "Notification" in window && Notification.permission === "granted";
          driveMsg.textContent = notified
            ? "行車提醒已開啟：持續定位中，快到歷史事故熱點會跳出提醒（含瀏覽器系統通知）"
            : "行車提醒已開啟：持續定位中，快到歷史事故熱點會跳出提醒";
          driveMsg.classList.remove("is-error");
        } else {
          driveMsg.textContent = "這個瀏覽器不支援持續定位，無法開啟行車提醒";
          driveMsg.classList.add("is-error");
        }
      });
      const say = (t, err) => {
        msg.textContent = t;
        msg.classList.toggle("is-error", !!err);
      };
      const pin = (p, text) =>
        L.marker([p.lat, p.lon], { icon: L.divIcon({ className: "route-pin", html: UI.el("span", null, text), iconSize: [26, 26] }), keyboard: false }).addTo(ctx.layer);

      function stopPick() {
        if (pickHandler) ctx.map.off("click", pickHandler);
        pickHandler = null;
        pick.textContent = "在地圖上點選";
        ctx.map.getContainer().classList.remove("is-picking");
      }

      // 找地點：座標 → 常用地點 → 車禍資料裡的門牌／路名 → OpenStreetMap（換幾種說法再試）
      async function locate(text) {
        const m = text.match(COORD_RE);
        if (m) return { lat: Number(m[1]), lon: Number(m[2]), label: "地圖上點的位置" };
        const lm = R.findLandmark(text);
        if (lm) return lm;
        const addr = R.localAddress(text, ctx.allAccidents());
        if (addr) return addr;
        const tries = R.placeVariants(text);
        for (let i = 0; i < tries.length; i++) {
          if (i) await sleep(1100); // 地名查詢服務規定一秒最多一次
          const r = await root.HotData.route.geocode(tries[i]);
          if (r) return { lat: r.lat, lon: r.lon, label: r.name.split(",").slice(0, 3).join("，") };
        }
        return null;
      }
      const notFound = (text) =>
        `找不到「${text.trim()}」。可以改按「用我現在的位置」、「在地圖上點選」，或點上面的常用地點。`;

      // target：要填起點還是終點（from 或 to），由呼叫端決定——按鈕點擊時用 targetField() 自動判斷，
      // 使用者打字打「我家」「這裡」這種字樣時，go 按鈕會直接指定 from，不要再用 targetField() 誤判
      async function useCurrentLocation(target) {
        if (!navigator.geolocation) return say("這個瀏覽器不能取得位置，請改用「在地圖上點選」", true);
        const fieldName = target === from ? "起點" : "終點";
        const ok = await UI.confirmLocation(`要用你現在的位置當${fieldName}，查詢路線安全。`);
        if (!ok) return say("已取消，沒有取得你的位置。");
        say("正在取得你現在的位置…（瀏覽器問你要不要分享位置時，請按「允許」）");
        navigator.geolocation.getCurrentPosition(
          (pos) => {
            pinned[target === from ? "from" : "to"] = { lat: pos.coords.latitude, lon: pos.coords.longitude, label: "你現在的位置" };
            target.value = "我現在的位置";
            const other = target === from ? to : from;
            say(other.value.trim() ? "" : `好了！再${target === from ? "輸入終點" : "輸入起點"}，或點常用地點`);
            if (from.value.trim() && to.value.trim()) go.click();
          },
          () => say("沒辦法取得位置（可能沒有允許分享位置），請改用「在地圖上點選」", true),
          { enableHighAccuracy: true, timeout: 10000 },
        );
      }
      me.addEventListener("click", () => useCurrentLocation(targetField()));
      from.addEventListener("input", () => (pinned.from = null));
      to.addEventListener("input", () => (pinned.to = null));

      function draw(r, notifyStop) {
        if (Math.abs(r.a.lat - r.b.lat) < 0.0003 && Math.abs(r.a.lon - r.b.lon) < 0.0003) {
          ctx.layer.clearLayers();
          // 兩個點還是要畫出來：不然使用者會看到欄位裡有座標、地圖上卻什麼都沒有，以為是當掉了
          pin(r.a, "起");
          pin(r.b, "終");
          result.replaceChildren();
          say("起點和終點太近了（距離小於約 30 公尺），請換一個離遠一點的終點", true);
          return false; // 讓 run() 知道沒畫成功，不要把這個錯誤訊息蓋掉
        }
        // 篩選條件（期間、時段）改了會自動重畫：這種情況不能悄悄關掉行車提醒，要明確告知，
        // 不然使用者還以為系統繼續在背後追蹤，其實已經停了
        const wasDriving = !!driveSession;
        stopDrive();
        if (wasDriving && notifyStop) driveMsg.textContent = "篩選條件已改變，行車提醒已關閉，請重新按「開始行車提醒」。";
        ctx.layer.clearLayers();
        const pts = ctx.accidents();
        const h = R.routeHazards(r.line, pts, 30);
        const segs = R.dangerSegments(r.line, h.points, { radius: 30, threshold: "auto" });
        r.segs = segs; // 存起來給「開始行車提醒」重用，不用重算一次
        // 先畫一條深色寬線墊底，再畫白邊、彩色線：路線在滿滿的車禍點上也看得清楚（色弱也看得出粗細）
        L.polyline(r.line, Object.assign({ color: "#0b0f14", weight: 13, opacity: 0.85, interactive: false }, ctx.lineOpts)).addTo(ctx.layer);
        L.polyline(r.line, Object.assign({ color: "#ffffff", weight: 9, opacity: 0.95, interactive: false }, ctx.lineOpts)).addTo(ctx.layer);
        segs.forEach((s) => {
          L.polyline([s.from, s.to], Object.assign({ color: s.danger ? "#ff4fd8" : "#1f9d87", weight: s.danger ? 7 : 5, opacity: 1, dashArray: s.danger ? "10 6" : null, interactive: false }, ctx.lineOpts)).addTo(ctx.layer);
        });
        pin(r.a, "起");
        pin(r.b, "終");
        result.replaceChildren();
        result.append(UI.el("p", "route__meta", `起點：${r.a.label || "起點"}　→　終點：${r.b.label || "終點"}`));
        const avoidMsg = r.avoid && R.routeAvoidMessage(r.avoid);
        if (avoidMsg) result.append(UI.el("p", "route__avoid" + (r.avoid.allBlocked ? " is-warn" : ""), avoidMsg));
        result.append(UI.el("p", "route__sum", R.summaryText(h, ctx.periodLabel())));
        result.append(UI.el("p", "route__meta", `開車約 ${r.km} 公里、${r.minutes} 分鐘；粉紫色虛線＝這條路上車禍特別密集的路段`));
        drive.hidden = false;
        result.append(drive, driveMsg, driveAlertCard);
        result.append(UI.el("p", "route__drive-note", "開啟後會持續定位，快到前面統計的危險路段時跳出提醒（視覺＋語音），離開這個頁面或按「停止行車提醒」就會關掉。"));
        if (ctx.safety) UI.safetyLines(result, h.points, ctx.safety());
        if (h.top.length) {
          result.append(UI.el("h3", "search__h", "沿路最常出事的地點"));
          const ol = UI.el("ol", "route__list");
          h.top.forEach((t) => {
            const b = button(`${t.name}（${t.count} 件${t.deaths ? `，死亡 ${t.deaths}` : ""}）`, "route__item");
            b.addEventListener("click", () => {
              UI.showMap(ctx.map.getContainer()); // 清單在地圖下面：捲回地圖才看得到
              ctx.map.setView([t.lat, t.lon], 17);
            });
            const li = UI.el("li");
            li.append(b);
            ol.append(li);
          });
          result.append(ol);
        }
        const cams = R.camerasNear(r.line, ctx.cameras(), 150);
        if (cams.length) {
          result.append(UI.el("h3", "search__h", `沿路的公路局監視器（${cams.length} 支，點了看即時路況）`));
          const ul = UI.el("ul", "route__list");
          cams.slice(0, 8).forEach((c) => {
            const b = button(c.name, "route__item");
            b.addEventListener("click", () => {
              UI.showMap(ctx.map.getContainer());
              ctx.map.setView([c.lat, c.lon], 16);
              ctx.openCam(c);
            });
            const li = UI.el("li");
            li.append(b);
            ul.append(li);
          });
          result.append(ul);
        }
        return true;
      }

      async function run(a, b) {
        say("查詢路線中…");
        go.disabled = true;
        try {
          const candidates = await root.HotData.route.driveAlternatives(a, b);
          if (!candidates.length) return say("這兩個地點之間找不到開車路線，請換個地點試試", true);
          // 自動避開：候選路線裡挑一條盡量不經過「未結案」異常事件的（詳見 R.pickSafeRoute）
          const pick = R.pickSafeRoute(candidates, ctx.incidents ? ctx.incidents() : []);
          const r = pick.chosen;
          last = Object.assign({ a, b, avoid: pick }, r);
          if (!draw(last)) return; // 畫不成功（例如起訖點太近）：draw() 已經顯示過原因，不要把訊息蓋掉
          ctx.map.fitBounds(L.latLngBounds(r.line), { padding: [30, 30] });
          say("");
        } catch (err) {
          say(err.message, true);
        } finally {
          go.disabled = false;
        }
      }

      // go 按鈕跟「在地圖上點選」點完之後，都要做同一件事：起點終點各自優先用 pinned（定位／地圖點選），
      // 沒有才去 locate() 打字的文字，兩邊都有了才真的查路線——寫成共用函式，兩條路徑共用同一份邏輯不會兜不起來
      async function resolveAndRun() {
        if (!from.value.trim() || !to.value.trim()) return say("請輸入起點和終點，或點常用地點、「在地圖上點選」", true);
        ctx.layer.clearLayers();
        result.replaceChildren();
        suggestBox.replaceChildren();
        last = null;
        say("找地點中…");
        go.disabled = true;
        try {
          // 起點寫「我家」「這裡」：改用手機定位（終點不行，因為定位只能拿到「現在」的位置，當目的地沒有意義）
          if (!pinned.from && R.meansHere(from.value)) return useCurrentLocation(from);
          if (!pinned.to && R.meansHere(to.value)) return say("終點請輸入地名或地址（例：慈濟醫院、中山路100號），或用「在地圖上點選」／「用我現在的位置」", true);
          const a = pinned.from || (await locate(from.value));
          if (!a) {
            showSuggestions(suggestPlaces(from.value), from);
            return say(notFound(from.value), true);
          }
          const b = pinned.to || (await locate(to.value));
          if (!b) {
            showSuggestions(suggestPlaces(to.value), to);
            return say(notFound(to.value), true);
          }
          await run(a, b);
        } catch (err) {
          say(err.message, true);
        } finally {
          go.disabled = false;
        }
      }
      go.addEventListener("click", () => {
        stopPick();
        resolveAndRun();
      });
      // 在地圖上點選：只要求點「還沒定好的那一格」——如果起點已經用文字打好或用「用我現在的位置」定位過，
      // 這裡就只要再點一個終點，不用兩格都重新點；兩格都已經有值的話，改成覆蓋使用者最後點進去的那一格
      pick.addEventListener("click", () => {
        if (pickHandler) return stopPick();
        const needs = [];
        if (!from.value.trim()) needs.push(from);
        if (!to.value.trim()) needs.push(to);
        if (!needs.length) needs.push(lastField === to ? to : from);
        ctx.layer.clearLayers();
        // 另一格已經有定位／地圖點選過的座標：補畫圖釘，使用者點下一個點時才看得到兩點的相對位置
        [from, to].forEach((f) => {
          if (!needs.includes(f) && pinned[f === from ? "from" : "to"]) pin(pinned[f === from ? "from" : "to"], f === from ? "起" : "終");
        });
        let idx = 0;
        const label = (f) => (f === from ? "起點" : "終點");
        say(`請在地圖上點${label(needs[0])}`);
        pick.textContent = "取消點選";
        ctx.map.getContainer().classList.add("is-picking");
        UI.showMap(ctx.map.getContainer()); // 路線面板在地圖右邊或下面，捲過去才點得到
        pickHandler = (e) => {
          const field = needs[idx];
          const p = { lat: e.latlng.lat, lon: e.latlng.lng, label: `地圖上點的${label(field)}` };
          pinned[field === from ? "from" : "to"] = p;
          field.value = `${p.lat.toFixed(5)}, ${p.lon.toFixed(5)}`;
          pin(p, field === from ? "起" : "終");
          idx++;
          if (idx < needs.length) return say(`請在地圖上點${label(needs[idx])}`);
          stopPick();
          resolveAndRun();
        };
        ctx.map.on("click", pickHandler);
      });
      clear.addEventListener("click", () => {
        stopPick();
        stopDrive();
        ctx.layer.clearLayers();
        result.replaceChildren();
        suggestBox.replaceChildren();
        from.value = "";
        to.value = "";
        last = null;
        pinned.from = null;
        pinned.to = null;
        say("");
      });
      [from, to].forEach((el) => el.addEventListener("keydown", (e) => {
        if (e.key === "Enter") go.click();
      }));

      return {
        // 篩選條件（期間、時段）改了：沿線車禍跟著重算
        refresh() {
          if (last) draw(last, true);
        },
        hide() {
          stopPick();
          stopDrive(); // 離開這個頁面就不該繼續在背景定位
        },
      };
    },
  };
})(this);
