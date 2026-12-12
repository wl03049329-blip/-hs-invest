(()=>{
'use strict';
const root=document.querySelector('#opportunity');
if(!root||!globalThis.hsLab)return;
const {db,demo,weekly}=hsLab,fmt=HSC4Display.primary;
const symbols=['0050','00662','00757','00830','00935'];
const names=['元大台灣50','富邦NASDAQ','統一FANG+','國泰費城半導體','野村臺灣新科技'];
const titles={FINAL:'正式收盤',RESEARCH_ONLY:'事後回算',VERIFIED_OBSERVATION:'獨立觀察',OFFICIAL_SUSPENSION:'停牌'};
const factors=['weekly_j','dd52','crash'],labels=['週線位置','離高點的距離','短期跌速'];
const signed=n=>(n>0?'+':'')+n;
const find=s=>root.querySelector(s);
let period=0,cut=70,active,view='',focus;
const last=s=>db[s].days.filter(r=>r.kind==='FINAL').at(-1);
const score=r=>r?.replay?.total;
const order=symbols.slice().sort((a,b)=>score(last(b))-score(last(a)));
active=order[0];
function reason(r,b){
 if(!b?.replay||!r?.replay)return '前一筆缺資料，無法比較。';
 const delta=score(r)-score(b);
 if(Math.abs(delta)<1e-8)return '精確分數與前次相同。';
 const moves=factors.map(k=>Math.sign(delta)*(r.replay[k+'_contribution']-b.replay[k+'_contribution']));
 return labels.filter((_,i)=>Math.abs(moves[i]-Math.max(...moves))<1e-8).join('、')+'的貢獻'+(delta>0?'增加':'減少')+'最多。';
}
function detail(r){
 if(!r.replay)return '';
 const c=r.replay,next=[30,40,45,50,65,70,80,90].find(t=>t>c.total);
 return '<details><summary>讀懂你的分數</summary>分數代表符合機會條件的程度，不是考試分數或勝率。高分不代表見底。'+
 factors.map((k,i)=>'<div class="vrow">'+labels[i]+' '+[30,55,15][i]+'% <b>貢獻 '+c[k+'_contribution'].toFixed(3)+'</b></div>'+(c[k+'_score']===100?'這項已滿分，價格仍可能下跌。':'')).join('')+
 '原始分數 '+c.total+(next?' · 距 '+next+' 還差 '+HSC4Display.distance(next-c.total)+' 分（差距向上取至百分位）':' · 已達最高級距')+'</details>';
}
function paint(){
 const all=db[active].days,finals=all.filter(r=>r.kind==='FINAL'),r=finals.at(-1),b=finals.at(-2),c=r.replay;
 const count=all.filter(t=>score(t)>=c.display).length,n=all.filter(t=>t.replay).length;
 root.hidden=false;
 root.innerHTML='<div class="vrow note"><span>HS　/　機會研究</span>'+ (demo?'合成示意':'離線快照')+' · 非即時</div>'+
 '<h2>'+active+'　'+names[symbols.indexOf(active)]+'</h2><div class="vhero"><strong>'+c.display+'</strong><div><em>C4　'+c.level+'</em><br>'+r.date+' 正式收盤</div></div>'+
 '<p>較前次 '+signed(c.display-b.replay.display)+' 分（整數）<br>'+reason(r,b)+'</p>'+detail(r)+
 '<div class="vrow vsub"><span>盤中預估 · 未連線</span><button data-live>查看盤中追蹤 ↓</button></div>'+
 '<div class="copy">'+all[0].date+' 至 '+r.date+'，含回算與觀察<br>'+n+' 個有效日中有 <b>'+count+' 日</b>達 '+c.display+' 分。不是勝率。</div>'+
 '<div class="vstrip">'+order.map(s=>'<button data-pick="'+s+'" aria-pressed="'+(s===active)+'">'+s+'<b>'+fmt(score(last(s)))+'</b><small>'+names[symbols.indexOf(s)]+'</small></button>').join('')+'</div>'+
 '<div class="actions"><button data-view="history">歷史機會　↗</button><button data-view="scenario">假設再跌　↗</button></div><div id="vbody"></div>';
 if(view==='history')historyView();
 if(view==='scenario')scenario();
}
function historyView(){
 find("#vbody").oninput=null;
 const all=db[active].days,end=new Date(all.at(-1).date),m=end.getUTCMonth()-period;
 const start=period?new Date(Date.UTC(end.getUTCFullYear(),m,Math.min(end.getUTCDate(),new Date(Date.UTC(end.getUTCFullYear(),m+1,0)).getUTCDate()))).toISOString().slice(0,10):end.getUTCFullYear()+'-01-01';
 const rows=all.filter(r=>r.date>=start),prices=rows.filter(r=>r.replay).map(r=>r.close);
 const hi=Math.max(...prices),lo=Math.min(...prices),peak=all.filter(r=>r.replay).reduce((a,b)=>score(a)>score(b)?a:b);
 const hit=r=>score(r)>=cut,events=[],ind=[];
 rows.forEach((r,i)=>{if(hit(r)&&!hit(rows[i-1])){events.push(i);if(!ind.length||i-ind.at(-1)>10)ind.push(i)}});
 const returns=ind.filter(i=>rows[i+10]&&rows.slice(i,i+11).every(r=>r.replay)).map(i=>100*(rows[i+10].close/rows[i].close-1));
 const x=i=>53+536*i/Math.max(1,rows.length-1),y=r=>180-score(r)*1.6,z=r=>350-114*(r.close-lo)/(hi-lo||1);
 function trace(pos,price){return rows.map((r,i)=>{
 if(!r.replay)return '';
 const a=rows[i-1],color=price?'#95c4c6':r.kind==='FINAL'?'#ffda82':r.kind==='RESEARCH_ONLY'?'#ded8cb':'#efbc66';
 return (a?.replay?'<line x1="'+x(i-1)+'" y1="'+pos(a)+'" x2="'+x(i)+'" y2="'+pos(r)+'" stroke="'+color+'" stroke-width="2.6" '+(!price&&r.kind!=='FINAL'?'stroke-dasharray="5 2"':'')+'/>':'')+'<circle cx="'+x(i)+'" cy="'+pos(r)+'" r="'+(r.kind==='VERIFIED_OBSERVATION'?4:1.6)+'" stroke="'+color+'" fill="'+(!price&&r.kind==='VERIFIED_OBSERVATION'?'black':color)+'"/>'}).join('')}
 const buttons=(values,names,key,v)=>'<div class="opts">'+values.map((t,i)=>'<button data-'+key+'="'+t+'" aria-pressed="'+(t===v)+'">'+names[i]+'</button>').join('')+'</div>';
 find('#vbody').innerHTML=buttons([0,1,3,12],['今年','1 月','3 月','1 年'],'period',period)+
 '<p>年度最高 '+fmt(score(peak))+' · '+peak.date+' '+titles[peak.kind]+'</p>'+
 buttons([50,65,70,80,90],[50,65,70,80,90],'cut',cut)+
 '<small>'+rows[0].date+' — '+rows.at(-1).date+(start<rows[0].date&&period?'（部分期間）':'')+'</small>'+
 '<svg viewBox="0 0 604 372" aria-label="分數及同基準調整價"><g font-size="21" fill="#bfb9ae"><text y="23">100</text><text y="183">0</text><text y="242">'+hi.toFixed(1)+'</text><text y="354">'+lo.toFixed(1)+'</text><text y="'+(180-cut*1.6)+'">'+cut+'</text></g><path d="M53 '+(180-cut*1.6)+'H590" stroke="#ad925a" stroke-dasharray="6 5"/>'+trace(y,false)+trace(z,true)+'<path id="cursor" stroke="white" stroke-width="2"/></svg>'+
 '<small>金線正式　白虛線回算　空心觀察　藍線調整價（局部尺度）</small><input type="range" aria-label="選日期" min="0" max="'+(rows.length-1)+'"><article></article>'+
 '<p>達標 '+rows.filter(hit).length+' 日 · 連續區段 '+events.length+' 次 · 間隔逾 10 日 '+ind.length+' 次</p>'+
 '<div class="opts"><button data-prev>上一段</button><button data-next>下一段</button></div>'+
 '<p>區間內相隔超過 10 個交易日的區段起點，後 10 日無缺口 '+returns.length+' 筆。'+(returns.length?'最差 '+Math.min(...returns).toFixed(2)+'%，平均 '+(returns.reduce((a,b)=>a+b,0)/returns.length).toFixed(2)+'%。':'')+'邊界起點可能延續前段；非勝率。</p><details><summary>資料從哪裡來？</summary>'+(demo?'全部為合成資料。':'當時正式封存、獨立收盤觀察及現存原生行情重建。回算不是當時發布；00757 公司行動仍待完整證明。')+'價格為調整基準，不是當日原始成交價。</details>';
 const range=find('input');
 function show(i){i=Math.max(0,Math.min(rows.length-1,i));range.value=i;const r=rows[i];find('#cursor').setAttribute('d','M'+x(i)+' 4V365');find('article').innerHTML=r.date+' · '+titles[r.kind]+(r.replay?'<p>C4 '+r.replay.display+'　調整價 '+r.close.toFixed(2)+'</p>'+reason(r,rows[i-1])+detail(r):' · 無分數')}
 range.oninput=()=>show(+range.value);find('svg').onpointerdown=e=>{const b=find('svg').getBoundingClientRect();show(Math.round(((e.clientX-b.left)/b.width*604-53)/536*(rows.length-1)))};
 find('[data-prev]').onclick=()=>show(events.filter(i=>i<+range.value).at(-1)??+range.value);
 find('[data-next]').onclick=()=>show(events.find(i=>i>+range.value)??+range.value);
 show(events.at(-1)??rows.length-1);
}
function scenario(){
 const box=find('#vbody');
 box.innerHTML='<p>這是假設情境，不是行情預測，也不是正式 C4 分數。</p><label>假設路徑 ⌄</label><select aria-label="路徑"><option>單日急跌</option><option>連續下跌</option><option>緩慢回檔</option><option>反彈</option><option>自訂</option></select><label>幅度 % <input id="move" type="number" min="1" max="30" value="5"></label><label>天數（非單日）<input id="days" type="number" min="2" max="20" value="5"></label><details><summary>價格路徑與假設</summary>自訂每日累計漲跌 %，逗號分隔<input id="custom" value="-2,-4,-5">週一到五是假設交易日，不預測休市或公司行動。開盤等於前收，高低採開收邊界或再上下延伸 2%。只比較兩種假設，不是信賴區間。</details><button data-run>試算 →</button><article></article>';
 function run(){
 const n=+find('#days').value,m=+find('#move').value,k=find('select').selectedIndex;
 const out=find('article');
 try{
 if(!Number.isInteger(n)||n<2||n>20||m<1||m>30)throw Error();
 const path=k===0?[-m]:k===4?find('#custom').value.split(',').map(v=>v.trim()?Number(v):NaN):Array.from({length:n},(_,i)=>m*(k===3?1:-1)*Math.pow((i+1)/n,k===1?.65:1));
 const sims=[0,.02].map(w=>hsProject(active,db[active].bars,path,w,weekly,HSFinalCoreProduction));
 const values=sims.map(x=>fmt(x.at(-1).score));
 out.innerHTML='<b>假設第 '+path.length+' 日　'+values.join(' ／ ')+' 分</b><p>路徑中首次達標的假設價格（兩種振幅）</p>'+[65,70,80].map(t=>t+' 分：'+sims.map(a=>a.find(r=>r.score>=t)?.close.toFixed(2)??'未達').join(' ／ ')).join('<br>');
 }catch{out.textContent='資料或路徑不完整，無法試算。'}
 }
 find('[data-run]').onclick=run;find('select').onchange=run;box.oninput=()=>find('article').textContent='請重新試算';run();
}
root.addEventListener('click',e=>{
 const btn=e.target.closest('button');if(!btn)return;const a=btn.dataset;
 if(a.pick){active=a.pick;paint();root.scrollIntoView()}
 if(a.view){view=view===a.view?'':a.view;paint();if(view)find('#vbody').scrollIntoView()}
 if(a.period){period=+a.period;historyView()}
 if(a.cut){cut=+a.cut;historyView()}
 if('live'in a)document.querySelector('#homeEtfBrief')?.scrollIntoView()
});
paint();
})();
