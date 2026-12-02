// 行車警示的克隆聲音零件：把 R.dangerAlertText() 吐出來的句子拆回固定片語＋路段名＋數字，
// 依序播放對應的音檔（voice_clips/ 底下），拼出跟你本人聲音一致的完整警示句。
// 零件還沒備齊、句子裡有沒錄過的詞（例如期間不是「近五年」、數字超過範圍）就回 false，
// 呼叫端（drive-alert.js）看到 false 會自動退回瀏覽器內建語音，不會整句啞掉。
(function (root) {
  const BASE = "voice_clips/";
  // 這幾個數字這份參考音檔不管重試幾次都念不穩（CosyVoice 對極短字詞的已知限制），
  // 即使 manifest.json 裡有檔案也不能用，用了會念錯
  const BAD_NUMBERS = new Set([2, 8, 9, 19]);
  const MAX_NUMBER = 20;

  let manifestPromise = null;
  function loadManifest() {
    if (!manifestPromise) {
      manifestPromise = fetch(BASE + "manifest.json")
        .then((r) => (r.ok ? r.json() : {}))
        .catch(() => ({}));
    }
    return manifestPromise;
  }

  // dangerAlertText() 的句型只有兩種（死亡 / 純受傷），期間文字目前只錄了預設的「近五年」，
  // 別的期間（例如使用者篩選成「最近 1 年」）就直接整句退回瀏覽器語音，不嘗試拼湊
  const PATTERN = /^前方(.+?)，近五年發生過(\d+)起交通事故，造成(\d+)人(死亡，請提高警覺、務必小心慢行。|受傷，請小心慢行。)$/;

  // 把句子拆成零件的 key 陣列；拆不出來（期間不同、數字超出範圍）回 null
  function toKeys(text) {
    const m = PATTERN.exec(text);
    if (!m) return null;
    const [, road, countStr, nStr, tail] = m;
    const count = Number(countStr), n = Number(nStr);
    if (!Number.isInteger(count) || count < 0 || count > MAX_NUMBER || BAD_NUMBERS.has(count)) return null;
    if (!Number.isInteger(n) || n < 0 || n > MAX_NUMBER || BAD_NUMBERS.has(n)) return null;
    const tailKey = tail.startsWith("死亡") ? "人死亡，請提高警覺、務必小心慢行。" : "人受傷，請小心慢行。";
    return ["前方", road, "，近五年發生過", String(count), "起交通事故，造成", String(n), tailKey];
  }

  // 依序播放一串音檔；播放中若使用者按停止（呼叫 stop()）就中斷，不要繼續播下一段
  function playFiles(files) {
    let stopped = false;
    let i = 0;
    const audio = new Audio();
    function next() {
      if (stopped || i >= files.length) return;
      audio.src = BASE + files[i];
      i += 1;
      audio.play().catch(() => {
        /* 使用者還沒跟頁面互動過，瀏覽器可能擋自動播放；drive-alert.js 本來就有瀏覽器語音當備案 */
      });
    }
    audio.addEventListener("ended", next);
    next();
    return { stop: () => { stopped = true; audio.pause(); } };
  }

  root.HotVoiceClips = {
    // 回傳 Promise<boolean>：true 代表已經在播克隆聲音了；false 代表零件不齊全，呼叫端要自己退回瀏覽器語音
    play(text) {
      return loadManifest().then((manifest) => {
        if (!manifest || !Object.keys(manifest).length) return false;
        const keys = toKeys(text);
        if (!keys) return false;
        const files = keys.map((k) => manifest[k]);
        if (files.some((f) => !f)) return false;
        playFiles(files);
        return true;
      });
    },
  };
})(this);
