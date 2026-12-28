(() => {
'use strict';
if(window.__gmLotesPlusInstalled)return;
function install(){
 if(window.__gmLotesPlusInstalled||!window.GranjaModular||!window.GM4)return;
 window.__gmLotesPlusInstalled=true;
 const GM=window.GranjaModular,S=GM.Services,st=GM.state,C=window.GranjaCloud,$=id=>document.getElementById(id);
 const esc=v=>GM.escapeHtml(String(v??'')),arg=v=>'&quot;'+JSON.stringify(String(v??'')).slice(1,-1).replace(/&/g,'\\u0026').replace(/</g,'\\u003c').replace(/>/g,'\\u003e').replace(/\"/g,'&quot;').replace(/\u2028/g,'\\u2028').replace(/\u2029/g,'\\u2029')+'&quot;';
 const n=v=>{if(v===null||v===undefined||v===''||String(v).trim()==='')return null;const x=Number(v);return Number.isFinite(x)?x:null;};
 const fmt=(v,d=1)=>v===null||v===undefined||!Number.isFinite(v)?'—':Number(v).toLocaleString('pt-BR',{maximumFractionDigits:d});
 const brl=v=>v===null||v===undefined||!Number.isFinite(v)?'—':GM.formatBRL(v);
 const iso=d=>d instanceof Date&&Number.isFinite(d.getTime())?d.getFullYear()+'-'+String(d.getMonth()+1).padStart(2,'0')+'-'+String(d.getDate()).padStart(2,'0'):'';
 const dt=v=>{if(!v)return null;if(v instanceof Date)return Number.isFinite(v.getTime())?new Date(v.getFullYear(),v.getMonth(),v.getDate()):null;if(v.toDate)return dt(v.toDate());if(v.toMillis)return dt(new Date(v.toMillis()));if(typeof v==='number')return dt(new Date(v));let s=String(v),a=s.match(/^(\d{4})-(\d{2})-(\d{2})/),b=s.match(/^(\d{2})\/(\d{2})\/(\d{4})$/);if(a)return new Date(+a[1],+a[2]-1,+a[3]);if(b)return new Date(+b[3],+b[2]-1,+b[1]);let t=Date.parse(s);return Number.isFinite(t)?dt(new Date(t)):null;};
 const days=(a,b)=>a&&b?Math.round((new Date(b.getFullYear(),b.getMonth(),b.getDate())-new Date(a.getFullYear(),a.getMonth(),a.getDate()))/86400000):null;
 const dateLabel=v=>dt(v)?.toLocaleDateString('pt-BR')||'—',norm=v=>String(v||'').trim().toLocaleLowerCase('pt-BR');
 const id=f=>String(f?.id??''),closed=f=>['closed','encerrado'].includes(String(f?.status||'').toLowerCase()),active=f=>!closed(f);
 const profile=f=>String(f?.perfil||st.profile||'poedeiras').toLowerCase()==='corte'?'corte':'poedeiras';
 const canManageFlockData=()=>st.isAdmin===true||st.isFarmOwner===true||st.member?.role==='operator';
 const canRecoverFlock=()=>st.isAdmin===true||st.isFarmOwner===true;
 const canDeleteClosedFlock=()=>st.isAdmin===true||st.isFarmOwner===true;
 const canDeleteActiveFlock=()=>canManageFlockData()&&(st.isAdmin===true||st.isFarmOwner===true||st.member?.canViewFinancials===true);
 const financeAllowed=()=>st.isAdmin===true||st.isFarmOwner===true||st.member?.canViewFinancials===true;
 const millis=v=>{if(!v)return 0;if(v instanceof Date)return v.getTime();if(typeof v.toMillis==='function')return v.toMillis();let x=Date.parse(v);return Number.isFinite(x)?x:0;};
 const recId=r=>r&&(r.flockId||r.loteId||r.lote_id||r.flock_id),records=f=>{
  const cycle=String(f?.cycleId||1),started=millis(f?.cycleStartedAt);
  return (st.registros||[]).filter(r=>{
   if(String(recId(r)??'')!==id(f)||r.recordLock===true)return false;
   if(r.cycleId!==undefined&&r.cycleId!==null)return String(r.cycleId)===cycle;
   return !started||millis(r.createdAt)>=started;
  });
 };
 const entry=f=>dt(f?.dataAlojamento||f?.entrada||f?.startDate),arrival=f=>Math.max(1,Math.floor(n(f?.idadeNaChegadaDias??f?.idadeChegadaDias??f?.idadeInicialDias)??1));
 const age=f=>{let a=entry(f);if(!a)return null;let b=closed(f)?(dt(f.dataEncerramento||f.closedAt)||new Date()):new Date();return Math.max(1,days(a,b)+arrival(f));};
 const phase=(p,d)=>d===null?'Idade não informada':p==='poedeiras'?(d<=42?'Cria':d<=125?'Recria':d<=146?'Pré-postura':d<=504?'Postura':'Pós-pico / descarte'):(d<=7?'Pré-inicial':d<=21?'Inicial':d<=35?'Crescimento':'Terminação / abate');
 const egg=r=>{let x=n(r.ovosColetados);if(x!==null&&x>=0)return x;let a=['ovosBons','ovosQuebrados','ovosSujos'].map(k=>n(r[k]));return a.every(v=>v===null)?null:a.reduce((s,v)=>s+(v===null?0:Math.max(0,v)),0);};
 const rdate=r=>dt(r.data||r.date||r.createdAt);
 const sumKeys=(rows,keys)=>rows.reduce((s,r)=>s+keys.reduce((a,k)=>a+Math.max(0,n(r[k])??0),0),0);
 const ui=st.loteUI||(st.loteUI={tab:'ativos',query:'',profile:st.profile||'todos',editId:null,modalId:null});
 let loteCharts=[];
 let activeSubmitOperation=null,activeSubmitForm=null,activeSubmitFlockId=null,activeSubmitProfile=null,previousFarmProfile=null;
 const clearSubmitContext=()=>{
  if(activeSubmitProfile!==null)st.profile=previousFarmProfile;
  activeSubmitOperation=null;activeSubmitForm=null;activeSubmitFlockId=null;activeSubmitProfile=null;previousFarmProfile=null;
 };
 const rawDataInsert=S.DataService.insert.bind(S.DataService);
 S.DataService.insert=async function(table,data){
  let enriched=data;
  if(table==='records'){
   enriched=Object.assign({},data||{});
   if(activeSubmitOperation&&!enriched.idempotencyKey)enriched.idempotencyKey=activeSubmitOperation;
   if(activeSubmitFlockId&&!recId(enriched)){
    enriched.flockId=activeSubmitFlockId;
    const f=getLot(activeSubmitFlockId),lotProfile=f?profile(f):activeSubmitProfile;
    if(lotProfile&&enriched.tipo==='manejo'){
     const quantity=lotProfile==='poedeiras'?(n(enriched.ovosColetados)??n(enriched.pesoMedioKg)):(n(enriched.pesoMedioKg)??n(enriched.ovosColetados));
     enriched.cycleId=f?.cycleId||1;
     if(lotProfile==='poedeiras'){
      enriched.ovosColetados=quantity;
      enriched.pesoMedioKg=null;
      if(quantity!==null)enriched.titulo='Coleta diária - '+fmt(quantity,0)+' ovos coletados';
     }else{
      enriched.ovosColetados=null;
      enriched.pesoMedioKg=quantity;
      if(quantity!==null)enriched.titulo='Pesagem amostral - '+fmt(quantity,2)+' kg médio';
     }
    }
   }
  }
  const promise=rawDataInsert(table,enriched);
  const submittedForm=activeSubmitForm;
  if(table==='records'&&activeSubmitOperation){
   clearSubmitContext();
   promise.then(()=>{if(submittedForm)delete submittedForm.dataset.gmOperationId;},()=>{});
  }
  return promise;
 };
 document.addEventListener('submit',event=>{
  const form=event.target;
  if(!form||form.tagName!=='FORM')return;
  const lotSelect=form.querySelector('select[data-gm-lot-select="true"]');
  activeSubmitOperation=operationId(form);activeSubmitForm=form;
  activeSubmitFlockId=lotSelect&&lotSelect.value?String(lotSelect.value):null;
  if(activeSubmitFlockId){
   const f=getLot(activeSubmitFlockId);
   activeSubmitProfile=f?profile(f):(st.lotePrefillProfile||null);
   previousFarmProfile=st.profile;
   if(activeSubmitProfile)st.profile=activeSubmitProfile;
  }
  if(lotSelect){st.lotePrefillId=null;st.lotePrefillProfile=null;}
 },true);
 document.addEventListener('submit',event=>{
  const form=event.target;
  if(!form||form.tagName!=='FORM')return;
  queueMicrotask(()=>{if(activeSubmitOperation)clearSubmitContext();});
 },false);
 const busyForms=new WeakSet();
 const operationId=form=>{if(!form.dataset.gmOperationId){const seed=globalThis.crypto?.randomUUID?.()||('gm'+Date.now().toString(36)+Math.random().toString(36).slice(2));form.dataset.gmOperationId=String(seed).replace(/[^A-Za-z0-9_-]/g,'').slice(0,80);}return form.dataset.gmOperationId;};
 const guardForm=fn=>async function(...args){const form=args.find(x=>x&&x.elements&&typeof x.querySelectorAll==='function');if(!form)return fn.apply(this,args);if(busyForms.has(form))return;busyForms.add(form);const buttons=[...form.querySelectorAll('button[type="submit"],button:not([type])')];buttons.forEach(button=>{button.disabled=true;});try{return await fn.apply(this,args);}finally{busyForms.delete(form);buttons.forEach(button=>{button.disabled=false;});}};
 function calc(f){
  const rs=records(f),p=profile(f),initial=n(f.qtdInicialAlojada??f.avesIniciais??f.initialBirds),deaths=sumKeys(rs,['mortalidade','mortalidadeAves']),discard=sumKeys(rs,['avesDescartadas','qtdAvesDescartadas','descarteAves']),soldBirds=sumKeys(rs,['avesVendidas','qtdAvesVendidas','quantidadeAvesVendidas']);
  const live=initial!==null?Math.max(0,initial-deaths-discard-soldBirds):null,viability=initial>0&&live!==null?live/initial*100:null,mortalityPct=initial>0?Math.min(100,deaths/initial*100):null,ageDays=age(f),ageWeeks=ageDays===null?null:ageDays/7,stage=phase(p,ageDays);
  const area=n(f.areaGalpaoM2??f.areaM2),density=area>0&&live!==null?live/area:null,eggsBy=new Map(),feedBy=new Map(),daily=new Map(),lossByDate=new Map(),weights=[];let eggs=0,eggRecords=0,broken=0,feedKg=0,feedRecords=0,outputKg=0;
  rs.forEach(r=>{let d=rdate(r),key=d?iso(d):'',e=egg(r);const deathsForDay=['mortalidade','mortalidadeAves'].reduce((sum,k)=>sum+Math.max(0,n(r[k])||0),0),discardForDay=['avesDescartadas','qtdAvesDescartadas','descarteAves'].reduce((sum,k)=>sum+Math.max(0,n(r[k])||0),0);if(key){const loss=lossByDate.get(key)||{date:d,deaths:0,discard:0};loss.deaths+=deathsForDay;loss.discard+=discardForDay;lossByDate.set(key,loss);const day=daily.get(key)||{date:d,feed:null,deaths:0};day.deaths+=deathsForDay;daily.set(key,day);}if(e!==null&&e>=0){eggs+=e;eggRecords++;if(key){let x=eggsBy.get(key)||{date:d,eggs:0};x.eggs+=e;eggsBy.set(key,x);broken+=Math.max(0,n(r.ovosQuebrados)||0);}}
   let feed=n(r.racaoKg);if(feed!==null&&feed>=0){feedKg+=feed;feedRecords++;if(key){let x=feedBy.get(key)||{date:d,kg:0};x.kg+=feed;feedBy.set(key,x);let day=daily.get(key)||{date:d,feed:null,deaths:0};day.feed=(day.feed||0)+feed;daily.set(key,day);}}
   let w=n(r.pesoMedioG)??(n(r.pesoMedioKg)!==null?n(r.pesoMedioKg)*1000:null);if(w>0&&d)weights.push({date:d,grams:w,birds:n(r.avesAvaliadas)??live??initial,uniformity:n(r.uniformidadePct)});
   let kg=n(r.pesoProduzidoKg);if(kg!==null&&kg>=0)outputKg+=kg;
  });
  const lossRows=[...lossByDate.values()].sort((a,b)=>a.date-b.date),currentBirdCount=live!==null?live:n(f.avesAtuais??f.qtdAvesAtuais);
  const lossesBetween=(afterDate,throughDate)=>lossRows.filter(x=>(!afterDate||x.date>afterDate)&&(!throughDate||x.date<=throughDate)).reduce((sum,x)=>sum+x.deaths+x.discard,0);
  const birdsOnDate=date=>initial!==null?Math.max(0,initial-lossesBetween(null,date)):currentBirdCount!==null?Math.max(0,currentBirdCount+lossesBetween(date,null)):null;
  const eRows=[...eggsBy.values()].sort((a,b)=>a.date-b.date);eRows.forEach(row=>{row.live=birdsOnDate(row.date);});
  const fRows=[...feedBy.values()].sort((a,b)=>a.date-b.date),last=eRows[eRows.length-1]||null,cut=new Date();cut.setDate(cut.getDate()-6);
  const recent=eRows.filter(x=>x.date>=new Date(cut.getFullYear(),cut.getMonth(),cut.getDate())),dailyPostures=recent.map(x=>x.live>0?x.eggs/x.live*100:null).filter(x=>x!==null);
  const posture=last&&last.live>0?last.eggs/last.live*100:null,posture7=dailyPostures.length?dailyPostures.reduce((sum,value)=>sum+value,0)/dailyPostures.length:null;
  const trays=eggRecords?eggs/30:null,eggsPerBird=eggRecords&&initial>0?eggs/initial:null,brokenPct=eggs>0?broken/eggs*100:null,feedAvg=feedRecords&&live>0&&fRows.length?feedKg*1000/(live*fRows.length):null,kgDozen=feedKg>0&&eggs>0?feedKg/(eggs/12):null;
  weights.sort((a,b)=>a.date-b.date);const latest=weights[weights.length-1]||null,prior=weights.length>1?weights[weights.length-2]:null,initialWeight=n(f.pesoMedioInicialG);let baseDate=null,baseWeight=null,baseBirds=null,gpd=null;
  if(latest&&prior){let d=days(prior.date,latest.date);if(d>0){baseDate=prior.date;baseWeight=prior.grams;baseBirds=prior.birds;gpd=(latest.grams-prior.grams)/d;}}
  else if(latest&&initialWeight>0){let start=entry(f),d=start?days(start,latest.date):null;if(d>0){baseDate=start;baseWeight=initialWeight;baseBirds=initial??live;gpd=(latest.grams-initialWeight)/d;}}
  let feedBetween=0;if(baseDate&&latest)rs.forEach(r=>{let d=rdate(r),v=n(r.racaoKg);if(d&&d>baseDate&&d<=latest.date&&v!==null&&v>=0)feedBetween+=v;});
  const birdsEval=latest?Math.min(latest.birds||live||0,baseBirds||latest.birds||0):0,gainKg=latest&&baseWeight!==null&&birdsEval>0?(latest.grams-baseWeight)*birdsEval/1000:null;
  const ca=gainKg>0&&feedBetween>0?feedBetween/gainKg:null,avgKg=latest?latest.grams/1000:null,uniformity=latest?latest.uniformity:null,iep=viability!==null&&avgKg!==null&&ageDays>0&&ca>0?(viability*avgKg/(ageDays*ca))*100:null;
  const canFin=financeAllowed();let expenses=null,sales=null,acquisition=null,totalCost=null,balance=null,unitCost=null,financeHasData=false;
  if(canFin){let rows=rs.filter(r=>r.tipo==='despesa'||r.tipo==='venda');expenses=rows.filter(r=>r.tipo==='despesa').reduce((s,r)=>s+Math.abs(n(r.valor)||0),0);sales=rows.filter(r=>r.tipo==='venda').reduce((s,r)=>s+Math.max(0,n(r.valor)||0),0);acquisition=n(f.custoAquisicao);totalCost=expenses+(acquisition!==null?acquisition:0);balance=sales-totalCost;financeHasData=rows.some(r=>n(r.valor)!==null)||acquisition!==null;if(totalCost>0&&p==='poedeiras'&&eggs>0)unitCost=totalCost/(eggs/12);if(totalCost>0&&p==='corte'&&avgKg>0&&live>0)unitCost=totalCost/(avgKg*live);}
  let milestone=null;if(ageDays!==null){if(p==='poedeiras')milestone=[[42,'recria'],[126,'pré-postura (18 semanas)'],[147,'início de postura (21 semanas)'],[504,'72 semanas']].find(x=>ageDays<x[0])||null;else{let meta=n(f.metaEncerramentoValor);let target=meta>0?Math.round(f.metaEncerramentoUnidade==='semanas'?meta*7:meta):null;milestone=target?(target>ageDays?[target,'meta de abate cadastrada']:null):([[7,'fim da fase pré-inicial'],[21,'fim da fase inicial'],[35,'fim do crescimento']].find(x=>ageDays<x[0])||null);}}
  let week=Math.ceil((ageDays||1)/7),lighting=p!=='poedeiras'?null:week<=1?22:week===2?20:week===3?18:week===4?16:week===5?14:week<=15?12:week===16?13:week===17?13.5:week===18?14:week===19?14.5:week===20?15:week===21?15.5:16;
  return {flock:f,rows:rs,profile:p,initial,deaths,discard,soldBirds,live,viability,mortalityPct,ageDays,ageWeeks,stage,area,density,eggs,eggRecords,trays,eggsPerBird,brokenPct,feedKg,feedRecords,feedAvg,kgDozen,posture,posture7,eggsBy:eRows,feedBy:fRows,weights,latest,prior,gpd,ca,uniformity,avgKg,iep,outputKg,expenses,sales,acquisition,totalCost,balance,unitCost,canFin,financeHasData,milestone,lighting,daily:[...daily.values()].sort((a,b)=>a.date-b.date)};
 }
 const kpi=(l,v,h)=>'<div class="rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-night-900 p-3"><p class="text-[10px] font-bold uppercase text-slate-500">'+esc(l)+'</p><p class="mt-1 text-lg font-extrabold">'+v+'</p>'+(h?'<p class="mt-1 text-[10px] text-slate-500">'+esc(h)+'</p>':'')+'</div>';
 const badge=s=>'<span class="inline-flex rounded-full border border-slate-300 dark:border-slate-600 px-2 py-1 text-[10px] font-extrabold">'+esc(s)+'</span>';
 function voidFor(g){let key=norm(g),today=dt(new Date());if(!key)return null;let a=(st.closedFlocks||[]).filter(f=>closed(f)&&norm(f.galpao||f.setor)===key).map(f=>({f,d:dt(f.dataLiberacaoGalpao)})).filter(x=>x.d&&today&&x.d>=today).sort((a,b)=>a.d-b.d);return a.length?{f:a[0].f,d:a[0].d,left:days(today,a[0].d)}:null;}
 function voidNotices(){let today=dt(new Date());return (st.closedFlocks||[]).filter(f=>closed(f)&&f.dataLiberacaoGalpao).map(f=>({f,d:dt(f.dataLiberacaoGalpao)})).filter(x=>x.d&&today&&x.d>=today&&String(x.f.galpao||x.f.setor||'').trim()).map(x=>'<div class="rounded-xl border border-amber-400/40 bg-amber-500/10 p-3 text-xs"><strong>'+esc(x.f.galpao||x.f.setor)+' · vazio sanitário</strong><p class="mt-1">Liberação '+(days(today,x.d)>0?'em '+days(today,x.d)+' dia(s)':'prevista para hoje')+' · '+dateLabel(x.d)+'</p></div>').join('');}
 function form(f){if(!canManageFlockData())return '';let editing=!!f,p=profile(f||{}),start=entry(f||{}),initial=n(f&&(f.qtdInicialAlojada??f.avesIniciais)),linkedCount=editing?(st.registros||[]).filter(r=>String(recId(r)||'')===id(f)&&r.recordLock!==true).length:0,profileLocked=editing&&(linkedCount>0||!financeAllowed()),barnValue=f&&(f.galpao||f.setor)||'',v=x=>esc(x??'');return '<section class="rounded-2xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-night-800 p-4 sm:p-5"><div class="mb-3 flex items-center justify-between"><div><h3 class="text-sm font-bold">'+(editing?'Editar lote':'Novo lote')+'</h3><p class="mt-1 text-xs text-slate-500">Essenciais primeiro; dados técnicos opcionais.</p></div>'+(editing?'<button type="button" onclick="gmLotCancel()" class="rounded-lg border px-3 py-2 text-xs">Cancelar</button>':'')+'</div><form class="space-y-3" onsubmit="event.preventDefault();gmLotSave(this,'+(editing?arg(f.id):"''")+')"><div class="grid grid-cols-1 gap-3 sm:grid-cols-2">'
  +'<label class="text-xs font-bold">Nome / código<input name="nome" required maxlength="100" value="'+v(f&&(f.nome||f.codigo))+'" class="mt-1 w-full rounded-xl border bg-slate-50 dark:bg-night-900 p-2.5 text-sm"></label><label class="text-xs font-bold">Perfil<select name="perfil" '+(profileLocked?'disabled ':'')+'class="mt-1 w-full rounded-xl border bg-slate-50 dark:bg-night-900 p-2.5 text-sm"><option value="poedeiras"'+(p==='poedeiras'?' selected':'')+'>Poedeiras</option><option value="corte"'+(p==='corte'?' selected':'')+'>Corte</option></select>'+(profileLocked?'<span class="mt-1 block text-[10px] font-normal text-amber-700">Perfil bloqueado porque há registros vinculados'+(linkedCount?' ('+linkedCount+' visíveis)':' ou o histórico completo não pode ser verificado neste acesso')+'.</span>':'')+'</label>'
  +'<label class="text-xs font-bold">Galpão / setor<input name="galpao"'+(editing?'':' required')+' maxlength="100" value="'+v(barnValue)+'" class="mt-1 w-full rounded-xl border bg-slate-50 dark:bg-night-900 p-2.5 text-sm"><span class="mt-1 block text-[10px] font-normal text-slate-500">'+(editing&&!barnValue?'Lote legado sem galpão: os dados existentes podem ser editados sem atribuição retroativa.':'Obrigatório para novos lotes e para controlar o vazio sanitário.')+'</span></label><label class="text-xs font-bold">Linhagem<input name="linhagem" list="gm-lot-lineages" maxlength="100" value="'+v(f&&f.linhagem)+'" class="mt-1 w-full rounded-xl border bg-slate-50 dark:bg-night-900 p-2.5 text-sm"><datalist id="gm-lot-lineages"><option>Embrapa 051</option><option>Hy-Line Brown</option><option>Lohmann</option><option>Isa Brown</option><option>Cobb 500</option><option>Ross 308</option><option>Caipira</option></datalist></label>'
  +'<label class="text-xs font-bold">Data de alojamento<input name="entrada" type="date" required value="'+v(iso(start)||iso(new Date()))+'" class="mt-1 w-full rounded-xl border bg-slate-50 dark:bg-night-900 p-2.5 text-sm"></label><label class="text-xs font-bold">Idade na chegada (dias)<input name="idade" type="number" min="1" step="1" required value="'+(f?arrival(f):1)+'" class="mt-1 w-full rounded-xl border bg-slate-50 dark:bg-night-900 p-2.5 text-sm"></label>'
  +'<label class="text-xs font-bold sm:col-span-2">Quantidade inicial alojada<input name="aves" type="number" min="1" step="1" required value="'+v(initial)+'" class="mt-1 w-full rounded-xl border bg-slate-50 dark:bg-night-900 p-2.5 text-sm"></label></div><details class="rounded-xl border p-3"><summary class="cursor-pointer text-xs font-bold">Dados técnicos do lote (opcional)</summary><div class="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2">'
  +'<label class="text-xs font-bold">Área (m²)<input name="area" type="number" min="0" step="0.1" value="'+v(f&&(f.areaGalpaoM2??f.areaM2))+'" class="mt-1 w-full rounded-xl border bg-slate-50 dark:bg-night-900 p-2.5 text-sm"></label>'+(financeAllowed()&&!editing?'<label class="text-xs font-bold">Custo inicial (R$)<input name="custo" type="number" min="0" step="0.01" class="mt-1 w-full rounded-xl border bg-slate-50 dark:bg-night-900 p-2.5 text-sm"><span class="mt-1 block text-[10px] font-normal text-slate-500">Será salvo como despesa financeira protegida.</span></label>':financeAllowed()&&editing?'<p class="text-[10px] text-slate-500 sm:col-span-2">O custo de aquisição é um lançamento financeiro vinculado ao lote; ajuste-o na tela Financeiro.</p>':'')
  +'<label class="text-xs font-bold">Peso médio inicial (g)<input name="peso" type="number" min="0" step="0.1" value="'+v(f&&f.pesoMedioInicialG)+'" class="mt-1 w-full rounded-xl border bg-slate-50 dark:bg-night-900 p-2.5 text-sm"></label><label class="text-xs font-bold">Fornecedor / incubatório<input name="fornecedor" maxlength="120" value="'+v(f&&f.fornecedor)+'" class="mt-1 w-full rounded-xl border bg-slate-50 dark:bg-night-900 p-2.5 text-sm"></label>'
  +'<div class="grid grid-cols-2 gap-2"><label class="text-xs font-bold">Meta encerramento<input name="meta" type="number" min="1" step="1" value="'+v(f&&f.metaEncerramentoValor)+'" class="mt-1 w-full rounded-xl border bg-slate-50 dark:bg-night-900 p-2.5 text-sm"></label><label class="text-xs font-bold">Unidade<select name="metaUnidade" class="mt-1 w-full rounded-xl border bg-slate-50 dark:bg-night-900 p-2.5 text-sm"><option value="dias">Dias</option><option value="semanas"'+(f&&f.metaEncerramentoUnidade==='semanas'?' selected':'')+'>Semanas</option></select></label></div><label class="text-xs font-bold sm:col-span-2">Observações<textarea name="obs" rows="2" maxlength="1000" class="mt-1 w-full rounded-xl border bg-slate-50 dark:bg-night-900 p-2.5 text-sm">'+v(f&&f.observacoes)+'</textarea></label></div></details><button class="rounded-xl bg-agro-600 px-5 py-3 text-sm font-bold text-white">'+(editing?'Salvar alterações':'Cadastrar lote')+'</button></form></section>';}
 function card(f,isClosed){let m=calc(f),search=norm([f.nome,f.codigo,f.galpao,f.setor,f.linhagem].join(' ')),v=!isClosed?voidFor(f.galpao||f.setor):null,recovery=['closing','deleting'].includes(String(f.lifecycleStatus||'').toLowerCase());
 let k=m.profile==='poedeiras'?kpi('Postura atual',m.posture===null?'—':fmt(m.posture,1)+'%','último dia')+kpi('Média 7 dias',m.posture7===null?'—':fmt(m.posture7,1)+'%','dias lançados'):kpi('Peso médio',m.avgKg===null?'—':fmt(m.avgKg,3)+' kg','última pesagem')+kpi('GPD',m.gpd===null?'—':fmt(m.gpd,1)+' g/dia','entre pesagens');
 return '<article class="gm-ui-card rounded-2xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-night-800 p-4 space-y-3" data-lot-card data-search="'+esc(search)+'" data-profile="'+m.profile+'" data-tab="'+(isClosed?'encerrados':'ativos')+'"><div class="flex flex-wrap justify-between gap-3"><div class="min-w-0">'+badge(m.stage)+'<span class="ml-2 text-[10px] text-slate-500">'+(isClosed?'Encerrado':'Ativo')+'</span><h3 class="mt-2 font-extrabold">'+esc(f.nome||f.codigo||'Lote')+'</h3><p class="mt-1 text-xs text-slate-500">'+esc(f.galpao||f.setor||'Galpão não informado')+' · '+esc(f.linhagem||'Linhagem não informada')+'</p><p class="mt-1 text-[11px] text-slate-500">'+(m.ageDays===null?'Idade —':fmt(m.ageWeeks,1)+' sem. · '+m.ageDays+' dias')+'</p></div><div class="text-right"><p class="text-xl font-extrabold">'+(m.live===null?'—':fmt(m.live,0))+'</p><p class="text-[10px] text-slate-500">aves vivas</p><p class="mt-1 text-xs font-bold">'+(m.viability===null?'—':fmt(m.viability,1)+'%')+'</p><p class="text-[10px] text-slate-500">viabilidade</p></div></div><div class="grid grid-cols-2 gap-2">'+k+'</div>'+(v?'<p class="rounded-lg border border-amber-400/40 bg-amber-500/10 p-2 text-[11px]">Vazio sanitário: '+v.left+' dia(s), até '+dateLabel(v.d)+'.</p>':'')+(m.financeHasData?'<p class="text-xs font-bold">Resultado líquido: '+brl(m.balance)+'</p>':'')+(recovery&&canRecoverFlock()?'<div class="rounded-xl border border-amber-500/50 bg-amber-500/10 p-3 text-xs"><strong>Operação interrompida ('+esc(f.lifecycleStatus)+').</strong><p class="mt-1">Confirme o estado real antes de retomar o lote.</p><button onclick="gmLotRecover('+arg(f.id)+')" class="mt-2 rounded-lg border border-amber-600 px-3 py-2 font-bold">Destravar / Retomar lote</button></div>':'')+(m.rows.length?'':'<p class="rounded-lg border border-dashed p-3 text-xs text-slate-500">Sem lançamentos vinculados; faça o primeiro registro para iniciar indicadores.</p>')+'<div class="flex flex-wrap gap-2">'+(!isClosed?'<button onclick="gmLotRegister('+arg(f.id)+')" class="rounded-lg bg-agro-600 px-3 py-2 text-xs font-bold text-white">+ Registrar hoje</button>':'')+'<button onclick="gmLotOpen('+arg(f.id)+')" class="rounded-lg border px-3 py-2 text-xs font-bold">Raio-X do Lote</button>'+(canManageFlockData()&&!isClosed?'<button onclick="gmLotEdit('+arg(f.id)+')" class="rounded-lg border px-3 py-2 text-xs font-bold">Editar</button>':'')+(canManageFlockData()&&isClosed?'<button onclick="gmLotReopen('+arg(f.id)+')" class="rounded-lg border px-3 py-2 text-xs font-bold">Reabrir lote</button>':'')+(canManageFlockData()?'<button onclick="GM4.publishTrace('+arg(f.id)+')" class="rounded-lg border px-3 py-2 text-xs font-bold">Publicar QR</button>':'')+(f.traceCode?'<button onclick="GM4.previewTrace('+arg(f.traceCode)+')" class="rounded-lg border px-3 py-2 text-xs font-bold">Prévia QR</button>':'')+(canManageFlockData()&&(isClosed?canDeleteClosedFlock():canDeleteActiveFlock())?'<button onclick="gmLotDelete('+arg(f.id)+','+(isClosed?'true':'false')+')" class="rounded-lg border border-red-300 px-3 py-2 text-xs text-red-600">Excluir</button>':'')+"</div></article>";
 }
 function renderLotes(){let a=(st.lotes||[]).filter(active),c=(st.closedFlocks||[]).filter(closed),p=ui.profile||'todos',list=(ui.tab==='encerrados'?c:a).filter(f=>(p==='todos'||profile(f)===p)&&(!ui.query||norm([f.nome,f.codigo,f.galpao,f.setor,f.linhagem].join(' ')).includes(norm(ui.query)))),edit=ui.editId?a.find(f=>id(f)===String(ui.editId)):null,notices=voidNotices();return '<div class="space-y-4"><header class="flex flex-wrap justify-between gap-2"><div><h2 class="text-xl sm:text-2xl font-extrabold">Lotes</h2><p class="text-xs text-slate-500">Acompanhamento real de cada ciclo e galpão.</p></div><span class="rounded-full border px-3 py-1 text-xs font-bold">'+a.length+' ativos · '+c.length+' encerrados</span></header>'+(notices?'<div class="space-y-2">'+notices+'</div>':'')+form(edit)+'<section class="space-y-3"><div class="flex flex-wrap items-center gap-2"><div class="gm-ui-segmented"><button aria-pressed="'+(ui.tab==='ativos')+'" onclick="gmLotTab(\'ativos\')">Ativos ('+a.length+')</button><button aria-pressed="'+(ui.tab==='encerrados')+'" onclick="gmLotTab(\'encerrados\')">Encerrados ('+c.length+')</button></div><select onchange="gmLotProfile(this.value)" class="min-h-11 rounded-xl border bg-slate-50 dark:bg-night-900 px-3 text-xs"><option value="todos"'+(p==='todos'?' selected':'')+'>Poedeiras + Corte</option><option value="poedeiras"'+(p==='poedeiras'?' selected':'')+'>Poedeiras</option><option value="corte"'+(p==='corte'?' selected':'')+'>Corte</option></select></div><input type="search" value="'+esc(ui.query)+'" oninput="gmLotSearch(this.value)" placeholder="Buscar nome, galpão ou linhagem…" class="w-full rounded-xl border bg-slate-50 dark:bg-night-900 px-3 py-2.5 text-sm"><div class="grid grid-cols-1 gap-3 lg:grid-cols-2">'+(list.length?list.map(f=>card(f,ui.tab==='encerrados')).join(''):'<p class="rounded-xl border border-dashed p-5 text-center text-sm text-slate-500">Nenhum lote neste filtro.</p>')+'</div></section></div>';}
 function timeline(f,m){let a=m.rows.map(r=>({d:rdate(r),title:r.titulo||r.tipo,detail:r.detalhe||'',type:r.tipo||'registro'}));(st.sanitary||[]).filter(x=>String(x.flockId||'')===id(f)).forEach(x=>a.push({d:dt(x.date),title:x.title||'Evento sanitário',detail:x.notes||'',type:'sanitário'}));a.sort((x,y)=>(y.d||new Date(0))-(x.d||new Date(0)));return a.length?'<ol class="space-y-2">'+a.slice(0,12).map(x=>'<li class="rounded-lg border p-3"><strong class="text-xs">'+esc(x.title)+'</strong><span class="float-right text-[10px] text-slate-500">'+dateLabel(x.d)+' · '+esc(x.type)+'</span><p class="mt-1 text-xs text-slate-500">'+esc(x.detail)+'</p></li>').join('')+'</ol>':'<p class="text-xs text-slate-500">Sem eventos vinculados.</p>';}
 function compare(m){let f=(st.closedFlocks||[]).filter(x=>closed(x)&&profile(x)===m.profile&&id(x)!==id(m.flock)).sort((a,b)=>(dt(b.dataEncerramento||b.closedAt)||new Date(0))-(dt(a.dataEncerramento||a.closedAt)||new Date(0)))[0];if(!f)return '<p class="text-xs text-slate-500">Sem lote anterior encerrado do mesmo perfil.</p>';let x=calc(f),rows=m.profile==='poedeiras'?[['Viabilidade',m.viability,x.viability],['Postura média',m.posture7,x.posture7]]:[['Viabilidade',m.viability,x.viability],['CA',m.ca,x.ca],['IEP',m.iep,x.iep]];if(m.canFin)rows.push(['Resultado líquido',m.balance,x.balance]);return '<p class="mb-2 text-xs text-slate-500">Comparado com '+esc(f.nome||'lote anterior')+'.</p>'+rows.map(r=>'<p class="border-b py-2 text-xs">'+esc(r[0])+': <b>'+(r[1]===null?'—':fmt(r[1],2))+'</b> · anterior: '+(r[2]===null?'—':fmt(r[2],2))+'</p>').join('');}
 function metricsHtml(m){let a=m.profile==='poedeiras'?[['Postura atual',m.posture, '%'],['Média 7 dias',m.posture7,'%'],['Total de ovos',m.eggRecords?m.eggs:null,''],['Bandejas 30 un.',m.trays,''],['Ovos/ave alojada',m.eggsPerBird,''],['Ração média',m.feedAvg,' g/ave/dia'],['Conversão kg/dúzia',m.kgDozen,''],['Ovos quebrados',m.brokenPct,'%']]:[['Peso médio',m.avgKg,' kg'],['GPD',m.gpd,' g/dia'],['CA',m.ca,' kg/kg'],['Uniformidade',m.uniformity,'%'],['IEP',m.iep,''],['Ração registrada',m.feedRecords?m.feedKg:null,' kg'],['Produção/peso lançado',m.outputKg||null,' kg']];if(m.canFin)a.push(['Custo total',m.financeHasData?m.totalCost:null,' R$'],['Receita total',m.financeHasData?m.sales:null,' R$'],['Resultado líquido',m.financeHasData?m.balance:null,' R$'],['Custo unitário',m.unitCost===null?null:m.unitCost,m.profile==='poedeiras'?' R$/dúzia':' R$/kg vivo']);return a.map(x=>'<p class="flex justify-between gap-3 border-b py-2 text-xs"><span class="text-slate-500">'+esc(x[0])+'</span><b>'+(x[1]===null?'—':x[2].includes('R$')?brl(x[1])+x[2].replace(' R$',''):fmt(x[1],2)+x[2])+'</b></p>').join('');}
 function destroy(){loteCharts.forEach(c=>{try{c.destroy();}catch(_){}});loteCharts=[];}
 function chart(f,m){let el=$('gm-lot-chart');if(!el||typeof window.Chart!=='function')return;let accent=getComputedStyle(document.documentElement).getPropertyValue('--gm-accent').trim()||'#0ea5e9',text=document.documentElement.classList.contains('dark')?'#cbd5e1':'#64748b',labels=[],sets=[];if(m.profile==='poedeiras'){labels=m.eggsBy.map(x=>x.date.toLocaleDateString('pt-BR'));sets=[{label:'Ovos/dia',data:m.eggsBy.map(x=>x.eggs),borderColor:accent,yAxisID:'y'},{label:'Postura (%)',data:m.eggsBy.map(x=>x.live>0?x.eggs/x.live*100:null),borderColor:'#0ea5e9',yAxisID:'y1'}];}else{let mp=new Map();m.weights.forEach(x=>mp.set(iso(x.date),{d:x.date,w:x.grams,feed:null,mort:null}));m.daily.forEach(x=>{let v=mp.get(iso(x.date))||{d:x.date,w:null,feed:null,mort:null};v.feed=x.feed;v.mort=x.deaths;mp.set(iso(x.date),v);});let rows=[...mp.values()].sort((a,b)=>a.d-b.d);labels=rows.map(x=>x.d.toLocaleDateString('pt-BR'));sets=[{label:'Peso médio (g)',data:rows.map(x=>x.w),borderColor:accent,yAxisID:'y'},{label:'Ração (kg)',data:rows.map(x=>x.feed),borderColor:'#0ea5e9',yAxisID:'y1'},{label:'Mortalidade (aves)',data:rows.map(x=>x.mort),borderColor:'#f59e0b',yAxisID:'y2'}];}loteCharts.push(new window.Chart(el.getContext('2d'),{type:'line',data:{labels,datasets:sets.map(x=>Object.assign({borderWidth:2,pointRadius:3,spanGaps:false,fill:false},x))},options:{responsive:true,maintainAspectRatio:false,animation:false,plugins:{legend:{labels:{color:text}}},scales:{x:{ticks:{color:text}},y:{beginAtZero:true,ticks:{color:text}},y1:{position:'right',beginAtZero:true,ticks:{color:text},grid:{drawOnChartArea:false}},y2:{display:false,beginAtZero:true}}}}));}
 function openDiagnostic(f){
  destroy();
  const m=calc(f),isC=closed(f),rows=m.profile==='poedeiras'?m.eggsBy:(m.weights.length?m.weights:m.daily);
  const targetMeta=n(f.metaEncerramentoValor),target=m.profile==='poedeiras'?504:targetMeta===null?null:Math.round(f.metaEncerramentoUnidade==='semanas'?targetMeta*7:targetMeta);
  const pct=target&&m.ageDays!==null?Math.min(100,m.ageDays/target*100):null;
  const root=$('modal-root');
  root.replaceChildren();
  const make=(tag,cls='',textValue=null)=>{const item=document.createElement(tag);if(cls)item.className=cls;if(textValue!==null)item.textContent=String(textValue);return item;};
  const button=(label,cls,action)=>{const item=make('button',cls,label);item.type='button';item.addEventListener('click',action);return item;};
  const labelInput=(form,labelText,name,type='text',opts={})=>{
    const label=make('label','block text-xs font-semibold',labelText);
    const input=type==='textarea'?make('textarea','mt-1 w-full rounded-lg border bg-white dark:bg-night-900 p-2'):make('input','mt-1 w-full rounded-lg border bg-white dark:bg-night-900 p-2');
    input.name=name;if(type!=='textarea')input.type=type;
    if(opts.required)input.required=true;
    if(opts.min!==undefined)input.min=String(opts.min);
    if(opts.max!==undefined)input.max=String(opts.max);
    if(opts.step!==undefined)input.step=String(opts.step);
    if(opts.value!==undefined&&opts.value!==null)input.value=String(opts.value);
    if(opts.rows)input.rows=opts.rows;
    label.append(input);form.append(label);return input;
  };
  const badgeNode=make('span','inline-flex rounded-full border border-slate-300 dark:border-slate-600 px-2 py-1 text-[10px] font-extrabold',m.stage);
  const backdrop=make('div','gm-ui-modal-backdrop');
  backdrop.addEventListener('click',event=>{if(event.target===backdrop)window.gmLotCloseModal();});
  const panel=make('section','gm-ui-modal-panel');
  panel.setAttribute('role','dialog');panel.setAttribute('aria-modal','true');panel.setAttribute('aria-labelledby','gm-lot-title');
  const header=make('header','gm-ui-modal-header flex justify-between gap-3 p-4');
  const heading=make('div');
  const title=make('h2','font-extrabold',f.nome||'Lote');title.id='gm-lot-title';
  const subtitle=make('p','text-xs text-slate-500',[f.galpao||f.setor||'',f.linhagem||''].filter(Boolean).join(' · '));
  heading.append(title,subtitle);
  header.append(heading,button('×','gm-ui-icon-btn',()=>window.gmLotCloseModal()));
  const body=make('div','gm-ui-modal-body space-y-4');
  const top=make('div','flex items-center gap-2');top.append(badgeNode,make('span','text-xs text-slate-500',m.ageDays===null?'Idade —':m.ageDays+' dias · '+fmt(m.ageWeeks,1)+' semanas'));body.append(top);
  const kpis=make('div','grid grid-cols-2 gap-2 sm:grid-cols-4');
  const addKpi=(label,value,hint)=>{const box=make('div','rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-night-900 p-3');box.append(make('p','text-[10px] font-bold uppercase text-slate-500',label),make('p','mt-1 text-lg font-extrabold',value));if(hint)box.append(make('p','mt-1 text-[10px] text-slate-500',hint));kpis.append(box);};
  addKpi('Aves vivas',m.live===null?'—':fmt(m.live,0),'inicial − perdas');
  addKpi('Viabilidade',m.viability===null?'—':fmt(m.viability,1)+'%','');
  addKpi('Mortalidade',m.mortalityPct===null?'—':fmt(m.mortalityPct,1)+'%',fmt(m.deaths,0)+' aves');
  addKpi('Densidade',m.density===null?'—':fmt(m.density,1)+' aves/m²','área informada');
  body.append(kpis);
  const progressCard=make('section','space-y-2');
  if(pct===null)progressCard.append(make('p','text-xs text-slate-500','Meta não informada; progresso não estimado.'));
  else{progressCard.append(make('p','text-xs text-slate-500','Progresso: '+fmt(pct,1)+'%'));const bar=make('div','h-2 rounded-full bg-slate-200 dark:bg-night-700');const fill=make('div','h-2 rounded-full bg-agro-600');fill.style.width=String(Math.max(0,Math.min(100,pct)))+'%';bar.append(fill);progressCard.append(bar);}
  if(m.milestone)progressCard.append(make('p','text-xs text-slate-500','Próximo marco em '+(m.milestone[0]-m.ageDays)+' dia(s): '+m.milestone[1]+'.'));
  body.append(progressCard);
  const metricsSection=make('section','space-y-2');metricsSection.append(make('h3','text-sm font-bold','Resumo e indicadores'));
  const metricRows=m.profile==='poedeiras'
    ?[['Postura atual',m.posture,'%'],['Média 7 dias',m.posture7,'%'],['Total de ovos',m.eggRecords?m.eggs:null,''],['Bandejas 30 un.',m.trays,''],['Ovos/ave alojada',m.eggsPerBird,''],['Ração média',m.feedAvg,' g/ave/dia'],['Conversão kg/dúzia',m.kgDozen,''],['Ovos quebrados',m.brokenPct,'%']]
    :[['Peso médio',m.avgKg,' kg'],['GPD',m.gpd,' g/dia'],['CA',m.ca,' kg/kg'],['Uniformidade',m.uniformity,'%'],['IEP',m.iep,''],['Ração registrada',m.feedRecords?m.feedKg:null,' kg'],['Produção/peso lançado',m.outputKg||null,' kg']];
  if(m.canFin)metricRows.push(['Custo total',m.financeHasData?m.totalCost:null,' R$'],['Receita total',m.financeHasData?m.sales:null,' R$'],['Resultado líquido',m.financeHasData?m.balance:null,' R$'],['Custo unitário',m.unitCost,m.profile==='poedeiras'?' R$/dúzia':' R$/kg vivo']);
  metricRows.forEach(([name,value,unit])=>{const row=make('p','flex justify-between gap-3 border-b py-2 text-xs');const shown=value===null||value===undefined?'—':unit.includes('R$')?brl(value)+unit.replace(' R$',''):fmt(value,2)+unit;row.append(make('span','text-slate-500',name),make('b','',shown));metricsSection.append(row);});
  if(m.lighting!==null){const note=make('p','mt-3 rounded-xl bg-slate-50 dark:bg-night-900 p-3 text-xs');note.append(make('b','','Fotoperíodo de referência: '),document.createTextNode(fmt(m.lighting,1)+' h/dia · referência Hy-Line Brown; adaptar à linhagem, galpão, peso e uniformidade. Não controla a iluminação.'));metricsSection.append(note);}
  body.append(metricsSection);
  const chartSection=make('section','space-y-2');chartSection.append(make('h3','text-sm font-bold','Evolução registrada'));
  if(rows.length){const chartWrap=make('div','relative h-64 rounded-xl border p-2');const canvas=make('canvas');canvas.id='gm-lot-chart';chartWrap.append(canvas);chartSection.append(chartWrap);}
  else chartSection.append(make('p','text-xs text-slate-500','Sem registros suficientes para gráfico.'));
  body.append(chartSection);
  const timelineSection=make('section','space-y-2');timelineSection.append(make('h3','text-sm font-bold','Linha do tempo'));
  const timelineItems=m.rows.map(record=>({d:rdate(record),title:record.titulo||record.tipo||'Registro',detail:record.detalhe||'',type:record.tipo||'registro'}));
  (f.closureHistory||[]).forEach(item=>timelineItems.push({d:dt(item.dataEncerramento||item.closedAt),title:'Encerramento anterior do ciclo',detail:[item.motivoEncerramento,item.observacaoEncerramento].filter(Boolean).join(' · ')||'Encerramento registrado e posteriormente reativado.',type:'histórico'}));
  const previousReopen=(st.closedFlocks||[]).find(item=>String(item.id)===id(f)&&item.status==='reaberto');
  if(previousReopen)timelineItems.push({d:dt(previousReopen.dataEncerramento||previousReopen.closedAt),title:'Encerramento desfeito',detail:[previousReopen.motivoEncerramento,previousReopen.observacaoEncerramento].filter(Boolean).join(' · ')||'O mesmo grupo de aves foi reativado.',type:'histórico'});
  (st.sanitary||[]).filter(item=>String(item.flockId||'')===id(f)&&(!item.cycleId||String(item.cycleId)===String(f.cycleId||1))).forEach(item=>timelineItems.push({d:dt(item.date),title:item.title||'Evento sanitário',detail:item.notes||'',type:'sanitário'}));
  timelineItems.sort((a,b)=>(b.d||new Date(0))-(a.d||new Date(0)));
  if(!timelineItems.length)timelineSection.append(make('p','text-xs text-slate-500','Sem eventos vinculados.'));
  else{const list=make('ol','space-y-2');timelineItems.slice(0,12).forEach(item=>{const li=make('li','rounded-lg border p-3');li.append(make('strong','text-xs',item.title),make('span','float-right text-[10px] text-slate-500',dateLabel(item.d)+' · '+item.type),make('p','mt-1 text-xs text-slate-500',item.detail));list.append(li);});timelineSection.append(list);}
  body.append(timelineSection);
  const compareSection=make('section','space-y-2');compareSection.append(make('h3','text-sm font-bold','Comparativo com lote anterior'));
  const previous=(st.closedFlocks||[]).filter(item=>closed(item)&&profile(item)===m.profile&&id(item)!==id(m.flock)).sort((a,b)=>(dt(b.dataEncerramento||b.closedAt)||new Date(0))-(dt(a.dataEncerramento||a.closedAt)||new Date(0)))[0];
  if(!previous)compareSection.append(make('p','text-xs text-slate-500','Sem lote anterior encerrado do mesmo perfil.'));
  else{const previousMetrics=calc(previous);compareSection.append(make('p','mb-2 text-xs text-slate-500','Comparado com '+(previous.nome||'lote anterior')+'.'));const comparisons=m.profile==='poedeiras'?[['Viabilidade',m.viability,previousMetrics.viability],['Postura média',m.posture7,previousMetrics.posture7]]:[['Viabilidade',m.viability,previousMetrics.viability],['CA',m.ca,previousMetrics.ca],['IEP',m.iep,previousMetrics.iep]];if(m.canFin)comparisons.push(['Resultado líquido',m.balance,previousMetrics.balance]);comparisons.forEach(([name,current,old])=>compareSection.append(make('p','border-b py-2 text-xs',name+': '+(current===null?'—':fmt(current,2))+' · anterior: '+(old===null?'—':fmt(old,2)))));}
  body.append(compareSection);
  if(!isC){
   const quick=make('div','grid gap-3 sm:grid-cols-2');
   const weightForm=make('form','rounded-xl border p-3 space-y-2');weightForm.append(make('b','text-xs','Registrar pesagem'));
   labelInput(weightForm,'Peso médio (g)','peso','number',{required:true,min:1,step:0.1});
   labelInput(weightForm,'Aves avaliadas','aves','number',{required:true,min:1,value:m.live??''});
   labelInput(weightForm,'Uniformidade (%)','uniformidade','number',{min:0,max:100,step:0.1});
   const weightButton=make('button','rounded bg-agro-600 p-2 text-xs text-white','Salvar pesagem');weightButton.type='submit';weightForm.append(weightButton);
   weightForm.addEventListener('submit',event=>{event.preventDefault();window.gmLotWeight(id(f),weightForm);});
   quick.append(weightForm);
   if(canManageFlockData()){
    const sanitaryForm=make('form','rounded-xl border p-3 space-y-2');sanitaryForm.append(make('b','text-xs','Observação sanitária'));
    labelInput(sanitaryForm,'Evento','titulo','text',{required:true});
    labelInput(sanitaryForm,'Detalhes','notas','textarea',{rows:2});
    const sanitaryButton=make('button','rounded border p-2 text-xs','Salvar evento');sanitaryButton.type='submit';sanitaryForm.append(sanitaryButton);
    sanitaryForm.addEventListener('submit',event=>{event.preventDefault();window.gmLotSanitary(id(f),sanitaryForm);});
    quick.append(sanitaryForm);
   }
   body.append(quick);
  }
  if(!isC&&canManageFlockData()){
   const details=make('details','rounded-xl border border-amber-400/40 p-3');
   details.append(make('summary','cursor-pointer text-xs font-bold','Encerrar lote e iniciar vazio sanitário'));
   const closeForm=make('form','mt-3 grid gap-3 sm:grid-cols-2');
   labelInput(closeForm,'Motivo','motivo','text',{required:true});
   labelInput(closeForm,'Vazio sanitário (dias)','dias','number',{required:true,min:1,max:120,value:n(st.limits?.vazioSanitarioDias)||14});
   labelInput(closeForm,'Observação','obs','textarea',{rows:2});
   const closeButton=make('button','rounded-lg bg-amber-600 p-2 text-xs font-bold text-white','Confirmar encerramento');closeButton.type='submit';closeForm.append(closeButton);
   closeForm.addEventListener('submit',event=>{event.preventDefault();window.gmLotClose(id(f),closeForm);});
   details.append(closeForm);body.append(details);
  }else if(isC){
   body.append(make('p','text-xs text-slate-500','Encerrado em '+dateLabel(f.dataEncerramento||f.closedAt)+' · galpão liberado em '+dateLabel(f.dataLiberacaoGalpao)+'.'));
  }
  const footer=make('footer','gm-ui-modal-footer flex justify-between gap-2 p-3');
  footer.append(button('Compartilhar no WhatsApp','rounded-lg border px-3 py-2 text-xs font-bold',()=>window.gmLotShare(id(f))));
  footer.append(isC&&canManageFlockData()?button('Reabrir lote','rounded-lg bg-agro-600 px-3 py-2 text-xs text-white',()=>window.gmLotReopen(id(f))):button('Fechar','rounded-lg border px-3 py-2 text-xs',()=>window.gmLotCloseModal()));
  panel.append(header,body,footer);backdrop.append(panel);root.append(backdrop);
  if(rows.length)chart(f,m);
 }
 function getLot(id){return (st.lotes||[]).find(f=>String(f.id)===String(id))||(st.closedFlocks||[]).find(f=>String(f.id)===String(id));}
 window.gmLotTab=t=>{ui.tab=t;ui.editId=null;GM.renderApp();};window.gmLotProfile=p=>{ui.profile=p;GM.renderApp();};
 window.gmLotSearch=q=>{ui.query=q;let term=norm(q);document.querySelectorAll('[data-lot-card]').forEach(el=>{let ok=(ui.profile==='todos'||el.dataset.profile===ui.profile)&&el.dataset.tab===ui.tab&&(!term||(el.dataset.search||'').includes(term));el.hidden=!ok;});};
 window.gmLotCancel=()=>{ui.editId=null;GM.renderApp();};window.gmLotEdit=id=>{if(!canManageFlockData())return S.NotificationService.toast('Sem permissão para editar lotes.','warning');ui.editId=String(id);ui.tab='ativos';GM.renderApp();window.scrollTo({top:0,behavior:'smooth'});};
 window.gmLotSave=async(form,id)=>{
  if(!canManageFlockData())return S.NotificationService.toast('Sem permissão para cadastrar ou editar lotes.','warning');
  let v=k=>form.elements.namedItem(k)?.value,nome=String(v('nome')||'').trim(),old=id?(st.lotes||[]).find(f=>String(f.id)===String(id)):null,p=old&&form.elements.namedItem('perfil')?.disabled?profile(old):(v('perfil')==='corte'?'corte':'poedeiras'),entrada=v('entrada'),aves=n(v('aves')),idade=n(v('idade')),area=n(v('area')),cost=n(v('custo')),weight=n(v('peso')),meta=n(v('meta'));
  if(!nome||!entrada||aves===null||!Number.isInteger(aves)||aves<1||idade===null||!Number.isInteger(idade)||idade<1)return S.NotificationService.toast('Confira nome, data, idade e quantidade inicial.','warning');
  if((area!==null&&area<=0)||(cost!==null&&cost<0)||(weight!==null&&weight<=0)||(meta!==null&&meta<=0))return S.NotificationService.toast('Confira os valores técnicos informados.','warning');
  let galpao=String(v('galpao')||'').trim(),block=voidFor(galpao);
  if(!galpao&&!old)return S.NotificationService.toast('Informe um galpão ou setor válido para cadastrar um novo lote.','warning');
  if(block&&norm(old?.galpao||old?.setor)!==norm(galpao))return S.NotificationService.toast('Galpão em vazio sanitário até '+dateLabel(block.d)+'.','warning');
  let edited={nome,codigo:nome,perfil:p,galpao,linhagem:String(v('linhagem')||'').trim(),entrada,dataAlojamento:entrada,idadeNaChegadaDias:idade,avesIniciais:aves,qtdInicialAlojada:aves,areaGalpaoM2:area,pesoMedioInicialG:weight,fornecedor:String(v('fornecedor')||'').trim(),metaEncerramentoValor:meta,metaEncerramentoUnidade:v('metaUnidade')==='semanas'?'semanas':'dias',observacoes:String(v('obs')||'').trim()};
  let data=edited;
  if(old){
   data={};Object.entries(edited).forEach(([key,value])=>{if(String(old[key]??'')!==String(value??''))data[key]=value;});
   if(!Object.keys(data).length){ui.editId=null;GM.renderApp();return S.NotificationService.toast('Nenhuma alteração foi feita.','info');}
  }else{
   data=Object.assign({},edited,{status:'ativo',avesAtuais:aves,idempotencyKey:operationId(form)},cost!==null&&cost>0&&financeAllowed()?{initialAcquisitionCost:cost}:{});
  }
  try{
   if(old){
    const fresh=await S.DataService.update('flocks',id,data);
    st.lotes=st.lotes.map(f=>String(f.id)===String(id)?Object.assign({},f,fresh&&typeof fresh==='object'?fresh:data):f);
   }else{
    let made=await S.DataService.insert('flocks',data);
    st.lotes.unshift(Object.assign({},data,made));
    if(made?.acquisitionRecord&&!st.registros.some(item=>String(item.id)===String(made.acquisitionRecord.id)))st.registros.unshift(made.acquisitionRecord);
   }
   ui.editId=null;GM.renderApp();S.NotificationService.toast(old?'Lote atualizado.':'Lote cadastrado.','success');
  }catch(e){S.NotificationService.toast('Falha ao salvar: '+e.message,'error');}
 };
 window.gmLotRegister=id=>{let f=getLot(id);if(!f||closed(f))return;st.lotePrefillId=String(id);st.lotePrefillProfile=profile(f);st.registroTab='manejo';st.route='registro';location.hash='registro';GM.renderApp();};
 window.gmLotOpen=id=>{let f=getLot(id);if(!f)return;ui.modalId=String(id);openDiagnostic(f);};
 window.gmLotCloseModal=()=>{destroy();ui.modalId=null;$('modal-root').replaceChildren();};
 window.gmLotShare=id=>{let f=getLot(id),m=calc(f),a=['BOLETIM DO LOTE · GRANJA MODULAR','Lote: '+f.nome,'Perfil: '+(m.profile==='poedeiras'?'Poedeiras':'Corte'),'Galpão: '+(f.galpao||'—'),'Idade: '+(m.ageDays===null?'—':m.ageDays+' dias / '+fmt(m.ageWeeks,1)+' sem.'),'Fase: '+m.stage,'Aves vivas: '+(m.live===null?'—':fmt(m.live,0)),'Viabilidade: '+(m.viability===null?'—':fmt(m.viability,1)+'%')];if(m.profile==='poedeiras')a.push('Postura: '+(m.posture===null?'—':fmt(m.posture,1)+'%'),'Média 7 dias: '+(m.posture7===null?'—':fmt(m.posture7,1)+'%'),'Ovos: '+(m.eggRecords?fmt(m.eggs,0):'—'));else a.push('Peso médio: '+(m.avgKg===null?'—':fmt(m.avgKg,3)+' kg'),'GPD: '+(m.gpd===null?'—':fmt(m.gpd,1)+' g/dia'),'CA: '+(m.ca===null?'—':fmt(m.ca,3)),'IEP: '+(m.iep===null?'—':fmt(m.iep,1)));if(m.financeHasData)a.push('Resultado líquido: '+brl(m.balance));a.push('Dados calculados apenas com registros vinculados.');window.open('https://wa.me/?text='+encodeURIComponent(a.join('\n')),'_blank','noopener,noreferrer');};
 window.gmLotWeight=async(id,form)=>{
  let f=getLot(id),m=calc(f),w=n(form.elements.namedItem('peso')?.value),birds=n(form.elements.namedItem('aves')?.value),u=n(form.elements.namedItem('uniformidade')?.value);
  if(w===null||w<=0||birds===null||!Number.isInteger(birds)||birds<1||(m.live!==null&&birds>m.live)||(u!==null&&(u<0||u>100)))return S.NotificationService.toast('Informe peso, amostra e uniformidade válidos.','warning');
  let r={tipo:'manejo',evento:'pesagem_lote',data:iso(new Date()),titulo:'Pesagem média: '+fmt(w,1)+' g',detalhe:'Amostra: '+birds+' aves',flockId:String(id),cycleId:f.cycleId||1,pesoMedioG:w,avesAvaliadas:birds,uniformidadePct:u,idempotencyKey:operationId(form)};
  try{let made=await S.DataService.insert('records',r);if(!st.registros.some(x=>String(x.id)===String(made.id)))st.registros.unshift(made);openDiagnostic(f);S.NotificationService.toast('Pesagem registrada.','success');}catch(e){S.NotificationService.toast('Falha ao registrar: '+e.message,'error');}
 };
 window.gmLotSanitary=async(id,form)=>{
  if(!canManageFlockData())return S.NotificationService.toast('Sem permissão para registrar observações sanitárias.','warning');
  let f=getLot(id),title=String(form.elements.namedItem('titulo')?.value||'').trim(),notes=String(form.elements.namedItem('notas')?.value||'').trim();
  if(!title)return S.NotificationService.toast('Informe o evento sanitário.','warning');
  try{let made=await C.SanitaryBridge.add(st.farmId,{type:'observacao_sanitaria',title,date:iso(new Date()),flockId:String(id),cycleId:f.cycleId||1,status:'registrado',notes,idempotencyKey:operationId(form)});if(!st.sanitary.some(x=>String(x.id)===String(made.id)))st.sanitary.push(made);openDiagnostic(f);S.NotificationService.toast('Observação sanitária salva.','success');}catch(e){S.NotificationService.toast('Falha ao salvar: '+e.message,'error');}
 };
 window.gmLotClose=async(id,form)=>{
  if(!canManageFlockData())return S.NotificationService.toast('Sem permissão para encerrar lotes.','warning');
  let f=getLot(id),reason=String(form.elements.namedItem('motivo')?.value||'').trim(),obs=String(form.elements.namedItem('obs')?.value||'').trim(),daysCount=n(form.elements.namedItem('dias')?.value);
  if(!reason||daysCount===null||!Number.isInteger(daysCount)||daysCount<1||daysCount>120)return S.NotificationService.toast('Informe motivo e vazio sanitário entre 1 e 120 dias.','warning');
  if(!confirm('Confirma encerrar "'+f.nome+'"? O histórico será preservado.'))return;
  try{
   const snapshot=await C.RecordsBridge.listForFlock(st.farmId,String(id),financeAllowed(),st.isAdmin===true);
   const keep=(st.registros||[]).filter(record=>String(recId(record)||'')!==String(id));
   st.registros=[...keep,...snapshot.records];
   let current=getLot(id)||f,m=calc(current),end=new Date(),release=new Date(end.getFullYear(),end.getMonth(),end.getDate()+daysCount);
   let summary={...(m.canFin?{linkedRecords:m.rows.length}:{linkedOperationalRecords:m.rows.length}),mortality:m.deaths,birdsDiscarded:m.discard,birdsSold:m.soldBirds,eggsGood:sumKeys(m.rows,['ovosBons']),eggsBroken:sumKeys(m.rows,['ovosQuebrados']),eggsDirty:sumKeys(m.rows,['ovosSujos']),productionKg:m.outputKg,avesVivasFinal:m.live,viabilidadeFinalPct:m.viability,dataEncerramento:iso(end),motivoEncerramento:reason,observacaoEncerramento:obs,vazioSanitarioDias:daysCount,dataLiberacaoGalpao:iso(release),recordsRevision:snapshot.revision,recordIds:snapshot.records.map(record=>String(record.id)).sort(),recordVersions:snapshot.records.map(record=>({id:String(record.id),createdAt:millis(record.createdAt),updatedAt:millis(record.updatedAt),fields:['tipo','data','date','evento','categoria','ovosColetados','ovosBons','ovosQuebrados','ovosSujos','mortalidade','mortalidadeAves','avesDescartadas','qtdAvesDescartadas','descarteAves','avesVendidas','qtdAvesVendidas','quantidadeAvesVendidas','racaoKg','pesoMedioG','pesoMedioKg','avesAvaliadas','uniformidadePct','pesoProduzidoKg','valor'].map(key=>record[key]??null)})).sort((a,b)=>a.id.localeCompare(b.id)),cycleId:snapshot.cycleId,flockUpdatedAt:snapshot.flockUpdatedAt,closureId:operationId(form)};
   if(m.canFin){summary.sales=m.sales;summary.expenses=m.expenses;summary.realizedBalance=m.balance;}
   const result=await C.FlocksBridge.close(st.farmId,String(id),summary);
   st.lotes=st.lotes.filter(x=>String(x.id)!==String(id));
   st.closedFlocks=st.closedFlocks.filter(x=>String(x.id)!==String(id));
   st.closedFlocks.unshift(Object.assign({},current,summary,{status:'closed'}));
   if(result?.sanitaryTask&&!st.sanitary.some(x=>String(x.id)===String(result.sanitaryTask.id)))st.sanitary.push(result.sanitaryTask);
   window.gmLotCloseModal();GM.renderApp();S.NotificationService.toast('Lote encerrado; registros, bloqueio sanitário e tarefa foram gravados juntos.','success');
  }catch(e){S.NotificationService.toast('Falha ao encerrar: '+e.message,'error');}
 };
 window.gmLotReopen=async id=>{if(!canManageFlockData())return S.NotificationService.toast('Sem permissão para reabrir lotes.','warning');let f=(st.closedFlocks||[]).find(x=>String(x.id)===String(id)&&closed(x));if(!f)return;let message='Reabrir "'+f.nome+'" desfaz o encerramento e retoma o MESMO grupo de aves, mantendo a data de alojamento, a idade e os lançamentos. A tarefa de vazio sanitário deste encerramento será cancelada. Para alojar um NOVO grupo, cadastre outro lote após a liberação sanitária. Confirma?';if(!confirm(message))return;try{let data=await C.FlocksBridge.reopen(st.farmId,String(id)),warning=data.sanitationCancellationWarning;delete data.sanitationCancellationWarning;st.lotes.unshift(Object.assign({},data,{id:String(id),status:'ativo'}));st.closedFlocks=st.closedFlocks.map(x=>String(x.id)===String(id)?Object.assign({},x,{status:'reaberto'}):x);ui.tab='ativos';window.gmLotCloseModal();GM.renderApp();S.NotificationService.toast(warning?'Ciclo reativado, mas algumas tarefas sanitárias antigas precisam de revisão: '+warning:'Ciclo original reativado; idade e lançamentos preservados.',warning?'warning':'success');}catch(e){S.NotificationService.toast('Falha ao reabrir: '+e.message,'error');}};
 window.gmLotRecover=async id=>{if(!canRecoverFlock())return S.NotificationService.toast('Somente proprietário ou administrador pode destravar lotes.','warning');try{const result=await C.FlocksBridge.recoverLifecycle(st.farmId,String(id));const [activeFlocks,closedFlocks]=await Promise.all([C.FlocksBridge.list(st.farmId),C.FlocksBridge.listClosed(st.farmId)]);st.lotes=activeFlocks;st.closedFlocks=closedFlocks;window.gmLotCloseModal();GM.renderApp();S.NotificationService.toast(result.action==='deleted'?'Exclusão interrompida concluída com segurança.':result.action==='finalized'?'Fechamento já estava concluído; estado reconciliado.':'Lote destravado e devolvido ao estado ativo.','success');}catch(e){S.NotificationService.toast('Não foi possível recuperar o lote: '+e.message,'error');}};
 window.gmLotDelete=async(id,isClosed)=>{let f=getLot(id),count=records(f).length;if(!canManageFlockData()||(isClosed&&!canDeleteClosedFlock()))return S.NotificationService.toast(isClosed?'Somente o proprietário pode excluir lote encerrado.':'Sem permissão para excluir lotes.','warning');let countLabel=financeAllowed()?'registro(s) vinculado(s)':'registro(s) de manejo visíveis (lançamentos financeiros não são exibidos)';if(!confirm(count?'Há '+count+' '+countLabel+'. Excluir somente o cadastro?':'Excluir cadastro do lote?'))return;if(!confirm('Confirmação final: excluir "'+f.nome+'"?'))return;try{if(isClosed){await C.FlocksBridge.removeClosed(st.farmId,String(id));st.closedFlocks=st.closedFlocks.filter(x=>String(x.id)!==String(id));}else{await S.DataService.remove('flocks',String(id));st.lotes=st.lotes.filter(x=>String(x.id)!==String(id));}GM.renderApp();S.NotificationService.toast('Cadastro excluído; histórico dos registros preservado.','success');}catch(e){S.NotificationService.toast('Falha ao excluir: '+e.message,'error');}};
 window.gmLotSave=guardForm(window.gmLotSave);
 window.gmLotWeight=guardForm(window.gmLotWeight);
 window.gmLotSanitary=guardForm(window.gmLotSanitary);
 window.gmLotClose=guardForm(window.gmLotClose);
 const originalPublishTrace=window.GM4.publishTrace;
 if(typeof originalPublishTrace==='function'&&!originalPublishTrace.__lotLiveBirds){const wrappedPublish=async function(flockId){if(!canManageFlockData())return S.NotificationService.toast('Sem permissão para publicar QR de lotes.','warning');const f=getLot(flockId);if(f){const metric=calc(f);if(metric.live!==null){f.avesAtuais=metric.live;if(!closed(f)){const index=(st.lotes||[]).findIndex(item=>String(item.id)===String(flockId));if(index>=0)st.lotes[index]={...st.lotes[index],avesAtuais:metric.live};try{await S.DataService.update('flocks',String(flockId),{avesAtuais:metric.live});}catch(error){S.NotificationService.toast('Não foi possível sincronizar a contagem atual de aves antes de publicar o QR: '+error.message,'error');return;}}else{st.closedFlocks=st.closedFlocks.map(item=>String(item.id)===String(flockId)?Object.assign({},item,{avesAtuais:metric.live}):item);}}}return originalPublishTrace.apply(this,arguments);};wrappedPublish.__lotLiveBirds=true;window.GM4.publishTrace=wrappedPublish;}
 // Redireciona chamadas residuais do cadastro legado para a tela Lotes atual.
 window.addNewLote=()=>{ui.editId=null;ui.tab='ativos';GM.renderApp();S.NotificationService.toast('O cadastro antigo foi desativado. Use o formulário Novo lote, que exige galpão/setor e valida o ciclo.','info');};
 window.editLote=id=>window.gmLotEdit(id);
 window.deleteLote=id=>window.gmLotDelete(id,false);
 window.GM4.renderLotes=renderLotes;
 let oldReg=window.GM4.renderRegistro;if(typeof oldReg==='function'&&!oldReg.__lotPrefill){let wrapped=function(){let prefill=st.lotePrefillId,selectedProfile=st.lotePrefillProfile,savedProfile=st.profile,html;try{if(selectedProfile)st.profile=selectedProfile;html=oldReg.apply(this,arguments);}finally{st.profile=savedProfile;}if(!prefill||typeof html!=='string')return html;let needle='<option value="'+esc(prefill)+'">',optionAt=html.indexOf(needle);if(optionAt<0)return html;let selectStart=html.lastIndexOf('<select',optionAt),selectEnd=html.indexOf('</select>',optionAt);if(selectStart<0||selectEnd<0)return html.replace(needle,'<option value="'+esc(prefill)+'" selected>');selectEnd+='</select>'.length;let selectHtml=html.slice(selectStart,selectEnd).replace('<select','<select data-gm-lot-select="true"').replace(needle,'<option value="'+esc(prefill)+'" selected>');return html.slice(0,selectStart)+selectHtml+html.slice(selectEnd);};wrapped.__lotPrefill=true;window.GM4.renderRegistro=wrapped;}
 let oldRender=GM.renderApp.bind(GM);GM.renderApp=function(){let out=oldRender();if(st.route!=='registro'){st.lotePrefillId=null;st.lotePrefillProfile=null;}if(st.route==='lotes'&&ui.modalId){let f=getLot(ui.modalId);if(f)openDiagnostic(f);}else if(ui.modalId){ui.modalId=null;destroy();$('modal-root').replaceChildren();}return out;};
 console.info('[Granja Modular] Lotes avançados carregados.');
}
window.addEventListener('gm4-ready',install,{once:true});if(window.__gm4Ready)install();
})();