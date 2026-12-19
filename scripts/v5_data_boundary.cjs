'use strict';
// Inventory only. No generic glob, publication flag, caller-supplied approval or data export.
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto'),cp=require('node:child_process');
const root=path.resolve(__dirname,'..');
const paths=[
 ['finalized-core-score-snapshots-v1.json','HS FINAL / exchange EOD','snapshots.-1.date','final'],
 ['intraday-core-snapshots-v1.json','HS LIVE / snapshot provider','snapshots.-1.trading_date','live'],
 ['data/c4-close-observations-v1.json','HS non-FINAL','sessions.-1.date','observation'],
 ['data/radar-history/status-v1.json','HS daily manifest','expected_completed_bar','daily'],
 ...['0050','00662','00757','00830','00935','009815'].map(id=>['data/radar-history/'+(id==='009815'?'tpex':'twse')+'/'+id+'.json',id==='009815'?'TPEx/dailyQuotes':'TWSE/STOCK_DAY','requested_end','ohlcv',id]),
 ['market-quotes.json','TWSE + TPEx','official_close_cache.official_source_dates','quotes'],
 ['market-quotes-meta.json','TWSE + TPEx','official_source_dates','quotes'],
 ['personal-v2/instrument-names.json','market-quotes + ETF universe','', 'names'],
 ['etf-universe.json','HS ETF universe','data_date'],
 ['etf-valuation.json','HS valuation','updated_at'],
 ['home-taiex.json','TWSE/FMTQIK','trade_date','index'],
 ['home-tmf-net.json','TAIFEX','trade_date','tmf'],
 ['official-margin-balance.json','TWSE + TPEx','sessions.-1','margin'],
 ['margin-data.json','HS margin','data_date'],
 ['futures-position.json','TAIFEX / HS','data_date','future'],
 ['cnn-fear-greed.json','CNN Fear & Greed Index','source_updated_at','cnn'],
 ['market-events.json','HS market events','updated_at'],
 ['trump-news.json','HS aggregated news','updated_at'],
 ['00631l-leverage-status-v1.json','HS independent radar','price.latest_completed_bar'],
 ['build-info.json','HS build metadata',''],
 ['data/lc4-research/status.json','legacy research','started_at','excluded'],
 ['data/lc4-research/latest.json','legacy research','asof','excluded']
];
const get=(v,key)=>key?key.split('.').reduce((o,k)=>k==='-1'&&Array.isArray(o)?o.at(-1):o?.[k],v):null;
const day=s=>typeof s==='string'&&/^\d{4}-\d\d-\d\d$/.test(s)&&Number.isFinite(Date.parse(s))&&new Date(s).toISOString().slice(0,10)===s;
function validDigest(v){
 const {content_sha256,...body}=v;
 const canonical=x=>Array.isArray(x)?x.map(canonical):x&&typeof x==='object'?Object.fromEntries(Object.keys(x).sort().map(k=>[k,canonical(x[k])])):x;
 return crypto.createHash('sha256').update(JSON.stringify(canonical(body))).digest('hex')===content_sha256;
}
function check(kind,v,source,id,status){
 switch(kind){
 case 'final':return v.core_score_version==='FINAL_CORE_WEIGHT_V1'&&v.snapshots.at(-1).finalized===true&&v.snapshots.at(-1).snapshot_type==='FINALIZED_CLOSE';
 case 'live':return v.snapshots.at(-1).snapshot_type==='INTRADAY_CORE';
 case 'observation':return v.official_final===false&&v.production_eligible===false&&v.schema==='HS_INDIVIDUAL_C4_CLOSE_OBSERVATIONS_V1';
 case 'daily':return validDigest(v)&&v.schema_version===1&&v.price_type==='RAW_UNADJUSTED'&&Object.keys(v.symbols).length===6;
 case 'ohlcv':return validDigest(v)&&validDigest(status)&&status.symbols[id].latest_verified_date===v.requested_end&&status.symbols[id].status==='CURRENT'&&v.price.at(-1).date===v.requested_end&&v.symbol===id&&v.verified===true&&v.price_type==='RAW_UNADJUSTED'&&v.provider===source&&v.content_sha256===status?.symbols?.[id]?.archive_sha256&&v.requested_end===status.expected_completed_bar;
 case 'quotes':return true; // separate venue dates checked by inspect
 case 'names':return v.schema==='HS_PERSONAL_NAMES_V1'&&Array.isArray(v.items);
 case 'index':case 'tmf':return v.validation==='VERIFIED'&&v.source===source&&v.schema===(kind==='index'?'HS_HOME_TAIEX_V1':'HS_HOME_TMF_V1');
 case 'margin':return v.schema==='HS_OFFICIAL_MARGIN_BALANCE_V1';
 case 'future':return Number.isSafeInteger(v.foreign_tx?.net);
 case 'cnn':return v.source===source&&Number.isFinite(v.score)&&v.score>=0&&v.score<=100;
 default:return null;
 }
}
function inventory(){
 const git=(...args)=>cp.execFileSync('git',args,{cwd:root,encoding:'utf8'}).trim();
 const commit=git('rev-parse','HEAD');
 const rows=[];let status;
 for(const [name,source,key,kind,id] of paths){
   const row={path:name,sourceContract:source,dateField:key||null,rights:kind==='excluded'?'EXCLUDED':'HOLD',publish:false};
   rows.push(row);
   try{
     const file=path.join(root,name);
     if(fs.realpathSync(file)!==file)throw Error();
     if(git('hash-object','--',name)!==git('rev-parse',commit+':'+name))throw Error();
     const bytes=fs.readFileSync(file);
     row.sha256=crypto.createHash('sha256').update(bytes).digest('hex');
     const v=JSON.parse(bytes);
     if(kind==='daily')status=v;
     if(kind==='final')row.observedProvider=v.snapshots.at(-1)?.source?.provider??null;
     if(kind==='live'){
       const source=v.snapshots.at(-1)?.source;
       row.archiveProvider=source?.provider??null;
       const names=['0050','00662','00757','00830','00935'].map(s=>source?.quote_sources?.[s]);
       if(!names.every(s=>['MIS_Z','MIS_PZ','FUGLE_LAST_TRADE'].includes(s)))throw Error('SOURCE_UNVERIFIED');
       row.observedProvider=names.includes('FUGLE_LAST_TRADE')?'TWSE_MIS+FUGLE':'TWSE_MIS';
       row.tradeFields=[...new Set(names)].sort();
     }
     if(kind==='ohlcv')row.observedProvider=v.provider;
     if(['index','tmf','cnn'].includes(kind))row.observedProvider=v.source;
     if(kind==='observation')row.observedProvider=new URL(v.sessions.at(-1).source).hostname;
     const d=get(v,key);
     row.asOf=kind==='quotes'?{TWSE:d?.TWSE??null,TPEx:d?.TPEx??null}:typeof d==='string'&&/^\d{4}-\d\d-\d\d(?:T|$)/.test(d)?d:null;
     const valid=kind==='quotes'?day(d?.TWSE)&&day(d?.TPEx):day(row.asOf?.slice(0,10));
     const ok=check(kind,v,source,id,status);
     row.structural=ok===false?'INVALID':ok===null||!valid?'UNVERIFIED':'SHAPE_ONLY';
   }catch{row.structural='MISSING_OR_INVALID'}
 }
 return {commit,rows,
  excluded:['research/**','backtest/**','credentials','local portfolios','synthetic fixtures'],
  external:['Railway LIVE','data/00631l-open-close:index.json'],approvedForPublication:[],release:'HOLD'};
}
if(require.main===module)console.log(JSON.stringify(inventory(),null,2));
module.exports={inventory};
