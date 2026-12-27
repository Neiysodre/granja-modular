(async () => {
  const script = document.currentScript;
  const payloadUrl = new URL('./lot4-ui.payload.b64', script && script.src ? script.src : window.location.href);
  try {
    const response = await fetch(payloadUrl, { cache: 'no-store' });
    if (!response.ok) throw new Error('Não foi possível carregar o pacote da interface (HTTP ' + response.status + ').');
    const encoded = (await response.text()).replace(/\s+/g, '');
    const compressed = Uint8Array.from(atob(encoded), char => char.charCodeAt(0));
    if (typeof DecompressionStream !== 'function') throw new Error('Este navegador não oferece suporte à descompactação do módulo.');
    const stream = new Blob([compressed]).stream().pipeThrough(new DecompressionStream('gzip'));
    const rawSource = await new Response(stream).text();
    const exportNeedle = 'editRecord,saveEditedRecord,cancelEditRecord,deleteRecord,addFlock,closeFlock,deleteFlock,';
    if (!rawSource.includes(exportNeedle)) throw new Error('Ponto de extensão do editor de lotes não encontrado.');
    let source = rawSource.replace(exportNeedle, exportNeedle + 'editFlock,');
    const financeGuardOld = "function renderSimulador(){\\n    const f=getFinancialData();";
    const financeGuardNew = "function renderSimulador(){\\n    if(!authorizedFinance())return `<p class=\\"p-6\\">Seu perfil não possui permissão para ver o simulador financeiro.</p>`;\\n    const f=getFinancialData();";
    if (!source.includes(financeGuardOld)) throw new Error('Proteção do simulador financeiro não pôde ser aplicada.');
    source = source.replace(financeGuardOld, financeGuardNew);
    const closedBalanceOld = " · Saldo registrado: ${brl(f.realizedBalance||0)}";
    const closedBalanceNew = "${authorizedFinance()?` · Saldo registrado: ${brl(f.realizedBalance||0)}`:``}";
    if (!source.includes(closedBalanceOld)) throw new Error('Proteção do saldo dos lotes encerrados não pôde ser aplicada.');
    source = source.replace(closedBalanceOld, closedBalanceNew);
    const moduleUrl = URL.createObjectURL(new Blob([source], { type: 'text/javascript' }));
    try { await import(moduleUrl); } finally { URL.revokeObjectURL(moduleUrl); }
    window.__gm4Ready = true;
    await window.GM4?.onHashChange(window.location.hash);
    window.GranjaModular?.renderApp();
    window.dispatchEvent(new Event('gm4-ready'));
  } catch (error) {
    console.error('[Granja Modular] Falha ao carregar módulo do Lote 4:', error);
    window.GranjaModular?.Services?.NotificationService?.toast?.('Falha ao carregar telas do Lote 4: ' + error.message, 'error');
    window.dispatchEvent(new CustomEvent('gm4-error', { detail: error }));
    window.dispatchEvent(new Event('gm4-ready'));
  }
})();
