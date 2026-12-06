// Prueba de la copia de seguridad con servicios de Google simulados: node pruebas/copia-seguridad.mock.cjs copia-seguridad/Codigo.gs
const fs = require('fs');
const src = fs.readFileSync(process.argv[2], 'utf8');
const sheets = {};
function mkSheet(n){const rows=[];return {name:n,rows,appendRow:r=>rows.push(r),getLastRow:()=>rows.length,getRange:(r,c,nr,nc)=>({setFontWeight(){return this},setBackground(){return this},setFontColor(){return this},setValue(v){rows[r-1]=[v]},getDisplayValues:()=>rows.slice(r-1,r-1+nr).map(x=>[x[0]]),setValues:v=>{v.forEach((x,i)=>rows[r-1+i]=x)}}),setFrozenRows(){},setName(x){this.name=x}};}
const ss={getSheets:()=>[sheets.first||(sheets.first=mkSheet('Hoja1'))],getSheetByName:n=>sheets[n],insertSheet:n=>(sheets[n]=mkSheet(n)),setSpreadsheetTimeZone(){},getId:()=>'ID',getUrl:()=>'url'};
const props={};
const docs={usuarios:[{name:'p/usuarios/u1',fields:{nombre:{stringValue:'Ana'},dni:{stringValue:'1X'},equipo:{stringValue:'obra'}}}]};
const ctx = {
  SpreadsheetApp:{create:()=>ss,openById:()=>ss},
  PropertiesService:{getScriptProperties:()=>({getProperty:k=>props[k],setProperty:(k,v)=>props[k]=v})},
  ScriptApp:{getOAuthToken:()=>'tok',getProjectTriggers:()=>[],newTrigger:()=>({timeBased:()=>({everyDays:()=>({atHour:()=>({inTimezone:()=>({create(){}})})})})})},
  UrlFetchApp:{fetch:(url,o)=>({getResponseCode:()=>200,getContentText:()=>{
    if(url.includes(':runQuery')){const col=JSON.parse(o.payload).structuredQuery.from[0].collectionId;
      if(col==='fichajes')return JSON.stringify([{document:{name:'x/2026-12-07_entrada',fields:{tipo:{stringValue:'entrada'},ts:{timestampValue:'2026-12-07T08:01:00Z'},geo:{mapValue:{fields:{lat:{doubleValue:40.4},lng:{doubleValue:-3.7},precision:{integerValue:'12'}}}},fecha:{stringValue:'2026-12-07'}}}},{readTime:'x'}]);
      return '[{"readTime":"x"}]';}
    return JSON.stringify({documents:docs.usuarios});}})},
  Utilities:{formatDate:(d,tz,f)=>{const p=new Intl.DateTimeFormat('en-CA',{timeZone:tz,year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).formatToParts(d).reduce((a,x)=>(a[x.type]=x.value,a),{});return f.replace('yyyy',p.year).replace('MM',p.month).replace('dd',p.day).replace('HH',p.hour).replace('mm',p.minute);}},
  Logger:{log:console.log},
};
const fn = new Function(...Object.keys(ctx), src + '; copiarRango("2026-12-07","2026-12-07"); copiarRango("2026-12-07","2026-12-07"); return null;');
fn(...Object.values(ctx));
for (const [n,s] of Object.entries(sheets)) console.log(n, JSON.stringify(s.rows));
