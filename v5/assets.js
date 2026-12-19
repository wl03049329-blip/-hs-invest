// Read on demand from the existing verified view. Never parse storage or replay a ledger here.
(function (host) {
  'use strict';
  const node = typeof module === 'object' && module.exports;
  const getCore = () => node ? require('../final-core-production.js') : host.HSFinalCoreProduction;
  const percentage = n => n > 0 && n < 0.01 ? '低於 0.01%' : n < 100 && n > 99.99 ? '超過 99.99%' : n.toFixed(2) + '%';
  const amount = n => Number.isSafeInteger(n) && n >= 0;
  function validDate(s) {
    return /^\d{4}-\d\d-\d\d$/.test(s) && Number.isFinite(Date.parse(s)) &&
      new Date(s).toISOString().slice(0,10) === s;
  }

  function analyze(v) {
    const core=getCore();
    if (!core?.SUPPORTED_TICKERS || !core.labelFor) throw Error('正式分級尚未載入。');
    if (v?.version !== 3 || v.production_writer !== false || !Array.isArray(v.rows))
      throw Error('持股核驗尚未完成。');
    if (!v.rows.length) throw Error('尚未有持股，請先在個人持股建立部位。');
    const rejected = v.rows.filter(r => !amount(r.market_value_minor) ||
      !['AS_REPORTED','AS_CONFIRMED'].includes(r.unit_status) ||
      !['OFFICIAL_CLOSE_REFERENCE','INTRADAY_REFERENCE'].includes(r.quote?.kind) ||
      !validDate(r.quote.date) || r.quote.date !== v.price_date);
    if (!v.complete || rejected.length)
      throw Error('市值或單位未核齊，無法計算完整占比。' + rejected.map(r=>r.symbol).join('、'));
    if (new Set(v.rows.map(r=>r.symbol)).size !== v.rows.length ||
      !amount(v.equity_minor) || v.equity_minor === 0 ||
      v.rows.reduce((n,r)=>n+r.market_value_minor,0) !== v.equity_minor)
      throw Error('總市值或重複持股需要核對。');

    const rows = v.rows.map(r => {
      const c = r.c4;
      const formal = core.SUPPORTED_TICKERS.includes(r.symbol) && c?.source === 'FINALIZED' &&
        c.version === core.LONG_TERM_CORE_SCORE_VERSION && c.latest === true &&
        validDate(c.date) && c.date === v.c4_required_date && c.date <= v.price_date &&
        Number.isFinite(c.score) && c.score >= 0 && c.score <= 100;
      return { symbol:r.symbol, share:r.market_value_minor/v.equity_minor,
        signal:formal ? Math.floor(c.score)+' 分 · '+core.labelFor(c.score).label : null };
    }).sort((a,b)=>b.share-a.share || a.symbol.localeCompare(b.symbol));
    const cash = amount(v.cash_minor) && amount(v.total_assets_minor) &&
      v.equity_minor + v.cash_minor === v.total_assets_minor ? v.cash_minor/v.total_assets_minor : null;
    return {rows, cash, date:v.price_date, formalDate:v.c4_required_date,
      current:v.latest === true && v.rows.every(r=>r.quote.latest === true),
      close:v.rows.every(r=>r.quote.kind === 'OFFICIAL_CLOSE_REFERENCE'),
      top3:rows.slice(0,3).reduce((n,r)=>n+r.share,0),
      signalShare:rows.reduce((n,r)=>n+(r.signal ? r.share : 0),0)};
  }

  // Percent units, up to six decimals. No renormalisation of partial constituent lists.
  const scale = 100000000;
  function lookThrough(view, csv, confirmed) {
    if (!view.close) throw Error('需要同日的正式收盤市值，不能用盤中價格混算。');
    if (confirmed !== true) throw Error('請先核對發行商資料。');
    const lines = csv.replace(/^\uFEFF/,'').trim().split(/\r?\n/);
    if(lines.shift() !== 'date,etf,asset,percent,source' || !lines.length || lines.length > 10000)
      throw Error('請核對標題、內容及筆數（最多一萬筆）。');
    const positions = new Map(view.rows.map(r=>[r.symbol,r.share]));
    const funds = new Map(), assets = new Map();
    for (const [i,line] of lines.entries()) {
      const [date,etf,key,percent,source,...more] = line.split(',').map(x=>x.trim());
      const fail = reason => {throw Error('第 '+(i+2)+' 行：'+reason);};
      if(date !== view.date) fail('成分日期須與收盤市值同日。');
      if(!positions.has(etf) || !/^00\d{2,4}[A-Z]?$/.test(etf) || /[LR]$/.test(etf))
        fail('僅支援已持有、非槓桿且非反向的實體 ETF。');
      if(!/^[A-Z]{2}:[A-Z0-9.-]{1,16}$/.test(key)) fail('成分需標示市場及代碼，如 TW:2330。');
      if(!/^(?:0|[1-9]\d?|100)(?:\.\d{1,6})?$/.test(percent)) fail('權重須為百分數，最多六位小數。');
      const units = Math.round(Number(percent)*1000000);
      if(!units || units>scale) fail('權重須大於 0 且不超過 100。');
      let url;
      try {url=new URL(source);} catch {fail('缺少有效來源網址。');}
      if(more.length || url.protocol!=='https:' || url.username || url.password || url.hash)
        fail('來源須為不含登入資訊的公開 HTTPS 網址。');
      const fund = funds.get(etf) || {source:url.href,units:0};
      if(fund.source!==url.href || fund.units+units>scale) fail('同檔來源不一致或權重合計超過 100%。');
      const item = assets.get(key) || {key,share:0,via:[]};
      if(item.via.includes(etf)) fail('同一 ETF 有重複成分。');
      item.share+=positions.get(etf)*(units/scale);
      item.via.push(etf);
      assets.set(key,item);
      fund.units+=units;
      funds.set(etf,fund);
    }
    const ranked=[...assets.values()].sort((a,b)=>b.share-a.share||a.key.localeCompare(b.key));
    const missing=view.rows.filter(r=>!funds.has(r.symbol)).map(r=>r.symbol);
    const coverage=view.rows.reduce((n,r)=>n+(funds.has(r.symbol)?r.share*funds.get(r.symbol).units/scale:0),0);
    return {ranked,missing,coverage,overlap:ranked.filter(r=>r.via.length>1)};
  }

  function mount(root) {
    if (root.dataset.assetMounted) return;
    root.dataset.assetMounted='1';
    const el=(parent,tag,text='',cls='')=>{
      const n=document.createElement(tag);n.textContent=text;n.className=cls;
      if(tag==='button')n.type='button';
      parent.append(n);return n;
    };
    const note=(box,text)=>el(box,'p',text,'v5note');
    const line=(box,key,value)=>{
      const p=el(box,'div','','v5line');el(p,'span',key);el(p,'strong',value);
    };
    const refresh=el(root,'button','讀取本機持股分析');
    const box=el(root,'div');
    const clear=()=>{box.replaceChildren();refresh.textContent='讀取本機持股分析';};
    function read(){
      const api=host.HSPersonalV3;
      if(!api || api.productionWriter!==false || api.mode!=='LOCAL_ONLY_V3')throw Error('請先開啟個人持股，等資料核驗完成。');
      let view;
      try{view=api.read();}catch{throw Error('持股資料待核對，請先查看原持股頁。');}
      return analyze(view);
    }
    refresh.onclick=()=>{
      clear();
      let v;
      try{v=read();}catch(e){note(box,e.message);return;}
      refresh.textContent='重新分析';
      note(box,v.date+' · '+(v.close?'收盤':'含盤中參考')+' · '+(v.current?'當次快照':'非最新')+'，變更後請重新分析。');
      line(box,'最大部位 '+v.rows[0].symbol,percentage(v.rows[0].share*100));
      if(v.rows.length>3)line(box,'前三檔占股票市值',percentage(v.top3*100));
      line(box,'現金占總資產',v.cash===null?'現金待核驗':percentage(v.cash*100));
      line(box,'正式 C4 覆蓋的股票市值',v.signalShare?percentage(v.signalShare*100):'尚無核實分數');
      if(v.signalShare)note(box,'正式分數截至 '+v.formalDate+'，未評分部位仍計入股票市值。');
      for(const r of v.rows)line(box,r.symbol+' · '+percentage(r.share*100),r.signal||'無當期正式分數');
      const panel=el(box,'details');el(panel,'summary','ETF 穿透 · 找出共同成分');
      if(!v.close){note(panel,'請於同日正式收盤行情齊全後再試。');return;}
      note(panel,'僅限發行商確認的實體 ETF 同日成分，非衍生品曝險。請使用 UTF-8 CSV，每列為日期、ETF、國別:代碼、百分數、來源 HTTPS 網址。');
      const code=el(panel,'code','date,etf,asset,percent,source');code.style.overflowWrap='anywhere';
      note(panel,'例如 5 表示 5%；僅在此頁處理，不上傳、不保存。來源由你核實。');
      const input=el(panel,'input');input.type='file';input.accept='.csv,text/csv';input.style.maxWidth='100%';
      const label=el(panel,'label'),confirm=el(label,'input');confirm.type='checkbox';
      label.append('我已核對日期、成分與權重，且有權使用');
      const run=el(panel,'button','核對成分'),result=el(panel,'div');result.setAttribute('aria-live','polite');
      let version=0;
      input.onchange=confirm.onchange=()=>{version++;result.replaceChildren();};
      run.onclick=async()=>{
        const file=input.files[0],ticket=++version;
        result.replaceChildren();
        if(!file || file.size>2000000 || !confirm.checked){note(result,'請選擇 2 MB 以內的 CSV 並勾選確認。');return;}
        let raw;
        try{raw=await file.text();}catch{if(ticket===version)note(result,'檔案無法讀取。');return;}
        if(!panel.isConnected||ticket!==version)return;
        try{
          if(JSON.stringify(read())!==JSON.stringify(v))throw Error('持股或價格已改變，請重新分析。');
          const x=lookThrough(v,raw,confirm.checked);
          line(result,'已辨識占股票市值',percentage(100*x.coverage));
          note(result,'依本人提供權重試算，非官方驗證。直接持股、未提供或未揭露部分不推估。'+(x.missing.length?'未穿透：'+x.missing.join('、'):''));
          const heading=x.overlap.length?'共同成分':'已提供部分未見重複，不能排除未揭露部分';
          note(result,heading);
          const list=x.overlap.length?x.overlap:x.ranked;
          for (const item of list.slice(0,10))line(result,item.key+' · '+item.via.join('、'),percentage(item.share*100));
          if(list.length>10)note(result,'僅列占比前十項。');
        }catch(e){note(result,e.message);}
      };
    };
    const parent=root.closest('details');
    if(parent)parent.addEventListener('toggle',()=>{if(!parent.open) clear();});
  }

  const api=Object.freeze({mount,analyze,lookThrough});
  if(node)module.exports=api;
  else host.HSV5Assets=api;
})(typeof window!=='undefined'?window:globalThis);
