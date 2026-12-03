/* 共用閱讀腳本：偏好設定、目錄、上下回、進度。章節文字寫死在各回 HTML，目錄資料來自 toc.js。 */
(function(){
  "use strict";
  var N = window.NOVEL, CH = N.chapters, body = document.body;
  var kind = body.getAttribute("data-page");
  var root = document.documentElement;
  function $(id){ return document.getElementById(id); }

  // ---- 偏好設定（localStorage 可能不可用，一律包 try/catch）
  var store = {
    get:function(k,d){ try{ var v=localStorage.getItem(N.key+":"+k); return v===null?d:JSON.parse(v);}catch(e){return d;} },
    set:function(k,v){ try{ localStorage.setItem(N.key+":"+k,JSON.stringify(v)); }catch(e){} }
  };
  var pref = { fs:store.get("fs",null), lh:store.get("lh","2.0"), font:store.get("font","serif"), theme:store.get("theme","sepia"), vert:store.get("vert","0") };
  var page = $("page");
  function applyPref(){
    var base = window.matchMedia("(max-width:560px)").matches ? 18 : 20;
    var fs = pref.fs || base;
    root.style.setProperty("--fs", fs+"px");
    root.style.setProperty("--lh", pref.lh);
    root.style.setProperty("--font", pref.font==="sans"?"var(--sans)":"var(--serif)");
    if(pref.theme) root.setAttribute("data-skin",pref.theme); else root.removeAttribute("data-skin");
    root.setAttribute("data-vert", kind==="chapter" ? pref.vert : "0");
    $("fsVal").textContent = fs;
    document.querySelectorAll(".seg[data-key]").forEach(function(seg){
      var k=seg.getAttribute("data-key");
      seg.querySelectorAll("button").forEach(function(b){ b.setAttribute("aria-pressed", String(b.getAttribute("data-v")===String(pref[k]))); });
    });
  }
  document.querySelectorAll("[data-fs]").forEach(function(b){
    b.addEventListener("click",function(){
      var d=+b.getAttribute("data-fs"); if(!d) return;
      var cur = pref.fs || parseInt(getComputedStyle(root).getPropertyValue("--fs"))||20;
      pref.fs = Math.min(32,Math.max(14,cur+d*2)); store.set("fs",pref.fs); applyPref(); updateProg();
    });
  });
  document.querySelectorAll(".seg[data-key]").forEach(function(seg){
    var k=seg.getAttribute("data-key");
    seg.addEventListener("click",function(e){
      var b=e.target.closest("button"); if(!b) return;
      pref[k]=b.getAttribute("data-v"); store.set(k,pref[k]); applyPref();
      if(k==="vert" && kind==="chapter"){ window.scrollTo(0,0); if(page) page.scrollLeft=0; }
      updateProg();
    });
  });

  // ---- 目前所在的回（index 頁為 -1）
  var current = -1;
  if(kind==="chapter"){
    var n = +body.getAttribute("data-n");
    for(var i=0;i<CH.length;i++){ if(CH[i].n===n){ current=i; break; } }
  }
  function markToc(){
    var readSet = store.get("read",[]);
    document.querySelectorAll(".toc").forEach(function(el){
      el.querySelectorAll("a").forEach(function(a,i){
        a.classList.toggle("read", readSet.indexOf(i)>=0);
        a.classList.toggle("current", i===current);
      });
    });
  }

  // ---- 章節頁：側欄目錄、上下回、進度記憶
  var drawer=$("drawer"), scrim=$("scrim"), panel=$("panel");
  if(kind==="chapter"){
    var tocSide=$("tocSide");
    CH.forEach(function(c){
      var li=document.createElement("li"), a=document.createElement("a");
      a.href=c.f;
      var s1=document.createElement("span"); s1.className="n"; s1.textContent=c.label;
      var s2=document.createElement("span"); s2.className="t"; s2.textContent=c.t;
      a.appendChild(s1); a.appendChild(s2); li.appendChild(a); tocSide.appendChild(li);
    });
    var nav=$("nav");
    function item(c, small, fallback){
      var el=document.createElement(c?"a":"span"); if(c) el.href=c.f; else el.className="off";
      var sm=document.createElement("small"); sm.textContent=small;
      var sp=document.createElement("span"); sp.className="s"; sp.textContent=c?c.t:fallback;
      el.appendChild(sm); el.appendChild(sp); return el;
    }
    var prev = current>0 ? CH[current-1] : null, next = current>=0 && current<CH.length-1 ? CH[current+1] : null;
    nav.appendChild(item(prev,"上一回","—"));
    var mid=document.createElement("a"); mid.href="index.html"; mid.className="mid";
    mid.innerHTML="<small>　</small><span class=\"s\">回目</span>"; nav.appendChild(mid);
    nav.appendChild(item(next,"下一回","全書完"));
    var rs=store.get("read",[]); if(rs.indexOf(current)<0){ rs.push(current); store.set("read",rs); }
    store.set("last",current);
    $("btnToc").onclick=function(){ panel.classList.remove("on"); drawer.classList.add("on"); scrim.classList.add("on");
      var a=tocSide.querySelectorAll("a")[current]; if(a) a.scrollIntoView({block:"center"}); };
    scrim.onclick=closeAll;
    document.addEventListener("keydown",function(e){
      if(e.key==="Escape") closeAll();
      if(e.altKey||e.ctrlKey||e.metaKey||pref.vert==="1") return;
      if(e.key==="ArrowLeft" && prev) location.href=prev.f;
      if(e.key==="ArrowRight" && next) location.href=next.f;
    });
  }else{
    // 索引頁：舊版網址 #c3 轉到第三回；「接續閱讀」按鈕
    var m=location.hash.match(/^#c(\d+)$/);
    if(m && CH[+m[1]-1]){ location.replace(CH[+m[1]-1].f); }
    var last=store.get("last",null), r=$("btnResume");
    if(r && last!==null && CH[last]){ r.textContent="接續　"+CH[last].label+"　"+CH[last].t; r.href=CH[last].f; r.classList.remove("hidden"); }
  }
  function closeAll(){ if(drawer) drawer.classList.remove("on"); if(scrim) scrim.classList.remove("on"); panel.classList.remove("on"); }
  $("btnSet").onclick=function(e){ e.stopPropagation(); panel.classList.toggle("on"); };
  document.addEventListener("click",function(e){ if(panel.classList.contains("on") && !panel.contains(e.target) && e.target.id!=="btnSet") panel.classList.remove("on"); });

  // ---- 進度條
  var prog=$("prog");
  function updateProg(){
    var r=0;
    if(kind==="chapter"){
      if(pref.vert==="1"){ var max=page.scrollWidth-page.clientWidth; r = max>0 ? Math.abs(page.scrollLeft)/max : 1; }
      else { var h=document.documentElement.scrollHeight-innerHeight; r = h>0 ? scrollY/h : 1; }
    }
    prog.style.width=(Math.min(1,Math.max(0,r))*100)+"%";
  }
  window.addEventListener("scroll",updateProg,{passive:true});
  if(page){
    page.addEventListener("scroll",updateProg,{passive:true});
    // 直排時把滑鼠滾輪轉為水平捲動
    page.addEventListener("wheel",function(e){
      if(pref.vert!=="1" || Math.abs(e.deltaX)>Math.abs(e.deltaY)) return;
      e.preventDefault(); page.scrollLeft -= e.deltaY;
    },{passive:false});
  }
  applyPref(); markToc(); updateProg();
})();
