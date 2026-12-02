/* 配樂：原稿裡獨佔一行的 bgm[名稱] 會變成隱藏標記（.bgm-cue），捲到標記所在位置就換成歌單裡對應的歌。
   封面頁（index.html）也用同一支：build 加 --index-bgm 歌名，就會在頁首放一個標記。
   歌單是網站根目錄的 bgm.json（名稱 → 網址），全站共用；網址可以是 YouTube 連結或 .mp3 等音檔；bgm[停] 代表音樂淡出停止。
   所有歌都是單曲循環。瀏覽器規定有聲音的媒體要先有使用者互動，所以讀者要自己按一下右下角的配樂開關。 */
(function(){
  "use strict";
  var root = document.documentElement;
  var cues = [].slice.call(document.querySelectorAll(".bgm-cue"));   // 章節頁與封面頁都一樣
  if(!cues.length) return;

  // YouTube 小播放器只在「手機版面」（視窗寬度 ≤ PHONE_MAX_W，與 style.css 的手機斷點相同）才會淡出，
  // 因為手機上它會蓋住「上一回」按鈕；其他裝置一律保持顯示，不隱藏。
  // 手機版面：每次按「開」顯示 PLAYER_SHOW_MS 毫秒再淡出；0 = 完全不顯示。
  // 注意：YouTube 規定嵌入播放器至少 200×200 且須看得見，把它藏起來是灰色地帶；播放錯誤時也看不到原因，所以出錯時一律常駐。
  var PLAYER_SHOW_MS = 4000, PHONE_MAX_W = 560;
  var phone = window.matchMedia("(max-width:" + PHONE_MAX_W + "px)");
  var STOP = "停", FADE = 1000, STEP = 50;
  var PREF = ((window.NOVEL && window.NOVEL.key) || "novel") + ":bgm";
  function getPref(){ try{ return localStorage.getItem(PREF) === "1"; }catch(e){ return false; } }
  function setPref(v){ try{ localStorage.setItem(PREF, v ? "1" : "0"); }catch(e){} }

  // ---- 歌單：值可以是網址字串，或 {"url":…, "volume":0~100, "start":秒}
  function parseTime(s){
    if(!s) return 0;
    if(/^\d+$/.test(s)) return +s;
    var m = /^(?:(\d+)h)?(?:(\d+)m)?(?:(\d+)s)?$/.exec(s);
    return m ? (+m[1]||0)*3600 + (+m[2]||0)*60 + (+m[3]||0) : 0;
  }
  function parseSong(v){
    var o = typeof v === "string" ? { url:v } : v;
    if(!o || !o.url) return null;
    var vol = o.volume == null ? 100 : Math.max(0, Math.min(100, +o.volume));
    var u; try{ u = new URL(o.url, location.href); }catch(e){ return null; }
    var host = u.hostname.replace(/^(www|m)\./, ""), id = null, m;
    if(host === "youtu.be") id = u.pathname.slice(1).split("/")[0];
    else if(host === "youtube.com" || host === "music.youtube.com"){
      if(u.pathname === "/watch") id = u.searchParams.get("v");
      else if((m = /^\/(?:embed|shorts|live)\/([^\/?]+)/.exec(u.pathname))) id = m[1];
    }
    if(id) return { kind:"yt", id:id, volume:vol,
      start: o.start != null ? +o.start : parseTime(u.searchParams.get("t") || u.searchParams.get("start")) };
    if(/\.(mp3|m4a|aac|ogg|oga|opus|wav|flac)$/i.test(u.pathname))
      return { kind:"audio", url:u.href, volume:vol, start: o.start != null ? +o.start : 0 };
    return null;
  }

  // ---- 介面：開關按鈕＋小播放器（YouTube 規定嵌入播放器至少 200×113，所以不隱藏）
  var box = document.createElement("div");
  box.style.cssText = "position:fixed;left:12px;bottom:12px;z-index:15;display:none;width:200px;height:200px;border-radius:8px;overflow:hidden;box-shadow:0 4px 16px rgba(0,0,0,.3);background:#000;opacity:1;transition:opacity .8s";
  var holder = document.createElement("div"); holder.id = "bgmPlayer"; box.appendChild(holder);
  document.body.appendChild(box);
  var btn = document.createElement("button");
  btn.type = "button";
  btn.style.cssText = "position:fixed;right:12px;bottom:12px;z-index:16;max-width:60vw;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;padding:8px 14px;border-radius:999px;border:1px solid var(--line);background:var(--paper);color:var(--ink-soft);font-size:14px;box-shadow:0 2px 10px rgba(0,0,0,.15)";
  document.body.appendChild(btn);

  // ---- 狀態
  var songs = {}, loaded = false, missing = {};
  var enabled = false, armed = false;
  var wantResume = false;      // 上次是開著的：載入後先嘗試「不用點擊」直接接續
  var unverified = false;      // 正在試著不點擊就播；確定真的播出聲音之前都是 true
  var current = null;          // 目前要放（或正在放）的歌名
  var curSong = null;          // 引擎裡實際載入的那首
  var vol = 0, tx = 0, rampTimer = null;
  var player = null, ytReady = false, apiLoading = false, audio = null;

  function updateBtn(){
    btn.textContent = enabled ? (current ? "🎵 " + current : "🎵 配樂：開") : (armed ? "🎵 點一下啟動配樂" : "🎵 配樂：關");
    btn.setAttribute("aria-pressed", String(enabled));
  }

  // ---- 目前該放哪首：依文件順序，取「最後一個已經捲到的標記」
  function reached(el){
    var r = el.getBoundingClientRect();
    if(root.getAttribute("data-vert") === "1") return r.right >= innerWidth * 0.5;    // 直排：標記越過畫面一半（往左捲動、越過橫向中線）
    return r.top <= innerHeight * 0.5;                                                // 橫排：標記捲過畫面一半（越過垂直中線）
  }
  function desired(){
    var d = null;
    for(var i = 0; i < cues.length; i++){
      if(!reached(cues[i])) break;
      var nm = cues[i].getAttribute("data-bgm");
      if(nm === STOP) d = null;
      else if(songs[nm]) d = nm;
      else if(loaded && !missing[nm]){ missing[nm] = 1; console.warn("[bgm] 歌單裡找不到：" + nm); }
    }
    return d;
  }

  // ---- 音量與淡入淡出
  function setVol(v){
    vol = v;
    if(!curSong) return;
    if(curSong.kind === "yt"){ if(ytReady) player.setVolume(v); }
    else if(audio) audio.volume = v / 100;
  }
  function fade(to, done){
    clearInterval(rampTimer);
    var from = vol, n = Math.max(1, Math.round(FADE / STEP)), i = 0;
    rampTimer = setInterval(function(){
      i++; setVol(from + (to - from) * i / n);
      if(i >= n){ clearInterval(rampTimer); rampTimer = null; if(done) done(); }
    }, STEP);
  }

  // ---- 小播放器的顯示：顯示 ms 毫秒後淡出（淡出後仍保留尺寸，播放不受影響）；ms<=0 直接隱形；Infinity 不淡出
  var hideTimer = null;
  function showBox(ms){
    clearTimeout(hideTimer);
    box.style.display = "block";
    box.style.opacity = ms > 0 ? "1" : "0";
    box.style.pointerEvents = ms > 0 ? "auto" : "none";
    if(ms > 0 && isFinite(ms)) hideTimer = setTimeout(function(){ box.style.opacity = "0"; box.style.pointerEvents = "none"; }, ms);
  }

  // ---- 引擎：YouTube 與音檔，兩種都單曲循環（播完跳回起點）
  function ensurePlayer(){
    if(player || apiLoading) return;
    apiLoading = true;
    function make(){
      player = new YT.Player("bgmPlayer", {
        width:200, height:200, playerVars:{ playsinline:1, rel:0 },
        events:{
          onReady:function(){ ytReady = true; apply(); },
          onStateChange:function(e){
            if(e.data === 1) unverified = false;   // 1 = PLAYING：確定瀏覽器放行了
            if(e.data === YT.PlayerState.ENDED && curSong && curSong.kind === "yt"){ player.seekTo(curSong.start || 0, true); player.playVideo(); }
          },
          onAutoplayBlocked:function(){ console.warn("[bgm] 瀏覽器擋下自動播放"); if(unverified) fallback(); else pinBox(); },
          onError:function(e){
            console.warn("[bgm] YouTube 播放器錯誤代碼", e.data, "（101/150＝禁止嵌入，153＝缺少來源網址，請用 http(s) 開啟）");
            pinBox();   // 出錯就讓播放器一直留著，讀者與你才看得到錯誤原因
          }
        }
      });
    }
    if(window.YT && window.YT.Player){ make(); return; }
    var prev = window.onYouTubeIframeAPIReady;
    window.onYouTubeIframeAPIReady = function(){ if(prev) prev(); make(); };
    var s = document.createElement("script"); s.src = "https://www.youtube.com/iframe_api"; document.head.appendChild(s);
  }
  // 不點擊就接續時，過幾秒檢查有沒有真的在播；沒有（被瀏覽器擋下）就退回「點一下啟動配樂」
  function watchYT(song, n){
    setTimeout(function(){
      if(!unverified || curSong !== song) return;
      var st = player && player.getPlayerState ? player.getPlayerState() : -1;
      if(st === 1){ unverified = false; return; }
      if(st === 3 && n < 2){ watchYT(song, n + 1); return; }   // 還在緩衝，再等一下
      fallback();
    }, 3500);
  }
  function fallback(){
    unverified = false; enabled = false; armed = true; pinned = false;
    tx++; clearInterval(rampTimer); rampTimer = null;
    stopEngine(); current = null; clearTimeout(hideTimer); box.style.display = "none";
    GESTURES.forEach(function(t){ document.addEventListener(t, onGesture, true); });
    updateBtn();
  }
  function stopEngine(){
    if(!curSong) return;
    if(curSong.kind === "yt"){ if(ytReady) player.pauseVideo(); }
    else if(audio) audio.pause();
    curSong = null;
  }
  function startEngine(song){
    curSong = song; setVol(0);
    if(song.kind === "yt"){
      player.loadVideoById({ videoId:song.id, startSeconds:song.start || 0 });
      if(unverified) watchYT(song, 0);
    }else{
      if(!audio){
        audio = new Audio(); audio.preload = "auto";
        audio.onloadedmetadata = function(){ if(curSong && curSong.start) audio.currentTime = curSong.start; };
        audio.onended = function(){ if(curSong && curSong.kind === "audio"){ audio.currentTime = curSong.start || 0; audio.play(); } };
      }
      audio.src = song.url; audio.volume = 0;
      var p = audio.play();
      if(p && p.then) p.then(function(){ unverified = false; });
      if(p && p.catch) p.catch(function(e){ console.warn("[bgm] 音檔播放被瀏覽器擋下", e); if(unverified) fallback(); });
    }
    fade(song.volume);
  }

  // ---- 依捲動位置切歌
  function apply(){
    if(!enabled || !loaded) return;
    var want = desired();
    if(want === current) return;
    var song = want ? songs[want] : null;
    if(song && song.kind === "yt" && !ytReady){ ensurePlayer(); return; }   // 播放器好了會再呼叫 apply
    var my = ++tx;
    current = want; updateBtn();
    function begin(){ if(my === tx && song) startEngine(song); }
    if(curSong) fade(0, function(){ if(my !== tx) return; stopEngine(); begin(); });
    else begin();
  }
  function needYT(){
    return cues.some(function(c){ var s = songs[c.getAttribute("data-bgm")]; return s && s.kind === "yt"; });
  }
  var pinned = false;   // 出錯或自動播放被擋：播放器常駐，不淡出
  function pinBox(){ pinned = true; showBox(Infinity); }
  function boxMs(){ return phone.matches ? PLAYER_SHOW_MS : Infinity; }   // 只有手機版面才淡出
  function openPlayerUI(){ if(needYT()){ showBox(boxMs()); ensurePlayer(); } }   // 每次開啟都顯示一下
  function onPhoneChange(){ if(enabled && !pinned && box.style.display === "block") showBox(boxMs()); }
  if(phone.addEventListener) phone.addEventListener("change", onPhoneChange); else if(phone.addListener) phone.addListener(onPhoneChange);
  function turnOn(){
    enabled = true; armed = false; setPref(true); updateBtn();
    if(loaded){ openPlayerUI(); apply(); }
  }
  function turnOff(){
    enabled = false; armed = false; pinned = false; unverified = false; setPref(false);
    tx++; clearInterval(rampTimer); rampTimer = null;
    stopEngine(); current = null; clearTimeout(hideTimer); box.style.display = "none"; updateBtn();
  }
  btn.addEventListener("click", function(){ if(enabled) turnOff(); else turnOn(); });

  // 上次是開著的：載入後先試著直接接續（瀏覽器若允許自動播放就不用點）；
  // 被擋下的話退回「點一下啟動配樂」，讀者點任何地方或按任何鍵就接上
  var GESTURES = ["pointerdown", "pointerup", "keydown"];
  function onGesture(e){
    if(!armed || btn.contains(e.target)) return;
    GESTURES.forEach(function(t){ document.removeEventListener(t, onGesture, true); });
    if(enabled){   // 正在不點擊接續、還沒確定有聲音：這次互動讓瀏覽器放行，重新載入目前這首
      unverified = false; armed = false;
      tx++; clearInterval(rampTimer); rampTimer = null; stopEngine(); current = null; updateBtn(); apply();
    }else turnOn();
  }
  if(getPref()){
    armed = true; wantResume = true;
    GESTURES.forEach(function(t){ document.addEventListener(t, onGesture, true); });
  }
  updateBtn();

  var tick = false;
  function onScroll(){ if(tick) return; tick = true; requestAnimationFrame(function(){ tick = false; apply(); }); }
  window.addEventListener("scroll", onScroll, { passive:true });
  var pg = document.getElementById("page");
  if(pg) pg.addEventListener("scroll", onScroll, { passive:true });   // 直排時捲動的是 #page
  window.addEventListener("resize", onScroll);

  // ---- 讀歌單
  fetch("bgm.json", { cache:"no-cache" })
    .then(function(r){ if(!r.ok) throw new Error("HTTP " + r.status); return r.json(); })
    .then(function(j){
      Object.keys(j).forEach(function(k){
        if(k.charAt(0) === "_") return;   // _ 開頭是說明欄位，不是曲目
        var s = parseSong(j[k]);
        if(s) songs[k] = s; else console.warn("[bgm] 歌單裡「" + k + "」的網址無法辨識");
      });
    })
    .catch(function(e){ console.warn("[bgm] 讀不到 bgm.json（直接雙擊開檔會這樣，請用 http(s) 網址開啟）", e); })
    .then(function(){
      loaded = true;
      cues.forEach(function(c){
        var nm = c.getAttribute("data-bgm");
        if(nm !== STOP && !songs[nm] && !missing[nm]){ missing[nm] = 1; console.warn("[bgm] 歌單裡找不到：" + nm); }
      });
      if(enabled){ openPlayerUI(); apply(); }
      else if(wantResume){ wantResume = false; unverified = true; enabled = true; updateBtn(); openPlayerUI(); apply(); }
    });
})();
