(function(){
  var CATS={loan:0,pay:["카드","현금","계좌이체","현금(당근)","현금(Npay)"],out:["식비","교통","주거·통신","문화·여가","행사","유지보수","기타"],in:["저작권","사역","행사","기타"],card:["현대카드","현대하이패스","농협기후동행","롯데카드","신한카드","카카오체크"]};
  var items=[], tombs={}, type="out", cur=new Date();
  cur.setDate(1);

  /* ---------- 저장 (이 기기 안: IndexedDB) ----------
     화면 코드는 saveItems / deleteItem / saveCats 세 함수로만 저장한다.
     나중에 클라우드 동기화를 붙여도 이 함수들은 그대로다 (sync.js 참고). */
  var Store=null, ready=false, lastTs=0, settingsAt=0, lastBackupAt=0;
  function clone(o){ return JSON.parse(JSON.stringify(o)); }
  function stamp(){ var t=Date.now(); if(t<=lastTs) t=lastTs+1; lastTs=t; return t; }
  function newId(){ return Date.now().toString(36)+Math.random().toString(36).slice(2,7); }
  function setSync(t){var e=document.getElementById("sync");if(e)e.textContent=t}
  var writeQ=Promise.resolve();
  function enqueue(fn){
    var p=writeQ.then(fn).then(function(){return true},function(){ setSync("저장하지 못했어요. 기기 저장 공간을 확인하세요."); return false; });
    writeQ=p; return p;
  }
  function notify(){ try{ GagyebuSync.changed(); }catch(e){} }
  function saveItems(list){
    var recs=list.map(function(it){ it.updatedAt=stamp(); delete tombs[it.id]; return clone(it); });
    return enqueue(function(){ return Store.putItems(recs,{dirty:true}).then(notify); });
  }
  function deleteItem(id){
    var t={id:id,deleted:true,updatedAt:stamp()};
    tombs[id]=t; items=items.filter(function(i){return i.id!==id});
    enqueue(function(){ return Store.putItems([t],{dirty:true}).then(notify); });
    render();
  }
  function valid(x){ return GagyebuBackup.cleanItem(x,0)!==null; }

  var $=function(id){return document.getElementById(id)};
  var won=function(n){return n.toLocaleString("ko-KR")+"원"};
  var pad=function(n){return n<10?"0"+n:""+n};
  var ymd=function(d){return d.getFullYear()+"-"+pad(d.getMonth()+1)+"-"+pad(d.getDate())};
  var ym=function(d){return d.getFullYear()+"-"+pad(d.getMonth()+1)};

  var PAYLEG={"카드":"card","현금":"cash","계좌이체":"bank","현금(당근)":"cashdg","현금(Npay)":"cashnp"}, PAYREV={};
  Object.keys(PAYLEG).forEach(function(k){ PAYREV[PAYLEG[k]]=k; });
  function payVal(l){ return PAYLEG[l]||l; }
  function payName(v){ return PAYREV[v]||v; }
  function validPay(a){
    return Array.isArray(a)&&a.length>0&&a.indexOf("카드")>=0&&a.every(function(s){return typeof s==="string"&&s.length>0&&s.length<=20});
  }
  function fillPaySel(){
    var s=$("pay"), v=s.value;
    s.innerHTML=CATS.pay.map(function(l){return '<option value="'+esc(payVal(l))+'">'+esc(l)+'</option>'}).join("");
    if(CATS.pay.map(payVal).indexOf(v)>=0) s.value=v;
  }

  function ensureLoanCat(){
    if(CATS.out.indexOf("대출상환")>=0) return;
    var gi=CATS.out.indexOf("기타");
    if(gi>=0&&gi===CATS.out.length-1) CATS.out.splice(gi,0,"대출상환"); else CATS.out.push("대출상환");
    try{ refreshSel(); }catch(x){}
  }
  function renderLoan(){
    var t=CATS.loan||0, paid=0, td=ymd(new Date());
    items.forEach(function(i){
      if(i.type==="out"&&i.cat==="대출상환"&&!((i.grp||i.rg||typeof i.rec==="number")&&i.date>td)) paid+=i.amt;
    });
    $("loanTxt").innerHTML=t?('대출 남은 총액 <b>'+won(Math.max(0,t-paid))+'</b>'):'대출 남은 총액: 총액을 설정하세요';
    $("loanSet").textContent=t?"설정":"설정하기";
  }
  $("loanSet").onclick=function(){
    var h=$("loanEdit").hidden; $("loanEdit").hidden=!h;
    if(h){ $("loanIn").value=CATS.loan||""; $("loanIn").focus(); }
  };
  $("loanSave").onclick=function(){
    var v=parseInt($("loanIn").value,10);
    CATS.loan=(isNaN(v)||v<0)?0:v;
    if(CATS.loan>0) ensureLoanCat();
    $("loanEdit").hidden=true; saveCats(); render();
  };

  function fillCats(){
    $("cat").innerHTML=CATS[type].map(function(c){return "<option>"+c+"</option>"}).join("");
    $("tOut").setAttribute("aria-pressed",type==="out");
    $("tIn").setAttribute("aria-pressed",type==="in");
    $("payRow").hidden=(type!=="out");
    fillPaySel();
    fillCardSel();
    syncInst();
    syncRec();
  }
  $("tOut").onclick=function(){type="out";fillCats()};
  $("tIn").onclick=function(){type="in";fillCats()};
  $("prev").onclick=function(){cur.setMonth(cur.getMonth()-1);render()};
  $("next").onclick=function(){cur.setMonth(cur.getMonth()+1);render()};

  var toastT=null;
  function toast(t){
    var e=$("toast"); if(!e){ e=document.createElement("div"); e.id="toast"; e.className="toast"; e.setAttribute("role","status"); document.body.appendChild(e); }
    var a=$("save").getBoundingClientRect();
    e.style.top=(a.bottom+10)+"px"; e.style.left=(a.left+a.width/2)+"px";
    e.textContent=t; void e.offsetWidth; e.classList.add("on");
    clearTimeout(toastT); toastT=setTimeout(function(){ e.classList.remove("on"); },1600);
  }
  $("save").onclick=function(){
    var amt=parseInt($("amt").value,10), date=$("date").value;
    if(!date){$("err").textContent="날짜를 선택하세요.";return}
    if(!amt||amt<1){$("err").textContent="금액을 1원 이상 입력하세요.";return}
    $("err").textContent="";
    if(!ready){ $("err").textContent="저장소를 불러오는 중이에요. 잠시 뒤 다시 눌러 주세요."; return; }
    var it={id:newId(),type:type,date:date,cat:$("cat").value,memo:$("memo").value.trim(),amt:amt};
    if(type==="out"){ it.pay=$("pay").value; it.card=(it.pay==="card")?$("payCard").value.trim().slice(0,20):""; }
    var instOn=(type==="out"&&it.pay==="card"&&$("instBtn").getAttribute("aria-pressed")==="true");
    var recNow=(type==="out"&&recOn());
    if(recNow){
      var rg=it.id;
      it.id=rg+"-0"; it.rg=rg; it.rk=0; it.recT=$("recT").value; it.recStart=date;
      items.push(it); saveItems([it]);
    } else if(instOn){
      var n=parseInt($("instN").value,10);
      if(!n||n<2||n>60){ $("err").textContent="할부 개월 수를 2~60 사이로 입력하세요."; return; }
      var parts=splitAmt(amt,n), base=new Date(date+"T00:00:00"), gid=Date.now()+"g", made=[];
      for(var k=0;k<n;k++){
        var c=JSON.parse(JSON.stringify(it));
        c.id=it.id+"-"+(k+1);
        c.amt=parts[k];
        c.date=ymd(addMonths(base,k));
        c.inst=k+1; c.instN=n; c.grp=gid;
        items.push(c); made.push(c);
      }
      saveItems(made);
    } else {
      items.push(it);
      saveItems([it]);
    }
    $("amt").value="";$("memo").value="";$("instN").value="";setInst(false);setRec(false);toast("저장되었습니다");
    var d=new Date(date+"T00:00:00"); cur=new Date(d.getFullYear(),d.getMonth(),1);
    render();
  };

  function esc(s){return String(s).replace(/[&<>"']/g,function(c){return {"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]})}

  function render(){
    extendSeries();
    $("mt").textContent=cur.getFullYear()+"년 "+(cur.getMonth()+1)+"월";
    var m=ym(cur);
    var list=items.filter(function(i){return i.date.slice(0,7)===m}).sort(function(a,b){return a.date<b.date?1:a.date>b.date?-1:0});
    var inc=0,exp=0,byCat={},fut=0,todayT=ymd(new Date());
    list.forEach(function(i){
      if(i.type==="in"){ inc+=i.amt; return; }
      byCat[i.cat]=(byCat[i.cat]||0)+i.amt;
      if((i.grp||i.rg||typeof i.rec==="number")&&i.date>todayT) fut+=i.amt; else exp+=i.amt;
    });
    var bal=inc-exp;
    $("bal").textContent=(bal<0?"−":"")+won(Math.abs(bal));
    $("bal").className=bal>0?"in":(bal<0?"out":"");
    $("inc").textContent=won(inc);
    $("exp").textContent=won(exp);
    $("allExp").textContent=won(exp+fut);
    $("futExp").textContent=won(fut);
    renderLoan();

    var tot={};
    items.forEach(function(i){var k=i.date.slice(0,7);var t=tot[k]||(tot[k]={in:0,out:0});t[i.type]+=i.amt;});
    var nowYm=ym(new Date()), mk=Object.keys(tot).filter(function(k){return k<=nowYm}).sort(), ta=0, tb=0, f=function(n){return n.toLocaleString("ko-KR")};
    var sg=function(n){return (n<0?"−":"")+f(Math.abs(n))};
    var mh="";
    if(mk.length){
      mh='<div class="mrow head"><span>월</span><span class="in">수입</span><span class="out">지출</span><span>잔액</span></div>';
      mk.forEach(function(k){
        var t=tot[k], bl=t.in-t.out; ta+=t.in; tb+=t.out;
        mh+='<button class="mrow'+(k===m?' cur':'')+'" data-m="'+k+'"><span>'+k.replace("-",".")+'</span><span class="in">'+f(t.in)+'</span><span class="out">'+f(t.out)+'</span><span class="'+(bl<0?'bad':'')+'">'+sg(bl)+'</span></button>';
      });
      if(mk.length>1) mh+='<div class="mrow tot"><span>전체</span><span class="in">'+f(ta)+'</span><span class="out">'+f(tb)+'</span><span class="'+(ta-tb<0?'bad':'')+'">'+sg(ta-tb)+'</span></div>';
    } else mh='<div class="empty">아직 기록이 없습니다.</div>';
    $("months").innerHTML=mh;
    refreshCards();

    var keys=Object.keys(byCat).sort(function(a,b){return byCat[b]-byCat[a]});
    $("cats").innerHTML=keys.length?keys.map(function(k){
      var p=Math.round(byCat[k]/exp*100);
      return '<div class="cat"><span>'+esc(k)+'</span><div class="bar"><i style="width:'+p+'%"></i></div><span>'+won(byCat[k])+'</span></div>';
    }).join(""):'<div class="empty">이번 달 지출이 없습니다.</div>';

    if(!list.length){ $("list").innerHTML='<div class="empty">내역이 없습니다. 위에서 첫 내역을 추가하세요.</div>'; return; }
    var html="",last="";
    var wd=["일","월","화","수","목","금","토"];
    var todayS=ymd(new Date());
    list.forEach(function(i){
      if(i.date!==last){ var d=new Date(i.date+"T00:00:00"); html+='<div class="day">'+(d.getMonth()+1)+"월 "+d.getDate()+"일 ("+wd[d.getDay()]+")</div>"; last=i.date; }
      html+='<div class="item'+((i.grp||i.rg||typeof i.rec==="number")&&i.date>todayS?' fut':'')+'" tabindex="0" role="button" data-open="'+i.id+'"><div class="t '+(i.type==="in"?"in":"out")+'">'+esc(i.cat)+sublineHtml(i)+'</div>'+
        '<b class="'+(i.type==="in"?"in":"out")+'">'+(i.type==="in"?"+":"−")+won(i.amt)+'</b>'+
        '<button class="del" data-id="'+i.id+'" aria-label="삭제">×</button></div>';
    });
    $("list").innerHTML=html;
  }

  $("list").onclick=function(e){
    var id=e.target.getAttribute&&e.target.getAttribute("data-id");
    if(!id){
      var row=e.target.closest&&e.target.closest("[data-open]");
      if(row) openDlg(row.getAttribute("data-open"));
      return;
    }
    var it0=items.filter(function(x){return x.id===id})[0];
    if(it0&&(it0.rg||it0.grp)&&armedDel!==id){
      armedDel=id; e.target.textContent="이후 모두 삭제"; e.target.style.cssText="font-size:12px;color:var(--bad)";
      clearTimeout(armT); armT=setTimeout(function(){ armedDel=null; render(); },4000);
      return;
    }
    armedDel=null;
    removeItem(id);
  };

  var CAT_NOTE="이름을 바꾸면 기존 내역의 분류도 함께 바뀌어요. 삭제해도 기존 내역은 그대로 남아요.";
  function validCats(c){
    return !!c&&Array.isArray(c.in)&&Array.isArray(c.out)&&c.in.length>0&&c.out.length>0&&
      c.in.concat(c.out).every(function(s){return typeof s==="string"&&s.length>0&&s.length<=20});
  }
  function applySettings(s){
    if(!validCats(s)) return;
    CATS.in=s.in.slice(); CATS.out=s.out.slice();
    if(validPay(s.pay)) CATS.pay=s.pay.slice();
    if(typeof s.loan==="number"&&s.loan>=0) CATS.loan=s.loan;
    if(Array.isArray(s.card)&&s.card.length&&s.card.every(function(x){return typeof x==="string"&&x.length>0&&x.length<=20})) CATS.card=s.card.slice();
    settingsAt=s.updatedAt||0;
  }
  function saveCats(){
    settingsAt=stamp();
    var s={in:CATS.in.slice(),out:CATS.out.slice(),card:CATS.card.slice(),pay:CATS.pay.slice(),loan:CATS.loan||0,updatedAt:settingsAt};
    return enqueue(function(){ return Store.putSettings(s,{dirty:true}).then(notify); });
  }
  function refreshSel(){ var v=$("cat").value; fillCats(); if(CATS[type].indexOf(v)>=0) $("cat").value=v; }
  var ctype="out";
  function cMsg(t){ $("cMsg").textContent=t||CAT_NOTE; }
  function drawCats(){
    $("cTabOut").setAttribute("aria-pressed",ctype==="out");
    $("cTabIn").setAttribute("aria-pressed",ctype==="in");
    $("cTabCard").setAttribute("aria-pressed",ctype==="card");
    $("cTabPay").setAttribute("aria-pressed",ctype==="pay");
    $("cList").innerHTML=CATS[ctype].map(function(c,i){
      if(ctype==="pay"&&c==="카드") return '<div class="crow"><input type="text" value="'+esc(c)+'" readonly aria-label="분류 이름 (바꿀 수 없음)"><button type="button" class="mv" data-u="'+i+'" aria-label="위로">▲</button><button type="button" class="mv" data-n="'+i+'" aria-label="아래로">▼</button></div>';
      return '<div class="crow"><input type="text" maxlength="12" value="'+esc(c)+'" data-i="'+i+'" aria-label="분류 이름"><button type="button" class="mv" data-u="'+i+'" aria-label="위로">▲</button><button type="button" class="mv" data-n="'+i+'" aria-label="아래로">▼</button><button type="button" class="del" data-d="'+i+'" aria-label="삭제">×</button></div>';
    }).join("");
  }
  $("catEdit").onclick=function(){ ctype=type; cMsg(""); drawCats(); $("ov2").classList.add("on"); $("cDone").focus(); };
  function closeCat(){
    $("ov2").classList.remove("on");
    if($("cNew").value.trim()){ try{ addCat(); }catch(e){ setSync("오류: "+(e&&e.message)); } }
  }
  $("cDone").onclick=closeCat;
  $("ov2").onclick=function(e){ if(e.target===$("ov2")) closeCat(); };
  document.addEventListener("keydown",function(e){ if(e.key==="Escape") closeCat(); });
  $("cTabOut").onclick=function(){ ctype="out"; cMsg(""); drawCats(); };
  $("cTabIn").onclick=function(){ ctype="in"; cMsg(""); drawCats(); };
  $("cTabCard").onclick=function(){ ctype="card"; cMsg(""); drawCats(); };
  $("cTabPay").onclick=function(){ ctype="pay"; cMsg("지출 방법 목록이에요. 이름을 바꾸면 기존 내역도 함께 바뀌고, 삭제해도 기존 내역은 그대로 남아요. 카드는 바꾸거나 지울 수 없어요."); drawCats(); };
  $("cList").onchange=function(e){
    var el=e.target, i=el.getAttribute("data-i");
    if(i===null) return;
    i=+i;
    var nv=el.value.trim(), old=CATS[ctype][i];
    if(ctype==="pay"&&old==="카드"){ el.value=old; return; }
    if(!nv||nv===old){ el.value=old; return; }
    if(CATS[ctype].indexOf(nv)>=0){ cMsg("이미 있는 이름이에요."); el.value=old; return; }
    CATS[ctype][i]=nv;
    var touched=[];
    items.forEach(function(it){
      if(ctype==="pay"){ if(it.type==="out"&&it.pay===payVal(old)){ it.pay=payVal(nv); touched.push(it); } }
      else if(ctype==="card"){ if(it.card===old){ it.card=nv; touched.push(it); } }
      else if(it.type===ctype&&it.cat===old){ it.cat=nv; touched.push(it); }
    });
    if(touched.length) saveItems(touched);
    saveCats(); refreshSel(); render(); cMsg("");
  };
  $("cList").onclick=function(e){
    var mu=e.target.getAttribute&&e.target.getAttribute("data-u"), mn=e.target.getAttribute&&e.target.getAttribute("data-n");
    if((mu!==null&&mu!==undefined)||(mn!==null&&mn!==undefined)){
      var isUp=(mu!==null&&mu!==undefined), a=+(isUp?mu:mn), b=isUp?a-1:a+1, L=CATS[ctype];
      if(b<0||b>=L.length) return;
      var tmp=L[a]; L[a]=L[b]; L[b]=tmp;
      drawCats(); try{ refreshSel(); }catch(x){} saveCats(); return;
    }
    var d=e.target.getAttribute&&e.target.getAttribute("data-d");
    if(d===null||d===undefined) return;
    if(CATS[ctype].length<=1){ cMsg("최소 한 개는 있어야 해요."); return; }
    CATS[ctype].splice(+d,1);
    drawCats(); try{ refreshSel(); }catch(e){} saveCats(); cMsg("");
  };
  function addCat(){
    var v=$("cNew").value.trim();
    if(!v) return;
    if(CATS[ctype].indexOf(v)>=0){ cMsg("이미 있는 이름이에요."); return; }
    var gi=CATS[ctype].indexOf("기타");
    if(gi>=0&&gi===CATS[ctype].length-1) CATS[ctype].splice(gi,0,v); else CATS[ctype].push(v);
    $("cNew").value="";
    drawCats(); try{ refreshSel(); }catch(e){} saveCats();
    cMsg("\""+v+"\" 항목을 추가했어요.");
    $("cNew").focus();
  }
  $("cAdd").onclick=addCat;
  $("cNew").onkeydown=function(e){ if(e.key==="Enter"&&!e.isComposing){ e.preventDefault(); addCat(); } };

  function payLabel(i){
    if(i.type!=="out") return "";
    if(i.pay&&i.pay!=="card") return payName(i.pay);
    if(i.pay==="card") return (typeof i.card==="string"&&i.card)?"카드("+i.card+")":"카드";
    return "";
  }
  function sublineHtml(i){
    var il=(typeof i.inst==="number"&&typeof i.instN==="number")?i.inst+"/"+i.instN+" 할부":"";
    var pl=[payLabel(i),il,recLabel(i)].filter(Boolean).join(" · ");
    var memo=(typeof i.memo==="string")?i.memo:"";
    return '<span class="sub">'+(pl?'<span class="pl">'+esc(pl)+(memo?' · ':'')+'</span>':'')+(memo?'<span class="memo">'+esc(memo)+'</span>':'')+'</span>';
  }
  function subline(i){
    var il=(typeof i.inst==="number"&&typeof i.instN==="number")?i.inst+"/"+i.instN+" 할부":"";
    return [payLabel(i),il,recLabel(i),(typeof i.memo==="string"?i.memo:"")].filter(Boolean).join(" · ");
  }
  function refreshCards(){
    var cnt={};
    items.forEach(function(i){ if(i.type==="out"&&typeof i.card==="string"&&i.card) cnt[i.card]=(cnt[i.card]||0)+1; });
    var names=Object.keys(cnt).sort(function(a,b){return cnt[b]-cnt[a]});
    /* 카드 목록은 분류 편집에서 관리 */
  }
  function splitAmt(total,n){ var b=Math.floor(total/n), r=total-b*n, a=[]; for(var k=0;k<n;k++) a.push(k===0?b+r:b); return a; }
  function addMonths(d,k){ var y=d.getFullYear(), m=d.getMonth()+k, day=d.getDate(); var last=new Date(y,m+1,0).getDate(); return new Date(y,m,Math.min(day,last)); }
  function updInst(){
    var m=$("instMsg"), on=$("instBtn").getAttribute("aria-pressed")==="true";
    if(!on||$("instBtn").hidden){ m.textContent=""; return; }
    var amt=parseInt($("amt").value,10), n=parseInt($("instN").value,10);
    if(!amt||amt<1||!n||n<2||n>60){ m.textContent="총 금액과 개월 수(2~60)를 입력하면 매월 금액이 계산돼요."; return; }
    var p=splitAmt(amt,n);
    m.textContent="총 "+won(amt)+" → "+n+"개월 × "+won(Math.floor(amt/n))+(p[0]!==p[1]?" (첫 달 "+won(p[0])+")":"")+", 매월 같은 날 자동 입력";
  }
  function setInst(on){ $("instBtn").setAttribute("aria-pressed",on); $("instN").hidden=!on; updInst(); }
  function syncInst(){
    var show=(type==="out"&&$("pay").value==="card");
    $("instBtn").hidden=!show; $("instRow").hidden=(type!=="out");
    $("instN").hidden=!(show&&$("instBtn").getAttribute("aria-pressed")==="true");
    updInst();
  }
  $("instBtn").onclick=function(){
    var on=$("instBtn").getAttribute("aria-pressed")!=="true";
    setInst(on);
    if(on){ setRec(false); $("instN").focus(); }
  };
  function recOn(){ return $("recBtn").getAttribute("aria-pressed")==="true"; }
  function recLabel(i){
    if(i.rg) return "정기 "+(i.recT==="y"?"매년":"매월");
    return (typeof i.rec==="number"&&typeof i.recN==="number")?"정기 "+(i.recT==="y"?"매년":"매월")+" "+i.rec+"/"+i.recN:"";
  }
  var armedDel=null, armT=null;
  /* 정기결제: 첫 내역만 만들고, 이후 내역은 앞으로 1년치(보고 있는 달까지)를 계속 자동으로 이어 만들어요 */
  function extendSeries(){
    if(!ready) return;
    var last={}, t=new Date(), hz=addMonths(new Date(t.getFullYear(),t.getMonth(),t.getDate()),12);
    var vend=new Date(cur.getFullYear(),cur.getMonth()+1,0), lim=addMonths(new Date(t.getFullYear(),t.getMonth(),1),120);
    if(vend>hz) hz=(vend<lim)?vend:lim;
    items.forEach(function(x){ if(x.rg&&(!last[x.rg]||x.rk>last[x.rg].rk)) last[x.rg]=x; });
    var made=[];
    Object.keys(last).forEach(function(g){
      var l=last[g]; if(l.recEnd) return;
      var st=new Date(l.recStart+"T00:00:00"), step=(l.recT==="y")?12:1;
      for(var k=l.rk+1;k<l.rk+400;k++){
        var d=addMonths(st,k*step); if(d>hz) break;
        var c=JSON.parse(JSON.stringify(l)); c.id=g+"-"+k; c.rk=k; c.date=ymd(d); delete c.recEnd; delete c.updatedAt;
        made.push(c);
      }
    });
    if(made.length){ items=items.concat(made); saveItems(made); }
  }
  /* 할부 삭제: 지운 내역과 그 이후 할부 내역을 모두 지우고, 앞쪽 내역은 그대로 둬요 */
  function removeInstFrom(it){
    var ids=[], rest=[];
    items.forEach(function(x){
      if(x.grp!==it.grp) return;
      if(x.inst>=it.inst) ids.push(x.id); else rest.push(x);
    });
    rest.forEach(function(x){ x.instN=rest.length; });
    items=items.filter(function(x){return ids.indexOf(x.id)<0});
    if(rest.length) saveItems(rest); ids.forEach(function(id){ deleteItem(id); });
  }
  /* 정기결제 삭제: 지운 내역과 그 이후 내역을 모두 지우고, 앞쪽 내역은 그대로 둬요 */
  function removeSeriesFrom(it){
    var ids=[], prev=null;
    items.forEach(function(x){
      if(x.rg!==it.rg) return;
      if(x.rk>=it.rk) ids.push(x.id); else if(!prev||x.rk>prev.rk) prev=x;
    });
    if(prev) prev.recEnd=true;
    items=items.filter(function(x){return ids.indexOf(x.id)<0});
    if(prev) saveItems([prev]); ids.forEach(function(id){ deleteItem(id); });
  }
  function updRec(){
    var m=$("recMsg");
    if(!(type==="out"&&recOn())){ m.textContent=""; return; }
    m.textContent=($("recT").value==="y"?"매년":"매월")+" 같은 날 같은 금액이 자동으로 입력돼요. 내역을 삭제하면 그 이후 정기결제도 모두 삭제돼요.";
  }
  function syncRec(){
    var show=(type==="out"), on=show&&recOn();
    $("recBtn").hidden=!show; $("recDetail").hidden=!on; updRec();
  }
  function setRec(on){
    $("recBtn").setAttribute("aria-pressed",on);
    if(on) setInst(false);
    syncRec();
  }
  $("recBtn").onclick=function(){ setRec(!recOn()); };
  function setRecT(v){
    var y=(v==="y");
    $("recT").value=v; $("recM").setAttribute("aria-pressed",!y); $("recY").setAttribute("aria-pressed",y);
    updRec();
  }
  $("recM").onclick=function(){ setRecT("m"); };
  $("recY").onclick=function(){ setRecT("y"); };
  ["amt","date"].forEach(function(id){ $(id).addEventListener("input",updRec); });
  $("date").addEventListener("change",updRec);
  $("amt").addEventListener("input",updInst);
  $("instN").addEventListener("input",updInst);
  function fillCardSel(){
    var s=$("payCard"), v=s.value;
    s.innerHTML=CATS.card.map(function(c){return '<option value="'+esc(c)+'">'+esc(c)+'</option>'}).join("");
    if(CATS.card.indexOf(v)>=0) s.value=v;
  }
  function syncEPay(){
    var out=(etype==="out"), card=out&&$("ePay").value==="card";
    var on=card&&$("eInstBtn").getAttribute("aria-pressed")==="true", ron=out&&$("eRecBtn").getAttribute("aria-pressed")==="true";
    $("ePayWrap").hidden=!out;
    $("eCardWrap").hidden=!card;
    $("eInstWrap").hidden=!out;
    $("eInstBtn").hidden=!card;
    $("eInstN").hidden=!on;
    $("eRecDetail").hidden=!ron;
    $("eInstMsg").textContent=on?"할부는 전체가 함께 수정돼요. 날짜는 첫 결제일, 금액은 총 금액이에요.":(ron?"정기결제는 이 내역과 이후 내역이 함께 수정돼요 (날짜는 이 내역만). 끄거나 주기를 바꾸면 이후 내역은 삭제돼요.":"");
  }
  function setEInst(on){ $("eInstBtn").setAttribute("aria-pressed",on); if(on) $("eRecBtn").setAttribute("aria-pressed",false); syncEPay(); }
  function setERec(on){ $("eRecBtn").setAttribute("aria-pressed",on); if(on) $("eInstBtn").setAttribute("aria-pressed",false); syncEPay(); }
  function setERecT(v){ var y=(v==="y"); $("eRecT").value=y?"y":"m"; $("eRecM").setAttribute("aria-pressed",!y); $("eRecY").setAttribute("aria-pressed",y); }
  $("eInstBtn").onclick=function(){
    var on=$("eInstBtn").getAttribute("aria-pressed")!=="true";
    setEInst(on); if(on) $("eInstN").focus(); autosave();
  };
  $("eRecBtn").onclick=function(){ setERec($("eRecBtn").getAttribute("aria-pressed")!=="true"); autosave(); };
  $("eRecM").onclick=function(){ setERecT("m"); autosave(); };
  $("eRecY").onclick=function(){ setERecT("y"); autosave(); };
  var etype="out";
  function setEType(sel){
    $("eOut").setAttribute("aria-pressed",etype==="out");
    $("eIn").setAttribute("aria-pressed",etype==="in");
    var list=CATS[etype].slice();
    if(sel&&list.indexOf(sel)<0) list.push(sel);
    $("eCat").innerHTML=list.map(function(c){return "<option>"+esc(c)+"</option>"}).join("");
    if(sel) $("eCat").value=sel;
    syncEPay();
  }
  $("eOut").onclick=function(){ etype="out"; setEType(""); autosave(); };
  $("eIn").onclick=function(){ etype="in"; setEType(""); autosave(); };
  var saveT=null;
  function members(it){
    return it.grp?items.filter(function(x){return x.grp===it.grp}).sort(function(a,b){return a.inst-b.inst}):[it];
  }
  var eSnap="";
  function formState(){
    return [etype,$("eDate").value,$("eCat").value,$("eMemo").value.trim(),$("eAmt").value,$("ePay").value,$("eCard").value,
      $("eInstBtn").getAttribute("aria-pressed"),$("eInstN").value,$("eRecBtn").getAttribute("aria-pressed"),$("eRecT").value].join("|");
  }
  function applyEdit(showErr){
    var it=items.filter(function(x){return x.id===openId})[0];
    if(!it) return true;
    var amt=parseInt($("eAmt").value,10), date=$("eDate").value;
    if(!date){ if(showErr) $("eErr").textContent="날짜를 선택하세요."; return false; }
    if(!amt||amt<1){ if(showErr) $("eErr").textContent="금액을 1원 이상 입력하세요."; return false; }
    var pay=(etype==="out")?$("ePay").value:"", card=(pay==="card")?$("eCard").value.trim().slice(0,20):"";
    var instOn=(pay==="card"&&$("eInstBtn").getAttribute("aria-pressed")==="true"), n=parseInt($("eInstN").value,10);
    var recOn=(etype==="out"&&!instOn&&$("eRecBtn").getAttribute("aria-pressed")==="true"), rT=($("eRecT").value==="y")?"y":"m";
    if(instOn&&(!n||n<2||n>60)){ if(showErr) $("eErr").textContent="할부 개월 수를 2~60 사이로 입력하세요."; return false; }
    $("eErr").textContent="";
    var fs=formState();
    if(fs===eSnap) return true;
    var memo=$("eMemo").value.trim(), cat=$("eCat").value;
    var mem=members(it), baseId=it.grp?mem[0].id.replace(/-\d+$/,""):it.id, targets=[], upd=[], extraGone=[], k;
    var changeSeries=!!it.rg&&(!recOn||rT!==it.recT);
    if(it.rg){
      var later=items.filter(function(x){return x.rg===it.rg&&x.rk>it.rk}), prev=null;
      items.forEach(function(x){ if(x.rg===it.rg&&x.rk<it.rk&&(!prev||x.rk>prev.rk)) prev=x; });
      if(!changeSeries){
        later.forEach(function(x){ x.cat=cat; x.memo=memo; x.amt=amt; x.pay=pay; x.card=card; upd.push(x); });
      } else {
        later.forEach(function(x){ extraGone.push(x); });
        if(prev){ prev.recEnd=true; upd.push(prev); }
      }
    }
    if(instOn){
      var parts=splitAmt(amt,n), b0=new Date(date+"T00:00:00"), gid=it.grp||(Date.now()+"g");
      for(k=0;k<n;k++){
        targets.push({id:baseId+"-"+(k+1),type:"out",date:ymd(addMonths(b0,k)),cat:cat,memo:memo,amt:parts[k],pay:"card",card:card,inst:k+1,instN:n,grp:gid});
      }
    } else {
      var t={id:it.grp?mem[0].id:it.id,type:etype,date:date,cat:cat,memo:memo,amt:amt};
      if(pay){ t.pay=pay; t.card=card; }
      if(recOn){
        if(it.rg&&!changeSeries){ ["rg","rk","recT","recStart","recEnd"].forEach(function(f){ if(it[f]!==undefined) t[f]=it[f]; }); }
        else { t.rg=t.id; t.rk=0; t.recT=rT; t.recStart=date; }
      }
      targets.push(t);
    }
    var tids={}, mids={}, gids={};
    targets.forEach(function(x){ tids[x.id]=1; });
    mem.forEach(function(x){ mids[x.id]=1; });
    var gone=mem.filter(function(x){return !tids[x.id]}).concat(extraGone);
    gone.forEach(function(x){ gids[x.id]=1; });
    items=items.filter(function(x){return !mids[x.id]&&!gids[x.id]}).concat(targets);
    saveItems(targets.concat(upd));
    gone.forEach(function(x){ deleteItem(x.id); });
    if(!tids[openId]) openId=targets[0].id;
    eSnap=fs;
    var op=items.filter(function(x){return x.id===openId})[0]||targets[0];
    $("dAmt").textContent=(op.type==="in"?"+":"−")+won(op.amt);
    $("dAmt").className="amt "+(op.type==="in"?"in":"out");
    var d=new Date(date+"T00:00:00"); cur=new Date(d.getFullYear(),d.getMonth(),1);
    render();
    return true;
  }
  function autosave(){ clearTimeout(saveT); saveT=setTimeout(function(){ applyEdit(false); },300); }
  function commitDlg(){ clearTimeout(saveT); if(applyEdit(true)){ closeDlg(); render(); } }
  $("ePay").addEventListener("change",syncEPay);
  ["eDate","eCat","eMemo","eAmt","ePay","eCard","eInstN"].forEach(function(fid){
    $(fid).addEventListener("input",autosave);
    $(fid).addEventListener("change",autosave);
  });
  document.addEventListener("visibilitychange",function(){ if(document.hidden&&openId){ clearTimeout(saveT); applyEdit(false); } });

  var openId=null;
  function removeItem(id){ var it=items.filter(function(x){return x.id===id})[0]; if(it&&it.rg) removeSeriesFrom(it); else if(it&&it.grp) removeInstFrom(it); else deleteItem(id); }
  function closeDlg(){ clearTimeout(saveT); openId=null; $("ov").classList.remove("on"); }
  function openDlg(id){
    var it=items.filter(function(x){return x.id===id})[0]; if(!it) return;
    openId=id;
    var cls=it.type==="in"?"in":"out";
    $("dAmt").textContent=(it.type==="in"?"+":"−")+won(it.amt);
    $("dAmt").className="amt "+cls;
    etype=it.type; setEType(it.cat);
    var po=CATS.pay.map(function(l){return [payVal(l),l]});
    if(it.pay&&po.every(function(p){return p[0]!==it.pay})) po.push([it.pay,payName(it.pay)]);
    if(!it.pay) po.push(["","미지정"]);
    $("ePay").innerHTML=po.map(function(p){return '<option value="'+p[0]+'">'+p[1]+'</option>'}).join("");
    $("ePay").value=it.pay||"";
    var cv=(typeof it.card==="string")?it.card:"";
    var cl=CATS.card.slice();
    if(cv&&cl.indexOf(cv)<0) cl.push(cv);
    $("eCard").innerHTML=['<option value="">선택 안 함</option>'].concat(cl.map(function(c){return '<option value="'+esc(c)+'">'+esc(c)+'</option>'})).join("");
    $("eCard").value=cv;
    var mem=members(it);
    $("eDate").value=it.grp?mem[0].date:it.date;
    $("eMemo").value=it.memo||"";
    $("eAmt").value=it.grp?mem.reduce(function(a,x){return a+x.amt},0):it.amt;
    $("eInstN").value=it.grp?it.instN:"";
    setEInst(!!it.grp);
    setERecT(it.recT);
    setERec(!!it.rg);
    $("eErr").textContent="";
    eSnap=formState();
    $("ov").classList.add("on");
    $("dClose").focus();
  }
  $("dClose").onclick=function(){ commitDlg(); };
  $("dCancel").onclick=function(){ clearTimeout(saveT); applyEdit(false); closeDlg(); render(); };
  /* 내역 삭제는 목록의 × 버튼으로만 */
  $("ov").onclick=function(e){ if(e.target===$("ov")) commitDlg(); };
  document.addEventListener("keydown",function(e){ if(e.key==="Escape"&&openId) commitDlg(); });
  $("list").onkeydown=function(e){
    var o=e.target.getAttribute&&e.target.getAttribute("data-open");
    if(o&&(e.key==="Enter"||e.key===" ")){ e.preventDefault(); openDlg(o); }
  };

  $("months").onclick=function(e){
    var b=e.target.closest&&e.target.closest("[data-m]");
    if(!b)return;
    var p=b.getAttribute("data-m").split("-");
    cur=new Date(+p[0],+p[1]-1,1);render();window.scrollTo(0,0);
  };

  $("pay").onchange=function(){ $("payCard").hidden=($("pay").value!=="card"); syncInst(); };
  window.addEventListener("error",function(e){ try{ setSync("오류: "+(e.message||"")); }catch(x){} });
  $("date").value=ymd(new Date());
  /* ---------- 불러오기 ---------- */
  function splitRecords(recs){
    items=[]; tombs={};
    recs.forEach(function(r){
      if(r&&r.deleted){ tombs[r.id]=r; }
      else if(valid(r)) items.push(r);
      if(r&&typeof r.updatedAt==="number"&&r.updatedAt>lastTs) lastTs=r.updatedAt;
    });
  }
  async function reloadFromStore(){
    splitRecords(await Store.getAllRecords());
    applySettings(await Store.getSettings());
    var b=await Store.getMeta("lastBackupAt"); if(typeof b==="number") lastBackupAt=b;
    refreshSel(); render(); updateBackupInfo();
  }
  // 예전에 이 주소에서 localStorage로 저장한 데이터가 있으면 한 번만 옮겨 온다
  async function migrateLegacy(){
    try{
      if(await Store.getMeta("legacyMigrated")) return;
      var have=(await Store.getAllRecords()).length||(await Store.getSettings());
      var raw=localStorage.getItem("gagyebu-v1"), cr=localStorage.getItem("gagyebu-cats-v1");
      if(!have&&(raw||cr)){
        var list=JSON.parse(raw||"[]"), n=Date.now(), recs=[];
        list.forEach(function(x){ var c=GagyebuBackup.cleanItem(x,n); if(c) recs.push(c); });
        if(recs.length) await Store.putItems(recs,{dirty:true});
        var s=GagyebuBackup.cleanSettings(JSON.parse(cr||"null"),n);
        if(s) await Store.putSettings(s,{dirty:true});
      }
      await Store.setMeta("legacyMigrated",1);
    }catch(e){}
  }

  /* ---------- 백업 · 복원 ---------- */
  var pending=null, armed=null;
  function bkMsg(t,bad){ var e=$("bkMsg"); e.textContent=t||""; e.className="hint"+(bad?" bad":""); }
  function fmtDT(ts){ var d=new Date(ts); return d.getFullYear()+"-"+pad(d.getMonth()+1)+"-"+pad(d.getDate())+" "+pad(d.getHours())+":"+pad(d.getMinutes()); }
  function fileStamp(){ var d=new Date(); return d.getFullYear()+pad(d.getMonth()+1)+pad(d.getDate()); }
  function updateBackupInfo(){ $("bkInfo").textContent="내역 "+items.length+"건 · 마지막 백업: "+(lastBackupAt?fmtDT(lastBackupAt):"아직 없음"); }
  function currentLocal(){
    var recs={};
    Object.keys(tombs).forEach(function(k){ recs[k]=tombs[k]; });
    items.forEach(function(i){ recs[i.id]=i; });
    return {records:recs,settings:settingsAt?{updatedAt:settingsAt}:null};
  }
  function currentBackup(){
    return GagyebuBackup.build({items:items,tombstones:Object.keys(tombs).map(function(k){return tombs[k]}),
      settings:{in:CATS.in,out:CATS.out,card:CATS.card,pay:CATS.pay,loan:CATS.loan||0,updatedAt:settingsAt}});
  }
  // 파일 저장: 아이폰은 공유 시트(파일에 저장), 그 밖에는 일반 내려받기
  function saveFile(name,blob){
    var file=null; try{ file=new File([blob],name,{type:blob.type}); }catch(e){}
    var touch=/iPhone|iPad|iPod/.test(navigator.userAgent)||(navigator.platform==="MacIntel"&&navigator.maxTouchPoints>1);
    function download(){
      var url=URL.createObjectURL(blob), a=document.createElement("a");
      a.href=url; a.download=name; document.body.appendChild(a); a.click();
      setTimeout(function(){ URL.revokeObjectURL(url); a.remove(); },4000);
      return "downloaded";
    }
    if(touch&&file&&navigator.canShare&&navigator.canShare({files:[file]})){
      return navigator.share({files:[file],title:name}).then(function(){return "shared"},function(e){
        return (e&&e.name==="AbortError")?"cancel":download();
      });
    }
    return Promise.resolve(download());
  }
  function markBackup(){ lastBackupAt=Date.now(); Store.setMeta("lastBackupAt",lastBackupAt); updateBackupInfo(); }
  $("bkJson").onclick=function(){
    var text=JSON.stringify(currentBackup(),null,1), n=items.length;
    saveFile("gagyebu-backup-"+fileStamp()+".json",new Blob([text],{type:"application/json"})).then(function(r){
      if(r==="cancel"){ bkMsg("저장을 취소했어요."); return; }
      markBackup(); bkMsg("백업 파일을 만들었어요 (내역 "+n+"건). 파일 앱이나 다운로드 폴더를 확인하세요.");
    });
  };
  $("bkCsv").onclick=function(){
    var text=GagyebuBackup.toCsv(items);
    saveFile("gagyebu-"+fileStamp()+".csv",new Blob([text],{type:"text/csv;charset=utf-8"})).then(function(r){
      bkMsg(r==="cancel"?"저장을 취소했어요.":"엑셀용 CSV 파일을 만들었어요. (다시 불러올 수 있는 백업은 '백업 파일 저장'으로 만드세요.)");
    });
  };
  function hideActs(){ pending=null; armed=null; $("bkActs").hidden=true; $("bkSummary").textContent=""; $("bkReplace").textContent="모두 바꾸기"; }
  function previewImport(text){
    var p=GagyebuBackup.parse(text);
    if(!p.ok){ hideActs(); bkMsg(p.error,true); return; }
    var d=p.data; pending=d; armed=null; $("bkReplace").textContent="모두 바꾸기";
    $("bkSummary").textContent="불러올 내용: 내역 "+d.items.length+"건"+(d.tombstones.length?", 삭제 표시 "+d.tombstones.length+"건":"")+
      (d.settings?", 분류·카드 목록 포함":"")+(d.exportedAt?" · 백업 시각 "+fmtDT(d.exportedAt):"")+(d.skipped?" · 읽지 못한 항목 "+d.skipped+"건":"");
    $("bkActs").hidden=false; bkMsg("합치기는 같은 내역이면 최근에 수정한 쪽을 남기고, 모두 바꾸기는 지금 내역을 백업 내용으로 바꿔요.");
  }
  $("bkFile").onchange=function(e){
    var f=e.target.files[0]; e.target.value="";
    if(!f) return;
    if(f.size>20*1024*1024){ hideActs(); bkMsg("파일이 너무 커요 (20MB 이하만 가능해요).",true); return; }
    var r=new FileReader();
    r.onload=function(){ previewImport(String(r.result)); };
    r.onerror=function(){ hideActs(); bkMsg("파일을 읽지 못했어요.",true); };
    r.readAsText(f);
  };
  $("bkPasteGo").onclick=function(){
    var t=$("bkPaste").value.trim();
    if(!t){ bkMsg("붙여 넣은 내용이 없어요.",true); return; }
    previewImport(t);
  };
  function applyPlan(plan){
    return enqueue(async function(){
      if(plan.items.length) await Store.putItems(plan.items,{dirty:true});
      if(plan.settings) await Store.putSettings(plan.settings,{dirty:true});
      await reloadFromStore(); notify();
    });
  }
  $("bkMerge").onclick=function(){
    if(!pending) return;
    var plan=GagyebuBackup.planMerge(currentLocal(),pending), s=plan.stats;
    applyPlan(plan).then(function(ok){
      if(!ok){ bkMsg("불러오지 못했어요.",true); return; }
      hideActs(); $("bkPaste").value="";
      bkMsg("합쳤어요: 새로 "+s.added+"건, 바뀐 것 "+s.updated+"건, 삭제 반영 "+s.deleted+"건, 그대로 "+s.kept+"건.");
    });
  };
  $("bkReplace").onclick=function(){
    if(!pending) return;
    if(!armed){
      armed=setTimeout(function(){ armed=null; $("bkReplace").textContent="모두 바꾸기"; },6000);
      $("bkReplace").textContent="한 번 더 누르면 바뀌어요 (현재 "+items.length+"건)";
      return;
    }
    clearTimeout(armed); armed=null;
    var plan=GagyebuBackup.planReplace(currentLocal(),pending,stamp), s=plan.stats;
    applyPlan(plan).then(function(ok){
      if(!ok){ bkMsg("불러오지 못했어요.",true); return; }
      hideActs(); $("bkPaste").value="";
      bkMsg("바꿨어요: 내역 "+(s.added+s.updated+s.kept)+"건이 됐어요 (이전 내역 "+s.deleted+"건 삭제).");
    });
  };

  /* ---------- 시작 ---------- */
  function showInstallHint(){
    var ios=/iPhone|iPad|iPod/.test(navigator.userAgent)||(navigator.platform==="MacIntel"&&navigator.maxTouchPoints>1);
    var standalone=(window.matchMedia&&matchMedia("(display-mode: standalone)").matches)||navigator.standalone;
    if(ios&&!standalone) $("installHint").hidden=false;
  }
  async function boot(){
    try{ Store=await GagyebuStorage.open(); }catch(e){ Store=GagyebuStorage.createMemoryStore(); }
    await migrateLegacy();
    await reloadFromStore();
    ready=true;
    GagyebuSync.attach({store:Store,onApplied:reloadFromStore});
    setSync(Store.kind==="memory"?"저장소를 쓸 수 없어 이 화면을 닫으면 사라져요. 꼭 백업하세요.":"이 기기에 저장 중");
    try{ if(navigator.storage&&navigator.storage.persist) navigator.storage.persist(); }catch(e){}
  }
  window.GagyebuApp={reload:reloadFromStore};
  fillCats(); render(); updateBackupInfo(); showInstallHint();
  setSync("불러오는 중…");
  boot();
  if("serviceWorker" in navigator&&location.protocol!=="file:"){
    window.addEventListener("load",function(){ navigator.serviceWorker.register("sw.js").catch(function(){}); });
  }
})();
