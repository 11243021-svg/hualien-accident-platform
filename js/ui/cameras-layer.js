// 攝影機圖層：攝影機圖示，點開看公路局即時影像（串流）、即時畫面連結、情境模擬影片、偵測件數。
(function (root) {
  const UI = root.HotUI;
  // 即時影像：16:9 黑框先佔好位置；連不上顯示提示
  function liveBox() {
    const wrap = UI.el("div", "cam__live-box");
    const img = UI.el("img", "cam__live-img");
    img.alt = "公路局即時影像";
    const fail = UI.el("p", "cam__live-fail", "這支監視器目前連不上（公路局維修或暫停服務），請稍後再試，或點其他監視器");
    fail.hidden = true;
    img.addEventListener("error", () => (fail.hidden = false));
    img.addEventListener("load", () => (fail.hidden = true));
    wrap.append(img, fail);
    return { wrap, img };
  }
  // 直播重新連線：先拿掉網址再放回去，瀏覽器才會重新下載
  function reconnect(img, src) {
    img.removeAttribute("src");
    setTimeout(() => (img.src = src), 50);
  }
  function popup(cam, snap, extra) {
    const box = UI.el("div", "pop cam");
    let live = null;
    if (snap) {
      live = liveBox();
      const tools = UI.el("div", "cam__tools");
      const full = UI.el("button", "cam__tool", "⛶ 全螢幕看");
      const again = UI.el("button", "cam__tool", "↻ 畫面卡住？重新連線");
      full.type = again.type = "button";
      full.addEventListener("click", () => UI.viewImage(snap, "公路局即時影像", true));
      again.addEventListener("click", () => reconnect(live.img, snap));
      live.img.classList.add("is-zoomable");
      live.img.title = "點一下全螢幕看";
      live.img.addEventListener("click", () => UI.viewImage(snap, "公路局即時影像", true));
      tools.append(full, again);
      box.append(live.wrap, UI.el("p", "cam__live-note", "公路局即時影像（直播）"), tools);
    }
    const nm = root.HotCameras.splitName(cam.name);
    box.append(UI.el("div", "pop__head cam__name", nm.main));
    if (nm.sub) box.append(UI.el("div", "cam__sub", nm.sub));
    const dl = UI.el("dl", "pop__rows");
    const road = root.HotCameras.roadText(cam);
    const staff = extra && extra.canDetect && extra.canDetect(); // 交通警察隊、系統管理員才看測試／模擬件數
    const sim = cam.count - (cam.real || 0) - (cam.test || 0);
    const rows = [
      ...(road ? [["所在道路", road]] : []),
      ["座標", `${cam.lat.toFixed(6)}, ${cam.lon.toFixed(6)}`],
      ["AI 偵測到", `${cam.real || 0} 件`],
      ...(staff && cam.test ? [["測試時記的", `${cam.test} 件`]] : []),
      ...(staff && sim > 0 ? [["模擬資料", `${sim} 件`]] : []),
      ["最近一次", cam.latest ? cam.latest.replace("T", " ") : "—"],
    ];
    rows.forEach(([k, v]) => dl.append(UI.el("dt", null, k), UI.el("dd", null, v)));
    box.append(dl);
    if (cam.liveUrl && extra && extra.canDetect && extra.canDetect()) {
      const go = UI.el("button", "auth__btn auth__btn--main cam__detect", "用這台偵測（畫圍籬）");
      go.type = "button";
      go.addEventListener("click", () => extra.onDetect(cam));
      box.append(go);
    }
    if (cam.liveUrl && !snap) { // 沒有直播網址時才給公路局網頁連結
      const a = UI.el("a", "cam__live", "開啟即時畫面 ↗");
      a.href = cam.liveUrl;
      a.target = "_blank";
      a.rel = "noopener";
      box.append(a);
    }
    if (cam.videos.length) {
      // 影片框一開始就佔好 16:9 的位置，小卡片打開時高度就固定，不會播放後才長高被切到畫面外
      const player = UI.el("video", "cam__video");
      player.controls = true;
      player.muted = true;
      player.playsInline = true;
      const note = UI.el("p", "pop__note", "點上方按鈕播放");
      player.addEventListener("error", () => {
        if (player.getAttribute("src")) note.textContent = "影片檔未放入 web/videos";
      });
      const btns = UI.el("div", "cam__btns");
      cam.videos.forEach((v) => {
        const b = UI.el("button", "cam__btn", v.title);
        b.type = "button";
        b.addEventListener("click", () => {
          btns.querySelectorAll(".cam__btn").forEach((x) => x.classList.toggle("is-on", x === b));
          note.textContent = `正在播放：${v.title}`;
          player.src = v.file;
          player.play().catch(() => {});
        });
        btns.append(b);
      });
      box.append(UI.el("div", "pop__note", "情境模擬影片："), btns, player, note);
    }
    return { box, img: live && live.img };
  }
  const POPUP_OPTS = { className: "hot-popup", minWidth: 320, maxWidth: 360, autoPanPaddingTopLeft: [60, 20] };
  // 攝影機清單有沒有變：id＋件數＋最近一次都一樣就不用重畫
  const signature = (cams) => cams.map((c) => `${c.id}|${c.count}|${c.real || 0}|${c.latest || ""}`).join(";");
  // 監視器圖示：有真實偵測的右上角加數字小標籤（真實偵測的點就在監視器位置，會被圖示蓋住，所以用數字表示）
  const iconCache = {};
  function camIcon(real, detecting, picked, viewed) {
    const num = real > 99 ? "99+" : String(real || 0);
    const key = num + (detecting ? "|on" : "") + (picked ? "|picked" : "") + (viewed ? "|viewed" : "");
    if (!iconCache[key]) {
      const html = real ? `<span class="cam-badge">${num}</span>` : "";
      // 偵測主機正在偵測這台：外圈加紅色脈動，一看就知道是哪一台
      // AI 偵測選的那台換成天藍色（紫色會跟安全指數的紫色圓圈混在一起）
      // 看過（點開過）的監視器加天藍色外框，才知道剛剛點的是哪一台
      iconCache[key] = L.divIcon({ className: "cam-icon" + (picked ? " is-picked" : "") + (detecting ? " is-detecting" : "") + (viewed ? " is-viewed" : ""), html, iconSize: [28, 28] });
    }
    return iconCache[key];
  }
  UI.cameras = {
    // openPopup(lat, lon, content, opts)：由地圖主程式提供，小卡片獨立開在地圖上，
    // 圖層重畫時不會被關掉（正在播放的影片也不會停）
    // extra：{ canDetect() → 這個人能不能用 AI 偵測, onDetect(cam) → 帶著這支監視器切到 AI 偵測畫面 }
    create(map, openPopup, extra) {
      const layer = L.layerGroup();
      let drawn = null; // 上次畫的 { sig, visible }
      let camPopup = null;
      let liveImg = null;
      // 關掉串流：把圖片的網址拿掉，瀏覽器就會停止下載
      const stopLive = () => {
        if (liveImg) liveImg.removeAttribute("src");
        liveImg = null;
      };
      // 小卡片關掉（按 ×、開了別的小卡片、圖層隱藏）就停止串流，不在背景一直耗網路
      map.on("popupclose", (e) => {
        if (e.popup === camPopup) stopLive();
      });
      let viewedId = ""; // 最近點開的監視器
      let last = null; // 上次 update 的參數（點開別台時要重畫圖示）
      function openCam(cam) {
        stopLive();
        if (viewedId !== cam.id) {
          viewedId = cam.id;
          if (last) {
            drawn = null;
            api.update(...last);
          }
        }
        const stream = root.HotCameras.streamUrl(cam);
        const { box, img } = popup(cam, stream, extra);
        // 手機地圖較窄，小卡片最小寬度不超過地圖寬度
        const minWidth = Math.max(200, Math.min(POPUP_OPTS.minWidth, map.getSize().x - 60));
        camPopup = openPopup(cam.lat, cam.lon, box, Object.assign({}, POPUP_OPTS, { minWidth }));
        if (!img) return;
        liveImg = img;
        img.src = stream;
      }
      // 點到的位置附近（畫面上 28px 內）還有別支監視器：先列出來讓人選，不然疊在下面的那支點不到
      function pickNear(cam, cams) {
        const p0 = map.latLngToContainerPoint([cam.lat, cam.lon]);
        const near = cams.filter((c) => map.latLngToContainerPoint([c.lat, c.lon]).distanceTo(p0) < 28);
        if (near.length < 2) return openCam(cam);
        const box = UI.el("div", "pop cam-pick");
        box.append(UI.el("div", "pop__head", `這裡有 ${near.length} 支監視器，要看哪一支？`));
        near.forEach((c) => {
          const b = UI.el("button", "cam-pick__btn", root.HotCameras.splitName(c.name).main);
          b.type = "button";
          b.addEventListener("click", () => openCam(c));
          box.append(b);
        });
        box.append(UI.el("p", "pop__note", "也可以把地圖放大，疊在一起的監視器就會分開。"));
        openPopup(cam.lat, cam.lon, box);
      }
      const api = {
        open: openCam,
        // detectingId：偵測主機正在偵測的監視器 id；pickedId：AI 偵測畫面選的監視器 id（沒有就是空字串）
        update(cams, visible, detectingId, pickedId) {
          last = [cams, visible, detectingId, pickedId];
          const sig = visible ? signature(cams) + "#" + (detectingId || "") + "#" + (pickedId || "") + "#" + viewedId : "";
          if (drawn && drawn.sig === sig && drawn.visible === visible) return;
          drawn = { sig, visible };
          layer.clearLayers();
          if (!visible) {
            if (camPopup && camPopup.isOpen()) camPopup.close(); // 電腦版小卡片、手機版資料卡都有 close()
            camPopup = null;
            map.removeLayer(layer);
            return;
          }
          cams.forEach((cam) => {
            const on = !!detectingId && cam.id === detectingId;
            const picked = !!pickedId && cam.id === pickedId;
            const viewed = cam.id === viewedId;
            L.marker([cam.lat, cam.lon], { icon: camIcon(cam.real, on, picked, viewed), zIndexOffset: on || picked || viewed ? 1100 : 1000 })
              .bindTooltip(() => UI.el("span", null, `${on ? "AI 偵測中｜" : picked ? "AI 偵測已選｜" : viewed ? "剛剛看的｜" : ""}${root.HotCameras.splitName(cam.name).main}（AI 偵測到 ${cam.real || 0} 件）`), { direction: "top", offset: [0, -14], className: "hot-tip" })
              .on("click", () => pickNear(cam, cams))
              .addTo(layer);
          });
          layer.addTo(map);
        },
      };
      return api;
    },
  };
})(this);
