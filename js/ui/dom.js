// 畫面元件共用：建 DOM 節點（一律 textContent）、顏色。
(function (root) {
  const HotUI = (root.HotUI = root.HotUI || {});
  HotUI.el = function el(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined && text !== null) node.textContent = text;
    return node;
  };
  // 路段分級用紫色系，紅／橘只留給死亡／受傷
  HotUI.TIER_COLOR = { high: "#7b2cbf", mid: "#a35bd6", low: "#cfa6f0" };
  // AI 偵測種類；機車用綠色，才不會跟「受傷事故」的黃色搞混
  HotUI.KIND_COLOR = { car: "#5b9bd5", moto: "#2ee66b", rock: "#e08a45", debris: "#9aa5b1" };
  // 車禍：死亡＝紅、受傷＝黃（警戒色）；白天淺、晚上深，深色也調得夠亮，在深色地圖上看得到
  HotUI.SEV_COLOR = { death: "#ff1a1a", injury: "#ffe100" };
  HotUI.SEV_SHADE = {
    death: { day: "#ff7070", night: "#d10000" },
    injury: { day: "#fff27a", night: "#f2b200" },
  };
  HotUI.DAY_HOURS = [6, 18]; // 06:00～17:59 算白天
  HotUI.isDay = (hour) => hour >= HotUI.DAY_HOURS[0] && hour < HotUI.DAY_HOURS[1];
  // 色弱友善（顯示設定）：死亡改橘、受傷改藍——紅綠色弱也分得出橘和藍
  HotUI.SEV_SHADE_CVD = {
    death: { day: "#ff9a3c", night: "#e66a00" },
    injury: { day: "#7fc3ff", night: "#2f7fd9" },
  };
  HotUI.cvd = () => typeof document !== "undefined" && document.documentElement.dataset.cvd === "on";
  HotUI.sevShade = () => (HotUI.cvd() ? HotUI.SEV_SHADE_CVD : HotUI.SEV_SHADE);
  HotUI.sevColor = (severity, hour) => {
    const shade = HotUI.sevShade()[severity] || HotUI.sevShade().injury;
    return HotUI.isDay(hour) ? shade.day : shade.night;
  };
  // 地圖不在畫面上才捲過去（電腦版地圖固定在左邊，一直看得到，就不用捲）
  HotUI.showMap = function showMap(node) {
    if (!node) return;
    const r = node.getBoundingClientRect();
    if (r.top < 0 || r.bottom > window.innerHeight + 2) node.scrollIntoView({ behavior: "smooth", block: "center" });
  };
  HotUI.TEXT_MUT = "#a2b0c0"; // 圖例「真實／模擬」示意用的中性色
  // 排行前三名：金、銀、銅（老師 11/9：前三名上色）；不用紅黃，避免跟死亡／受傷搞混
  HotUI.medalClass = (rank) => ["", " is-gold", " is-silver", " is-bronze"][rank] || "";

  // 用到定位（GPS）前先問一次：瀏覽器的系統授權視窗只有第一次會跳，之後同一個網站不會再問，
  // 但定位是敏感資訊，每次要用都讓使用者自己確認一次，不要悄悄用掉。回傳 Promise<boolean>。
  HotUI.confirmLocation = function confirmLocation(message) {
    return new Promise((resolve) => {
      const dialog = document.createElement("dialog");
      dialog.className = "login-dialog";
      const box = HotUI.el("div", "login");
      box.append(HotUI.el("h2", "login__title", "需要用到你的位置"));
      box.append(HotUI.el("p", null, message));
      const btns = HotUI.el("div", "login__btns");
      const cancel = HotUI.el("button", "auth__btn", "取消");
      cancel.type = "button";
      const ok = HotUI.el("button", "auth__btn auth__btn--main", "確定");
      ok.type = "button";
      btns.append(cancel, ok);
      box.append(btns);
      dialog.append(box);
      document.body.append(dialog);
      const done = (result) => {
        dialog.close();
        dialog.remove();
        resolve(result);
      };
      cancel.addEventListener("click", () => done(false));
      ok.addEventListener("click", () => done(true));
      dialog.addEventListener("cancel", () => done(false)); // 按 Esc 也算取消
      dialog.addEventListener("click", (e) => e.target === dialog && done(false)); // 點背景（視窗外）也算取消
      dialog.showModal();
    });
  };
})(this);
