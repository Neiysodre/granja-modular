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
    const attachmentAnchor = '  const Lot4 = {';
    const attachmentService = `  Services.AttachmentService = {
    async upload(recordId, file) {
      if (!state.farmId || !window.GranjaCloud?.configured) throw new Error('Firebase/Worker não configurados para anexos.');
      const asset = await window.GranjaCloud.uploadComprovante(state.farmId, file);
      return {
        url: asset.url,
        publicId: asset.publicId,
        name: file.name,
        type: file.type,
        size: asset.bytes || file.size,
        format: asset.format,
        uploadedAt: new Date().toISOString()
      };
    },
    async open(asset) {
      const rawUrl = typeof asset === 'string' ? asset : asset?.url || asset?.attachmentUrl;
      let url;
      try { url = new URL(rawUrl); } catch (_) { throw new Error('URL de comprovante inválida.'); }
      if (url.protocol !== 'https:' || url.hostname !== 'res.cloudinary.com') {
        throw new Error('O comprovante não pertence ao domínio HTTPS autorizado do Cloudinary.');
      }
      const opened = window.open(url.href, '_blank', 'noopener,noreferrer');
      if (!opened) throw new Error('O navegador bloqueou a abertura. Permita pop-ups para visualizar o comprovante.');
      return true;
    }
  };
`;
    if (!source.includes(attachmentAnchor)) throw new Error('Ponto de integração de anexos não encontrado.');
    source = source.replace(attachmentAnchor, attachmentService + attachmentAnchor);
    const financeGuardOld = "function renderSimulador(){\n    const f=getFinancialData();";
    const financeGuardNew = "function renderSimulador(){\n    if(!authorizedFinance())return `<p class=\"p-6\">Seu perfil não possui permissão para ver o simulador financeiro.</p>`;\n    const f=getFinancialData();";
    if (!source.includes(financeGuardOld)) throw new Error('Proteção do simulador financeiro não pôde ser aplicada.');
    source = source.replace(financeGuardOld, financeGuardNew);
    const closedBalanceOld = " · Saldo registrado: ${brl(f.realizedBalance||0)}";
    const closedBalanceNew = "${authorizedFinance()?` · Saldo registrado: ${brl(f.realizedBalance||0)}`:``}";
    if (!source.includes(closedBalanceOld)) throw new Error('Proteção do saldo dos lotes encerrados não pôde ser aplicada.');
    source = source.replace(closedBalanceOld, closedBalanceNew);
    const checklistOld = "try{const task=await Cloud.SanitaryBridge.add(state.farmId,{type:'vazio_sanitario',title:`Checklist de vazio sanitário · ${flock.nome}`,date:new Date().toISOString().slice(0,10),flockId:id,status:'pendente',notes:'Checklist iniciado automaticamente após o encerramento. Completar com o responsável técnico.'});state.sanitary.unshift(task);}\n      catch(e){notify('Lote encerrado; checklist sanitário não criado: '+e.message,'warning');}";
    const checklistNew = "try{const date=new Date().toISOString().slice(0,10);const items=[{title:'Remoção e destinação de resíduos',notes:'Registrar a remoção e destinação de cama/resíduos conforme plano sanitário e legislação aplicável.'},{title:'Limpeza das instalações',notes:'Executar e registrar a limpeza conforme orientação do responsável técnico e manual dos equipamentos.'},{title:'Desinfecção e controle de pragas',notes:'Produto, diluição e tempo de contato devem seguir o rótulo e a orientação do responsável técnico.'},{title:'Inspeção de equipamentos e instalações',notes:'Verificar bebedouros, comedouros, ventilação, integridade e pontos de acesso de pragas.'},{title:'Liberação do próximo alojamento',notes:'Registrar a duração do vazio sanitário e a liberação pelo responsável técnico antes de novo alojamento.'}];const tasks=await Promise.all(items.map(item=>Cloud.SanitaryBridge.add(state.farmId,{type:'vazio_sanitario',title:item.title+' · '+flock.nome,date,flockId:id,status:'pendente',notes:item.notes})));state.sanitary.unshift(...tasks);}catch(e){notify('Lote encerrado; checklist sanitário não criado integralmente: '+e.message,'warning');}";
    if (!source.includes(checklistOld)) throw new Error('O checklist inicial de vazio sanitário não foi localizado.');
    source = source.replace(checklistOld, checklistNew);
    const financeOwnerOld = "return state.isAdmin === true || state.member?.canViewFinancials === true;";
    const financeOwnerNew = "return state.isAdmin === true || state.member?.role === 'owner' || state.member?.canViewFinancials === true;";
    if (!source.includes(financeOwnerOld)) throw new Error('Proteção financeira de owner não localizada.');
    source = source.replace(financeOwnerOld, financeOwnerNew);
    const closedListOld = "Cloud.FlocksBridge.listClosed(farmId).catch(()=>[])";
    const closedListNew = "Cloud.FlocksBridge.listClosed(farmId,authorizedFinance()).catch(()=>[])";
    if (!source.includes(closedListOld)) throw new Error('Consulta de lotes encerrados não localizada.');
    source = source.replace(closedListOld, closedListNew);
    const localFinanceOld = "state.closedFlocks.unshift({...flock,...summary,status:'closed'});";
    const localFinanceNew = "const archived={...flock,...summary,status:'closed'};if(!authorizedFinance()){delete archived.sales;delete archived.expenses;delete archived.realizedBalance;}state.closedFlocks.unshift(archived);";
    if (!source.includes(localFinanceOld)) throw new Error('Resumo local do lote encerrado não localizado.');
    source = source.replace(localFinanceOld, localFinanceNew);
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
