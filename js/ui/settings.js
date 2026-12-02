// 顯示設定：模式（簡易／完整）、字的大小、畫面風格。記在瀏覽器，只能選這裡列出的選項。
// 設定寫在 <html data-mode data-font data-theme>，樣式由 style.css 依這三個屬性切換。
(function (root) {
  const UI = root.HotUI;
  const KEY = "hotspot.display";
  const OPTIONS = {
    mode: { label: "模式", items: [["simple", "簡易", "地圖＋四個大按鈕，只留最常用的"], ["full", "完整", "所有篩選、圖表、排行都看得到"]] },
    font: { label: "字的大小", items: [["normal", "標準"], ["large", "大"], ["xlarge", "特大"]] },
    theme: { label: "畫面風格", items: [["dark", "深色"], ["light", "淺色"], ["contrast", "高對比"]] },
    cvd: { label: "顏色", items: [["off", "標準", "紅色＝死亡、黃色＝受傷"], ["on", "色弱友善", "橘色菱形＝死亡、藍色圓點＝受傷（紅綠色弱也分得出來）"]] },
    voice: { label: "行車語音提醒", items: [["on", "開啟", "開車查完路線後按「開始行車提醒」，快到歷史事故熱點會用語音提醒"], ["off", "關閉", "只顯示卡片，不出聲"]] },
  };
  const DEFAULT = { mode: "full", font: "normal", theme: "dark", cvd: "off", voice: "on" };
  const valid = (k, v) => OPTIONS[k].items.some(([x]) => x === v);

  function load() {
    try {
      const raw = JSON.parse(window.localStorage.getItem(KEY) || "null");
      if (!raw) return null;
      const s = Object.assign({}, DEFAULT);
      Object.keys(DEFAULT).forEach((k) => valid(k, raw[k]) && (s[k] = raw[k]));
      return s;
    } catch (e) {
      return null;
    }
  }
  function save(s) {
    try {
      window.localStorage.setItem(KEY, JSON.stringify(s));
    } catch (e) {
      /* 記不住就只用這一次 */
    }
  }
  function apply(s) {
    const html = document.documentElement;
    Object.keys(DEFAULT).forEach((k) => (html.dataset[k] = s[k]));
  }

  UI.settings = {
    OPTIONS,
    // 網頁一打開就先套上次的設定（避免先閃一下預設樣式）
    current() {
      return load() || Object.assign({}, DEFAULT);
    },
    // dialog：<dialog>；openBtn：右上角「顯示設定」；onChange(settings)：設定變了要重畫的部分
    create(dialog, openBtn, onChange) {
      let s = UI.settings.current();
      const firstTime = !load();
      apply(s);
      const box = UI.el("div", "login settings");
      let first = false;
      dialog.append(box);
      const set = (k, v) => {
        if (s[k] === v) return;
        s = Object.assign({}, s, { [k]: v });
        save(s);
        apply(s);
        render();
        onChange(s, k);
      };
      function render() {
        box.replaceChildren(UI.el("h2", "login__title", "顯示設定"));
        if (first) box.append(UI.el("p", "settings__first", "第一次來，先選你看得最舒服的樣子。進入平台後，隨時可以按右上角「顯示設定」更改。"));
        Object.entries(OPTIONS).forEach(([k, o]) => {
          const g = UI.el("div", "settings__group");
          g.append(UI.el("h3", "settings__label", o.label));
          const seg = UI.el("div", "seg settings__seg");
          seg.setAttribute("role", "group");
          seg.setAttribute("aria-label", o.label);
          o.items.forEach(([v, text]) => {
            const b = UI.el("button", s[k] === v ? "is-on" : "", text);
            b.type = "button";
            b.setAttribute("aria-pressed", String(s[k] === v));
            b.addEventListener("click", () => set(k, v));
            seg.append(b);
          });
          g.append(seg);
          const hint = o.items.find(([v]) => v === s[k])[2];
          if (hint) g.append(UI.el("p", "settings__hint", hint));
          if (k === "theme") g.append(UI.el("p", "settings__hint", "地圖固定用深色底，事故點才看得清楚。"));
          box.append(g);
        });
        const btns = UI.el("div", "login__btns");
        const done = UI.el("button", "auth__btn auth__btn--main", "完成");
        done.type = "button";
        done.addEventListener("click", () => {
          save(s); // 第一次沒改任何選項直接按完成，也記下來，下次就不會再問
          dialog.close();
        });
        btns.append(done);
        box.append(btns);
      }
      dialog.addEventListener("click", (e) => e.target === dialog && dialog.close()); // 點視窗外面也能關
      openBtn.addEventListener("click", () => {
        render();
        if (!dialog.open) dialog.showModal();
      });
      return {
        get: () => s,
        set,
        // 使用說明最後一頁用：選模式（簡單看看／完整功能），會記住
        chooseMode(mode) {
          if (mode === "simple" && s.font === "normal") set("font", "large");
          if (s.mode === mode) save(s);
          else set("mode", mode);
        },
        // 第一次來：打開顯示設定讓使用者選（看完使用說明之後）
        maybeFirst() {
          if (!firstTime || load()) return false;
          first = true;
          render();
          if (!dialog.open) dialog.showModal();
          dialog.addEventListener("close", () => (first = false), { once: true });
          return true;
        },
      };
    },
  };
})(this);
