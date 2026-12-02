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
      const me = button("用我現在的位置當起點");
      const pick = button("在地圖上點選");
      const clear = button("清除");
      const drive = button("開始行車提醒", "auth__btn route__drive");
      drive.hidden = true;
      const driveMsg = UI.el("p", "route__drive-msg");
      driveMsg.setAttribute("role", "status");
      const driveAlertCard = UI.el("div", "route__drive-alert");
      driveAlertCard.setAttribute("role", "alert"); // 比 status 更強勢，螢幕報讀使用者才不會錯過危險警示
      driveAlertCard.hidden = true;
      // 常用地點：點一下就填進還空著的那一格
      let lastField = null; // 使用者最後點進去的那一格；沒點過就換終點（手抖點錯終點才改得回來）
      [from, to].forEach((el) => el.addEventListener("focus", () => (lastField = el)));
      const quick = UI.el("div", "route__quick");
      quick.append(UI.el("span", "route__quick-label", "常用地點："));
      R.QUICK_PLACES.forEach((name) => {
        const b = button(name, "chip route__chip");
        b.addEventListener("click", () => {
          const target = !from.value.trim() ? from : !to.value.trim() ? to : lastField || to;
          target.value = name;
          if (target === from) myPos = null;
          if (from.value.trim() && to.value.trim()) go.click();
        });
        quick.append(b);
      });
      const msg = UI.el("p", "route__msg");
      msg.setAttribute("role", "status");
      const result = UI.el("div", "route__result");
      const row = UI.el("div", "route__btns");
      row.append(go, me, pick, clear);
      body.replaceChildren(
        UI.el("p", "search__hint", "輸入起點和終點（地名、地址都可以），或在地圖上依序點兩個點，看看沿路過去哪裡最常出事。"),
        list, from, to, quick, row, msg, result,
        UI.el("p", "route__note", "依過去車禍紀錄提醒，不是即時路況或導航；路線與地名查詢使用 OpenStreetMap／OSRM 公開服務，偶爾較慢。"),
      );

      let picked = []; // 地圖上點的點
      let myPos = null; // 「用我現在的位置」拿到的座標
      let pickHandler = null;
      let last = null; // 上次查到的路線，篩選條件改變時重算
      let driveSession = null; // 目前開啟中的行車提醒（R.nextDangerAhead 的持續定位），stop() 關掉

      function stopDrive() {
        if (driveSession) driveSession.stop();
        driveSession = null;
        drive.textContent = "開始行車提醒";
        driveAlertCard.hidden = true;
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
        driveSession = UI.driveAlert.start({
          line: last.line,
          segs: last.segs,
          accidents: ctx.accidents,
          periodLabel: ctx.periodLabel,
          voiceEnabled: ctx.voiceEnabled || (() => true),
          onAlert: (text) => {
            driveAlertCard.hidden = false;
            driveAlertCard.textContent = text;
          },
          onStatus: (text, err) => {
            driveMsg.textContent = text;
            driveMsg.classList.toggle("is-error", !!err);
          },
          // 定位持續失敗、driveAlert 自己收掉時，按鈕狀態要跟著同步，不能卡在「停止行車提醒」
          onStopped: () => {
            driveSession = null;
            drive.textContent = "開始行車提醒";
          },
        });
        if (driveSession) drive.textContent = "停止行車提醒";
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
        `找不到「${text.trim()}」。可以改按「用我現在的位置當起點」、「在地圖上點選」，或點上面的常用地點。`;

      me.addEventListener("click", async () => {
        if (!navigator.geolocation) return say("這個瀏覽器不能取得位置，請改用「在地圖上點選」", true);
        const ok = await UI.confirmLocation("要用你現在的位置當起點，查詢這附近的路線安全。");
        if (!ok) return say("已取消，沒有取得你的位置。");
        say("正在取得你現在的位置…（瀏覽器問你要不要分享位置時，請按「允許」）");
        navigator.geolocation.getCurrentPosition(
          (pos) => {
            myPos = { lat: pos.coords.latitude, lon: pos.coords.longitude, label: "你現在的位置" };
            from.value = from.value.trim() && R.meansHere(from.value) ? from.value : "我現在的位置";
            say(to.value.trim() ? "" : "好了！再輸入終點，或點常用地點");
            if (to.value.trim()) go.click();
          },
          () => say("沒辦法取得位置（可能沒有允許分享位置），請改用「在地圖上點選」", true),
          { enableHighAccuracy: true, timeout: 10000 },
        );
      });
      from.addEventListener("input", () => (myPos = null));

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

      go.addEventListener("click", async () => {
        stopPick();
        if (!from.value.trim() || !to.value.trim()) return say("請輸入起點和終點，或點常用地點、「在地圖上點選」", true);
        // 新的查詢先把舊結果收掉，才不會看到上一次的路線
        ctx.layer.clearLayers();
        result.replaceChildren();
        last = null;
        say("找地點中…");
        go.disabled = true;
        try {
          // 起點寫「我家」「這裡」：改用手機定位（終點不行，因為定位只能拿到「現在」的位置）
          if (!myPos && R.meansHere(from.value)) {
            go.disabled = false;
            return me.click();
          }
          if (R.meansHere(to.value)) return say("終點請輸入地名或地址（例：慈濟醫院、中山路100號），或用「在地圖上點選」", true);
          const a = myPos || (await locate(from.value));
          if (!a) return say(notFound(from.value), true);
          const b = await locate(to.value);
          if (!b) return say(notFound(to.value), true);
          await run(a, b);
        } catch (err) {
          say(err.message, true);
        } finally {
          go.disabled = false;
        }
      });
      // 在地圖上點選：如果已經用「用我現在的位置當起點」設好起點，這裡就只要再點一個終點，不用重點兩次
      pick.addEventListener("click", () => {
        if (pickHandler) return stopPick();
        const startFromMyPos = !!myPos;
        picked = startFromMyPos ? [Object.assign({ label: "你現在的位置" }, myPos)] : [];
        ctx.layer.clearLayers();
        if (startFromMyPos) pin(picked[0], "起");
        say(startFromMyPos ? "起點已經是你現在的位置，請在地圖上點終點" : "請在地圖上點起點");
        pick.textContent = "取消點選";
        ctx.map.getContainer().classList.add("is-picking");
        UI.showMap(ctx.map.getContainer()); // 路線面板在地圖右邊或下面，捲過去才點得到
        pickHandler = (e) => {
          const p = { lat: e.latlng.lat, lon: e.latlng.lng };
          picked.push(p);
          p.label = picked.length === 1 ? "地圖上點的起點" : "地圖上點的終點";
          pin(p, picked.length === 1 ? "起" : "終");
          if (picked.length === 1) return say("請在地圖上點終點");
          stopPick();
          if (!startFromMyPos) from.value = `${picked[0].lat.toFixed(5)}, ${picked[0].lon.toFixed(5)}`;
          to.value = `${picked[picked.length - 1].lat.toFixed(5)}, ${picked[picked.length - 1].lon.toFixed(5)}`;
          run(picked[0], picked[picked.length - 1]);
        };
        ctx.map.on("click", pickHandler);
      });
      clear.addEventListener("click", () => {
        stopPick();
        stopDrive();
        ctx.layer.clearLayers();
        result.replaceChildren();
        from.value = "";
        to.value = "";
        last = null;
        myPos = null;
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
