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
  function safeId(