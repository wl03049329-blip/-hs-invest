(()=>{
 const sections=[
 ['signals','01','機會比較','精選及自選 · 點選標的查看價格與分數',[
 ['精選','[data-radar-mode="featured"]'],['我的自選','[data-radar-mode="my"]'],['歷史機會',()=>{switchTab('today');document.querySelector('[data-view="history"]')?.click()}],['00631L','#radarGoldLeverageOpen']]],
 ['portfolio','02','我的資產','裝置內保存 · 先看估值，再核對成本',[
 ['資產總覽','#portfolio'],['部位配置','[id*=group i], [class*=allocation i]'],['持股明細','#hpv2-holdings, [class*=holding i]'],['備份','[id*=backup i], [class*=backup i]']]],
 ['sentiment','03','市場脈動','台股看當地交易日，美股看美東時間',[
 ['台股總覽','[data-chip-tab="overview"]'],['期貨部位','[data-chip-tab="futures"]'],['融資','[data-chip-tab="margin"]'],['美股情緒','[data-chip-tab="mood"]']]],
 ['moreHub','04','工具與設定','方法、資料與裝置管理',[
 ['研究方法','#hsMethodologyGuide'],['行情設定','#liveQuoteSettings'],['備份',()=>{switchTab('portfolio');document.querySelector('#portfolio .hsMenu button:last-child')?.click()}],['資料健康',()=>{switchTab('today');document.querySelector('#homeDataHealth')?.scrollIntoView()}]]]
 ];
 for(const [id,num,title,subtitle,items] of sections){
 const parent=document.getElementById(id);if(!parent)continue;
 const head=document.createElement('div');head.className='hsMenu';
 head.innerHTML='<small>HS　/　'+num+'</small><h2>'+title+'</h2><p>'+subtitle+'</p><div></div><output></output>';
 for(const [label,action] of items){
 const b=document.createElement('button');b.type='button';b.textContent=label;
 b.onclick=()=>{
 const out=head.querySelector('output');out.textContent='';
 if(typeof action==='function')return action();
 const target=[...document.querySelectorAll(action)].find(el=>el.getClientRects().length&&(!['portfolio'].includes(id)||parent.contains(el)));
 if(!target){out.textContent='請由下方原有選單開啟「'+label+'」';return}
 if(target.matches('button[data-chip-tab],button[data-radar-mode],#radarGoldLeverageOpen'))target.click();
 else{if(target.tagName==='DETAILS')target.open=true;target.scrollIntoView({block:'center'})}
 };
 head.querySelector('div').append(b)
 }
 parent.prepend(head)
 }
})();
