(() => {
  'use strict';
  const GM = window.GranjaModular;
  if (!GM) { console.error('[Granja Modular] Contexto principal ainda não foi exportado.'); return; }
  const state = GM.state, Services = GM.Services, Cloud = window.GranjaCloud;
  const $ = (id) => document.getElementById(id);
  const esc = GM.escapeHtml, brl = GM.formatBRL;
  const metrics = (Cloud && Cloud.ALL_METRICS) || [];
  let relayUnsubscribe = null, pixTimer = null, publicTraceCode = null, publicTraceData = null;
  const labels = {
    temperature_c:'Temperatura do galpão', humidity_pct:'Umidade', pressure_hpa:'Pressão',
    water_level_pct:'Nível de água', ac_ok:'Energia AC', battery_pct:'Bateria',
    temp_fundo_c:'Temperatura do fundo', temp_agua_c:'Temperatura da água',
    amonia_ppm:'Amônia', co2_ppm:'CO₂', umid_cama_pct:'Umidade da cama', vazao_lh:'Vazão'
  };
  state.closedFlocks = state.closedFlocks || [];
  state.sanitary = state.sanitary || [];
  state.relays = state.relays || [];
  state.limits = state.limits || {};
  state.recordFilters = state.recordFilters || { type:'todos', from:'', to:'', query:'' };
  state.editRecordId = state.editRecordId || null;
  state.adminData = state.adminData || { users:[], farms:[], devices:[], members:[], loaded:false, loading:false };
  state.ration = state.ration || { inclusion:10 };
  state.pix = { open:false, expiresAt:0, expired:false };

  function iso(value) {
    if (!value) return '';
    if (/^\d{4}-\d{2}-\d{2}$/.test(String(value))) return String(value);
    const p = String(value).match(/^(\d{2})\/(\d{2})\/(\d{4})$/);
    return p ? `${p[3]}-${p[2]}-${p[1]}` : '';
  }
  function safeId(value) { return esc(JSON.stringify(String(value ?? ''))); }
  function authorizedFinance() { return state.isAdmin === true || state.member?.canViewFinancials === true; }
  function authorizedRelayControl() { return state.isAdmin === true || state.member?.canControlRelays === true; }
  function notify(message, kind='info') { Services.NotificationService.toast(message, kind); }
  function card(content, extra='') { return `<section class="rounded-2xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-night-800 p-4 sm:p-5 ${extra}">${content}</section>`; }
  function metricChecks(selected, prefix) {
    return metrics.map(key => `<label class="flex items-center gap-2 text-xs"><input type="checkbox" data-metric="${esc(key)}" data-prefix="${prefix}" ${selected.includes(key)?'checked':''}>${esc(labels[key]||key)}</label>`).join('');
  }
  function allRecordRows() { return state.registros.filter(r => authorizedFinance() || r.tipo === 'manejo'); }
  function recordFilters() {
    const f=state.recordFilters;
    const q=String(f.query||'').toLocaleLowerCase('pt-BR');
    return allRecordRows().filter(r => {
      if (f.type!=='todos' && r.tipo!==f.type) return false;
      const d=iso(r.data);
      if (f.from && (!d || d<f.from)) return false;
      if (f.to && (!d || d>f.to)) return false;
      if (q && !(String(r.titulo||'')+' '+String(r.detalhe||'')).toLocaleLowerCase('pt-BR').includes(q)) return false;
      return true;
    });
  }
  function renderRecordHistory() {
    const rows=recordFilters();
    return `<div id="record-history-list" class="max-h-[38rem] overflow-y-auto divide-y divide-slate-100 dark:divide-