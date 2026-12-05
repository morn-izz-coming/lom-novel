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
  var KEY = (window.NOVEL && window.NOVEL.key) || "novel";
  var PREF = KEY + ":bgm";
  function getPref(){ try{ return localStorage.getItem(PREF) === "1"; }catch(e){ return false; } }
  function setPref(v){ try{ localStorage.setItem(PREF, v ? "1" : "0"); }catch(e){} }

  // ---- 歌單：值可以是網址字串，或 {"url":…, "volume":0~100, "start":秒, "end":秒}
  // 有 end 就播到 end 秒跳回 start 秒（循環一段）；沒有就播到結尾才跳回 start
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
    var song = null;
    if(id) song = { kind:"yt", id:id, volume:vol,
      start: o.start != null ? +o.start : parseTime(u.searchParams.get("t") || u.searchParams.get("start")) };
    else if(/\.(mp3|m4a|aac|ogg|oga|opus|wav|flac)$/i.test(u.pathname))
      song = { kind:"audio", url:u.href, volume:vol, start: o.start != null ? +o.start : 0 };
    if(!song) return null;
    song.end = o.end != null ? +o.end : 0;
    if(song.end && song.end <= song.start){ console.warn("[bgm] end 必須大於起點，已忽略：" + o.url); song.end = 0; }
    return song;
  }

  // ---- 介面：開關按鈕＋小播放器（YouTube 規定嵌入播放器至少 200×113，所以不隱藏）
  var box = document.createElement("div");
  box.style.cssText = "position:fixed;left:12px;bottom:12px;z-index:15;display:none;width:200px;height:200px;border-radius:8px;overflow:hidden;box-shadow:0 4px 16px rgba(0,0,0,.3);background:#000;opacity:1;transition:opacity .8s";
  var holder = document.createElement("div"); holder.id = "bgmPlayer"; box.appendChild(holder);
  document.body.appendChild(box);
  var ctl = document.createElement("div");
  ctl.style.cssText = "position:fixed;right:12px;bottom:12px;z-index:16;display:flex;gap:8px;max-width:calc(100vw - 24px)";
  var PILL = "overflow:hidden;text-overflow:ellipsis;white-space:nowrap;padding:8px 12px;border-radius:999px;border:1px solid var(--line);background:var(--paper);color:var(--ink-soft);font-size:14px;box-shadow:0 2px 10px rgba(0,0,0,.15)";
  function mkBtn(){ var b = document.createElement("button"); b.type = "button"; b.style.cssText = PILL; ctl.appendChild(b); return b; }
  var btn = mkBtn();        // 關著時：開啟配樂
  var pauseBtn = mkBtn();   // 開著時：暫停／播放
  var offBtn = mkBtn();     // 開著時：關閉配樂
  document.body.appendChild(ctl);

  // ---- 狀態
  var songs = {}, loaded = false, missing = {};
  var enabled = false, armed = false, paused = false, choosing = false;   // paused：讀者按了暫停（影片區保持顯示，不重載）；choosing：暫停後再點一下，正在選「播放／關閉」
  var wantResume = false;      // 上次是開著的：載入後先嘗試「不用點擊」直接接續
  var unverified = false;      // 正在試著不點擊就播；確定真的播出聲音之前都是 true
  var current = null;          // 目前要放（或正在放）的歌名
  var curSong = null;          // 引擎裡實際載入的那首
  var vol = 0, tx = 0, rampTimer = null;
  var player = null, ytReady = false, apiLoading = false, audio = null;

  function updateBtn(){
    // 三段式：關／播放中（顯示曲名）／暫停（顯示「配樂：暫停」）都只有一顆；暫停後再點一下才分成「播放」「關閉」兩顆
    var split = enabled && paused && choosing;
    btn.style.display = split ? "none" : "";
    pauseBtn.style.display = offBtn.style.display = split ? "" : "none";
    btn.textContent = enabled ? (paused ? "🎵 配樂：暫停" : (current ? "🎵 " + current : "🎵 配樂：開")) : (armed ? "🎵 點一下啟動配樂" : "🎵 配樂：關");
    btn.setAttribute("aria-pressed", String(enabled));
    pauseBtn.textContent = "▶ 播放";
    offBtn.textContent = "關閉";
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
  function fade(to, done, ms){
    clearInterval(rampTimer);
    var from = vol, n = Math.max(1, Math.round((ms || FADE) / STEP)), i = 0;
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
            if(e.data === 1) confirmPlaying();   // 1 = PLAYING
            if(e.data === 1 && paused){ paused = false; choosing = false; updateBtn(); if(!pinned) showBox(boxMs()); }   // 讀者直接點影片區（例如跳過廣告後）開始播了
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
      if(st === 1){ confirmPlaying(); return; }
      if(st === 3 && n < 2){ watchYT(song, n + 1); return; }   // 還在緩衝，再等一下
      fallback();
    }, 3500);
  }
  function fallback(){
    unverified = false; enabled = false; armed = true; pinned = false; paused = false; choosing = false;
    tx++; clearInterval(rampTimer); rampTimer = null;
    stopEngine(); current = null; clearTimeout(hideTimer); box.style.display = "none";
    GESTURES.forEach(function(t){ document.addEventListener(t, onGesture, true); });
    updateBtn();
  }
  // 有 end 的歌：定時檢查播放時間，到 end 前 LOOP_FADE_MS 開始淡出，淡出完跳回 start 再淡入，蓋掉硬切的斷點。
  // YouTube 的 endSeconds 在 seekTo 之後不保證還有效，所以兩種引擎都用同一個輪詢，跳回點最多晚 LOOP_POLL_MS。
  var LOOP_POLL_MS = 200, LOOP_FADE_MS = 300, loopTimer = null;
  var looping = false;   // 正在做跳回的淡出淡入；中途被暫停、換歌打斷時要重設，否則之後不會再循環
  function currentTime(){
    if(curSong.kind === "yt") return ytReady && player.getCurrentTime ? player.getCurrentTime() : 0;
    return audio ? audio.currentTime : 0;
  }
  function seekToStart(){
    if(curSong.kind === "yt") player.seekTo(curSong.start || 0, true);
    else audio.currentTime = curSong.start || 0;
  }
  function loopBack(){
    var song = curSong;
    looping = true;
    fade(0, function(){
      looping = false;
      if(curSong !== song) return;
      seekToStart();
      fade(song.volume, null, LOOP_FADE_MS);
    }, LOOP_FADE_MS);
  }
  function watchLoopEnd(){
    clearInterval(loopTimer); loopTimer = null; looping = false;
    if(!curSong || !curSong.end) return;
    loopTimer = setInterval(function(){
      if(!curSong || !curSong.end || looping || paused) return;
      if(rampTimer) return;   // 正在換歌或開頭淡入，不要搶走那次淡入淡出
      if(currentTime() >= curSong.end - LOOP_FADE_MS / 1000) loopBack();
    }, LOOP_POLL_MS);
  }
  function stopEngine(){
    clearInterval(loopTimer); loopTimer = null; looping = false;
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
      if(p && p.then) p.then(confirmPlaying);
      if(p && p.catch) p.catch(function(e){ console.warn("[bgm] 音檔播放被瀏覽器擋下", e); if(unverified) fallback(); });
    }
    watchLoopEnd();
    fade(song.volume);
  }

  // ---- 依捲動位置切歌
  function apply(){
    if(!enabled || !loaded || paused) return;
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
  function onPhoneChange(){ if(enabled && !pinned && !paused && box.style.display === "block") showBox(boxMs()); }
  if(phone.addEventListener) phone.addEventListener("change", onPhoneChange); else if(phone.addListener) phone.addListener(onPhoneChange);
  function turnOn(){
    enabled = true; armed = false; setPref(true); updateBtn();
    if(loaded){ openPlayerUI(); apply(); }
  }
  function turnOff(){
    enabled = false; armed = false; pinned = false; unverified = false; paused = false; choosing = false; setPref(false);
    tx++; clearInterval(rampTimer); rampTimer = null;
    stopEngine(); current = null; clearTimeout(hideTimer); box.style.display = "none"; updateBtn();
  }
  // ---- 暫停／播放：只用 pauseVideo / playVideo，不重載影片（重載會再跳一次廣告）。
  // 暫停時影片區一律顯示出來、不淡出，讀者才點得到它（例如跳過廣告）；按「播放」才依手機版面的規則再淡出。
  function pauseEngine(){
    if(!curSong) return;
    if(curSong.kind === "yt"){ if(ytReady) player.pauseVideo(); }
    else if(audio) audio.pause();
  }
  function playEngine(){
    if(!curSong) return;
    if(curSong.kind === "yt"){ if(ytReady) player.playVideo(); }
    else if(audio){ var p = audio.play(); if(p && p.catch) p.catch(function(){}); }
  }
  function pause(){
    if(!enabled || paused) return;
    paused = true; choosing = false; unverified = false;
    disarm();
    tx++; clearInterval(rampTimer); rampTimer = null; looping = false;   // 取消進行到一半的換歌或循環跳回
    pauseEngine();
    if(needYT()) showBox(Infinity);
    updateBtn();
  }
  function resume(){
    if(!paused) return;
    paused = false; choosing = false;
    var want = desired(), song = want ? songs[want] : null;
    if(curSong && song && curSong === song){ current = want; playEngine(); fade(song.volume); }   // 還是同一首：接著播
    else if(!song){ stopEngine(); current = null; }   // 暫停期間捲到了「停」
    else{ current = null; apply(); }                   // 暫停期間捲到別首：換歌
    if(needYT() && !pinned) showBox(boxMs());
    updateBtn();
  }
  // 操作流程：關 →（點）→ 播放中 →（點）→ 暫停 →（點）→ 分成「播放」「關閉」；播放＝接續，關閉＝關掉（再開會重載）
  btn.addEventListener("click", function(){
    if(!enabled) turnOn();
    else if(!paused) pause();
    else{ choosing = true; updateBtn(); }
  });
  pauseBtn.addEventListener("click", resume);
  offBtn.addEventListener("click", turnOff);

  // 上次是開著的：載入後先試著直接接續（瀏覽器若允許自動播放就不用點）；
  // 被擋下的話退回「點一下啟動配樂」，讀者點任何地方或按任何鍵就接上
  var GESTURES = ["pointerdown", "pointerup", "keydown"];
  function disarm(){
    armed = false;
    GESTURES.forEach(function(t){ document.removeEventListener(t, onGesture, true); });
  }
  // 不點擊接續確定播出聲音了：不能再等讀者的第一次觸碰，否則那一下會把正在播的歌重新載入、從頭播
  function confirmPlaying(){
    if(!unverified) return;
    unverified = false; disarm();
  }
  function onGesture(e){
    if(!armed || ctl.contains(e.target)) return;
    disarm();
    if(enabled){   // 正在不點擊接續、還沒確定有聲音：這次互動讓瀏覽器放行，重新載入目前這首
      unverified = false;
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

  // ---- 配樂說明（只在封面頁）：沒看過就自動跳出一次；用任何方式關掉都算看過，之後可從「字」面板再打開。
  // 放在最後，萬一這段出錯也不影響上面的配樂。
  // 封面頁沒有配樂標記（build 沒給 --index-bgm）時不會載入 bgm.js，也就不會出現說明。
  if(document.body.getAttribute("data-page") === "index") setupGuide();
  function setupGuide(){
    var SEEN = KEY + ":bgm-guide";
    var dlg = document.createElement("dialog");
    dlg.className = "guide";
    dlg.setAttribute("aria-labelledby", "guideTitle");
    document.body.appendChild(dlg);

    function boxRule(){   // 依打開當下的版面寬度，只講讀者這台裝置適用的規則
      if(phone.matches) return "開始播放時，左下角會出現 YouTube 小視窗，約 " + PLAYER_SHOW_MS / 1000 + " 秒後淡出，音樂照常播放。";
      return "開始播放時，左下角會出現 YouTube 小視窗，播放期間一直顯示。";
    }
    function open(){
      dlg.innerHTML =
        '<div class="in">' +
        '<h3 id="guideTitle">配樂說明</h3>' +
        '<p>本站各回配有配樂，捲到特定段落會自動換曲。右下角的按鈕控制配樂：</p>' +
        '<ul>' +
          '<li>「🎵 配樂：關」：點一下開始播放，按鈕改顯示曲名。</li>' +
          '<li>播放中再點一下：暫停。</li>' +
          '<li>暫停中再點一下：分成「▶ 播放」「關閉」兩顆。「播放」從暫停處接著播；「關閉」把配樂關掉，之後再開會從頭播，可能再跳一次廣告。</li>' +
        '</ul>' +
        '<h4>YouTube 小視窗</h4>' +
        '<p>' + boxRule() + '</p>' +
        '<p>暫停時小視窗會保持顯示，需要時可以直接點它，例如跳過廣告。播放出錯時小視窗也會留著，方便看錯誤原因。</p>' +
        '<h4>記住開關</h4>' +
        '<p>開過配樂的話，下次進來配樂會維持開啟（從該曲起點播放，不會接續上次的進度）；若瀏覽器不允許自動播放，按鈕會顯示「點一下啟動配樂」，點頁面任何地方即可。</p>' +
        '<p class="foot">之後可在右上角「字」→「配樂說明」再看一次。</p>' +
        '<div class="ok"><button type="button" class="btn primary">知道了</button></div>' +
        '</div>';
      dlg.querySelector(".ok button").addEventListener("click", function(){ dlg.close(); });
      dlg.showModal();
    }
    // 按 Esc 也會觸發 close，所以「看過」只需要在這裡記一次
    dlg.addEventListener("close", function(){ try{ localStorage.setItem(SEEN, "1"); }catch(e){} });
    // dialog 本身沒有 padding，target 是它就代表點在內容外的暗色區域。
    // 按下時也要在暗色區域才算，否則在內文選字、拖到外面才放開，也會被當成點外面而關掉
    var downOnBackdrop = false;
    dlg.addEventListener("pointerdown", function(e){ downOnBackdrop = e.target === dlg; });
    dlg.addEventListener("click", function(e){ if(downOnBackdrop && e.target === dlg) dlg.close(); });

    var panel = document.getElementById("panel");
    var row = document.createElement("div"); row.className = "row";
    row.innerHTML = '<label>配樂</label><button type="button" class="guide-open">配樂說明</button>';
    row.querySelector("button").addEventListener("click", function(){ panel.classList.remove("on"); open(); });
    panel.appendChild(row);

    var seen;
    try{ seen = localStorage.getItem(SEEN) === "1"; }catch(e){ seen = true; }   // 存不了記錄的瀏覽器就不自動跳，免得每次都跳
    if(!seen) open();
  }
})();
