"use strict";
function mountHomeOfficialDisplay({core,id,file,source,fields,position=false}) {
  const card = document.getElementById(id);
  if (!card || !core) return;
  const prefix = core.key + ".";
  let snapshot = null, pending = false, announced = null;
  function local() {
    try {
      for (const key of Object.keys(localStorage)) {
        if (!key.startsWith(prefix)) continue;
        try {
          const candidate = JSON.parse(localStorage.getItem(key));
          if (key === prefix + candidate?.trade_date) snapshot = core.select(snapshot, candidate);
        } catch { /* ignore only this malformed display record */ }
      }
    } catch { /* private mode or unavailable storage; in-page/network remain usable */ }
  }
  function persist() {
    try {
      localStorage.setItem(prefix + snapshot.trade_date, JSON.stringify(snapshot));
      for (const key of Object.keys(localStorage)) {
        if (key.startsWith(prefix) && key < prefix + snapshot.trade_date) localStorage.removeItem(key);
      }
    } catch { /* never touch app or financial storage */ }
  }
  function render(verified) {
    const view = core.view(snapshot);
    const state = card.querySelector("[data-taiex-state],[data-tmf-state]");
    if (!view) return;
    const delta = card.querySelector("strong"), time = card.querySelector("time");
    const value = card.querySelector("b");
    value.textContent = view.value;
    if (position) value.dataset.homeTone = snapshot.net > 0 ? "rise" : snapshot.net < 0 ? "fall" : "flat";
    delta.dataset.homeTone = view.tone;
    delta.textContent = view.change;
    time.dateTime = view.date;
    time.textContent = "資料日 " + view.date.replaceAll("-", "/");
    time.title = source + "；取得時間 " + new Intl.DateTimeFormat("zh-TW", {
      timeZone: "Asia/Taipei", dateStyle: "short", timeStyle: "short"
    }).format(new Date(snapshot.retrieved_at));
    const today = new Intl.DateTimeFormat("sv-SE", {timeZone:"Asia/Taipei", year:"numeric", month:"2-digit", day:"2-digit"}).format(new Date());
    state.textContent = !verified ? "沿用已驗證資料" : view.date === today ? "已更新" : "最近已驗證收盤";
    state.hidden = false;
    delta.hidden = time.hidden = false;
    if (position && announced !== snapshot && typeof core.position === "function") {
      announced = snapshot;
      window.dispatchEvent(new CustomEvent("hs:home-tmf-verified", {detail: core.position(snapshot)}));
    }
  }
  async function refresh() {
    if (pending) return;
    pending = true;
    card.setAttribute("aria-busy", "true");
    const abort = new AbortController();
    const deadline = setTimeout(() => abort.abort(), 8000);
    try {
      local();
      const response = await fetch(file + "?ts=" + Date.now(), {cache: "no-store", signal: abort.signal});
      if (!response.ok) throw Error("HTTP");
      const incoming = await response.json();
      if (!core.valid(incoming)) throw Error("INVALID");
      local();
      snapshot = core.select(snapshot, incoming);
      persist();
      render(["trade_date","previous_trade_date",...fields]
        .every(key => snapshot[key] === incoming[key]));
    } catch {
      local();
      render(false);
    } finally {
      clearTimeout(deadline);
      pending = false;
      card.setAttribute("aria-busy", "false");
    }
  }
  local();
  render(false);
  addEventListener("pageshow", refresh);
  addEventListener("online", refresh);
  document.addEventListener("visibilitychange", () => { if (!document.hidden) refresh(); });
  setInterval(() => { if (!document.hidden && navigator.onLine) refresh(); }, 300000);
  refresh();
}
mountHomeOfficialDisplay({core:window.HSHomeTaiex,id:"homeTaiexCard",file:"home-taiex.json",
  source:"證交所 FMTQIK",fields:["close_cents","previous_close_cents","change_cents"]});
mountHomeOfficialDisplay({core:window.HSHomeTmf,id:"homeTmfRatioCard",file:"home-tmf-net.json",
  source:"期交所 TMF 一般交易時段",fields:["net","net_change"],position:true});

// Coordinator labels supplement, never replace, independently verified values.
// No transport failure is interpreted as a holiday or as a successful update.
if (typeof window.fetch === "function") {
  const labels = {CURRENT:"已更新", WAITING_OFFICIAL:"等待官方公布", DELAYED:"更新延遲",
    UPDATE_ERROR:"更新異常", MARKET_CLOSED:"今日休市"};
  const cards = {taiex:"homeTaiexCard", tmf:"homeTmfRatioCard", futures:"homeForeignFuturesCard",
    margin:"homeMarginBalanceCard", cnn:"homeCnnCard"};
  let pending = false;
  async function freshness() {
    if (pending || document.hidden) return;
    pending = true;
    try {
      const response = await fetch("home-market-health.json?ts="+Date.now(),
        {cache:"no-store", signal:AbortSignal.timeout(7000)});
      if (!response.ok) return;
      const doc = await response.json();
      if (doc?.schema !== "HS_HOME_MARKET_HEALTH_V1") return;
      const today = new Intl.DateTimeFormat("sv-SE", {timeZone:"Asia/Taipei",year:"numeric",month:"2-digit",day:"2-digit"}).format();
      for (const [feed,id] of Object.entries(cards)) {
        const card=document.getElementById(id), row=doc.feeds?.[feed];
        if (!card) continue;
        const node=card.querySelector("[data-home-cycle-status]");
        if (!Object.hasOwn(labels,row?.status) || doc.local_date!==today) { if (node) node.hidden=true; continue; }
        let state=row.status;
        if (state==="CURRENT" && row.checked_date!==(row.display_target||row.target)) continue;
        if (state==="CURRENT" && (!card.querySelector("b")?.textContent.trim() ||
            card.querySelector("b")?.textContent.trim()==="—")) continue;
        const rendered=card.querySelector("time[datetime]")?.dateTime;
        if (state==="CURRENT" && rendered && /^\d{4}-\d{2}-\d{2}$/.test(rendered) && rendered!==row.checked_date) continue;
        if (state==="WAITING_OFFICIAL" && Number.isFinite(Date.parse(row.deadline)) && Date.now()>=Date.parse(row.deadline)) state="DELAYED";
        const label=node||document.createElement("small");
        label.dataset.homeCycleStatus="";
        label.textContent=labels[state];
        label.hidden=false;
        if (!node) card.append(label);
      }
    } catch { /* existing dated, verified display remains authoritative */ }
    finally { pending=false; }
  }
  addEventListener("pageshow",freshness);
  addEventListener("online",freshness);
  document.addEventListener("visibilitychange",freshness);
  setInterval(freshness,300000);
  freshness();
}
