// 行車中警示：開車途中持續定位，快到歷史事故熱點就跳出卡片＋念出來。
// 跟「查路線看整段統計」是互補，不是取代——查完路線後才能開啟，用同一份危險段資料。
// 語音優先用克隆聲音零件拼接（檔案還沒備齊前，自動退回瀏覽器內建語音合成）。
(function (root) {
  const UI = root.HotUI;
  const R = root.HotRoute;

  function speakBrowserTTS(text) {
    if (!("speechSynthesis" in window)) return false;
    try {
      window.speechSynthesis.cancel(); // 上一句還沒講完就被新的蓋過去，避免疊在一起
      const u = new SpeechSynthesisUtterance(text);
      u.lang = "zh-TW";
      u.rate = 0.95;
      window.speechSynthesis.speak(u);
      return true;
    } catch (e) {
      return false;
    }
  }

  // 瀏覽器系統通知：分頁沒在前景、甚至被切到背景分頁時，也能用作業系統層級的通知跳出來提醒。
  // 權限要使用者先同意過（在開始行車提醒時一併問），這裡只負責「有權限就發、沒有就安靜跳過」，不自己要求授權。
  function notifyBrowser(text) {
    if (!("Notification" in window)) return;
    if (Notification.permission !== "granted") return;
    try {
      new Notification("危險路段提醒", { body: text, tag: "hotx-drive-alert" });
    } catch (e) {
      /* 部分瀏覽器/情境建立 Notification 會丟例外（例如行動版 Chrome 要求走 ServiceWorker），安靜忽略即可 */
    }
  }

  // 克隆聲音零件拼接播放：voiceClips 備好之後接這裡（{ play(text): Promise<boolean> }），
  // 回傳 false 代表零件不齊全，呼叫端會自動退回瀏覽器語音，不會整個啞掉。
  function speak(text, enabled) {
    if (!enabled) return;
    const clips = root.HotVoiceClips;
    if (clips && typeof clips.play === "function") {
      Promise.resolve(clips.play(text)).then((ok) => {
        if (!ok) speakBrowserTTS(text);
      });
      return;
    }
    speakBrowserTTS(text);
  }

  UI.driveAlert = {
    // ctx：{ line（目前路線座標）, segs（R.dangerSegments 切好的危險段）, accidents()（沿線車禍，算死傷明細用）,
    //       periodLabel()：目前篩選的統計期間文字（跟卡片上「這段路線沿線發生過…」用同一份，沒給就用預設文字）,
    //       voiceEnabled()：設定裡是否開語音, onAlert(text, hit)：跳出警示卡片, onStatus(text, err)：狀態列文字,
    //       onPosition(p, accuracy)：每次定位更新都會呼叫（不管精度夠不夠），讓畫面上能標出「你目前在哪裡」,
    //       onStopped()：定位失敗持續發生、系統自己收掉行車提醒時呼叫，讓外層按鈕狀態跟著同步 }
    start(ctx) {
      // 回傳 null 就代表沒開成功：跟上面同樣的理由，這裡不呼叫 ctx.onStatus，交給呼叫端看回傳值自己顯示錯誤
      if (!navigator.geolocation) return null;
      const warned = new Map(); // 小段編號 → 警示當下的時間；R.nextDangerAhead 會依距離或冷卻時間自動解除
      let stopped = false;
      function clearUp() {
        if (stopped) return;
        stopped = true;
        navigator.geolocation.clearWatch(watchId);
        try {
          window.speechSynthesis && window.speechSynthesis.cancel();
        } catch (e) {
          /* 不支援語音合成就算了 */
        }
      }
      const watchId = navigator.geolocation.watchPosition(
        (pos) => {
          const p = [pos.coords.latitude, pos.coords.longitude];
          if (ctx.onPosition) ctx.onPosition(p, pos.coords.accuracy); // 不管精度夠不夠，先讓畫面標出目前位置
          // 定位精度太差（例如剛開 GPS、訊號不好）才不判斷危險段，寧可晚一點提醒也不要亂跳假警報
          if (pos.coords.accuracy && pos.coords.accuracy > 80) return;
          const hit = R.nextDangerAhead(p, ctx.line, ctx.segs, warned, { lookaheadM: 400, offRouteRadius: 60 });
          if (!hit) return;
          hit.indices.forEach((i) => warned.set(i, Date.now())); // 整個危險區間都標記，同一段路不會連環跳好幾次
          const detail = R.segmentDetail(hit.segment, ctx.accidents(), 30);
          const text = R.dangerAlertText(detail, ctx.periodLabel ? ctx.periodLabel() : "");
          ctx.onAlert(text, hit);
          speak(text, ctx.voiceEnabled());
          notifyBrowser(text);
        },
        () => {
          // 持續定位失敗（例如使用者收回定位授權）：自己收掉，不要讓按鈕卡在「停止行車提醒」卻其實已經沒在追蹤
          clearUp();
          ctx.onStatus("無法取得即時定位（可能沒有允許分享位置），行車提醒已停止", true);
          if (ctx.onStopped) ctx.onStopped();
        },
        { enableHighAccuracy: true, maximumAge: 5000, timeout: 15000 },
      );
      // 「行車提醒已開啟」這句不在這裡呼叫 ctx.onStatus：這裡還在 start() 執行中、呼叫端的 driveSession 變數
      // 要等這個函式整個 return 完才會被賦值，這時候呼叫 onStatus 的話，呼叫端根本沒辦法用 driveSession 判斷
      // 「這次呼叫是不是還算數」（擋掉按了停止之後才慢慢回來的回呼用的那個判斷）——交給呼叫端在拿到回傳值之後自己顯示
      return { stop: clearUp };
    },
  };
})(this);
