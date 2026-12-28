(async () => {
  window.__gmLegacyAttachmentService = window.__gmLegacyAttachmentService
    || window.GranjaModular?.Services?.AttachmentService || null;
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
    // O pacote legado continha um fetchLive antigo que sobrescrevia o WeatherService
    // completo definido em index.html após a inicialização do módulo.
    const cancelEditAnchor = '  const Lot4 = {';
    const cancelEditFunction = `  function cancelEditRecord() {
    state.editRecordId = null;
    GM.renderApp();
  }
`;
    if (!source.includes(cancelEditAnchor)) throw new Error('Ponto de integração do cancelamento de edição não encontrado.');
    if (!/\bfunction\s+cancelEditRecord\s*\(/.test(source)) {
      source = source.replace(cancelEditAnchor, cancelEditFunction + cancelEditAnchor);
    }
    const legacyWeatherStart = source.indexOf('  Services.WeatherService.fetchLive=');
    if (legacyWeatherStart >= 0) {
      const legacyWeatherEnd = source.indexOf('  async function saveLayers(){', legacyWeatherStart);
      if (legacyWeatherEnd < 0) throw new Error('Limite da sobrescrita legada do clima não encontrado.');
      source = source.slice(0, legacyWeatherStart) + source.slice(legacyWeatherEnd);
    }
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
      const rawUrl = typeof asset === 'string' && /^https?:\\/\\//i.test(asset)
        ? asset : asset?.url || asset?.attachmentUrl;
      if (rawUrl) {
        let url;
        try { url = new URL(rawUrl); } catch (_) { throw new Error('URL de comprovante inválida.'); }
        if (url.protocol !== 'https:' || url.hostname !== 'res.cloudinary.com') {
          throw new Error('O comprovante não pertence ao domínio HTTPS autorizado do Cloudinary.');
        }
        window.open(url.href, '_blank', 'noopener,noreferrer');
        return true;
      }
      const path = typeof asset === 'string' ? asset : asset?.path;
      if (!state.farmId || typeof path !== 'string' || path.indexOf(String(state.farmId) + '/') !== 0) {
        throw new Error('Caminho de anexo legado inválido.');
      }
      const legacy = window.__gmLegacyAttachmentService;
      if (typeof legacy?.download !== 'function') throw new Error('O armazenamento legado do Supabase não está disponível.');
      const blob = await legacy.download(path);
      const objectUrl = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = objectUrl;
      link.download = asset && typeof asset === 'object' && asset.name ? asset.name : 'anexo';
      document.body.appendChild(link); link.click(); link.remove();
      setTimeout(() => URL.revokeObjectURL(objectUrl), 30000);
      return true;
    },
    async download(path) {
      const legacy = window.__gmLegacyAttachmentService;
      if (typeof legacy?.download !== 'function') throw new Error('O armazenamento legado do Supabase não está disponível.');
      return legacy.download(path);
    },
    async remove(paths) {
      const legacy = window.__gmLegacyAttachmentService;
      if (typeof legacy?.remove !== 'function') throw new Error('A exclusão do armazenamento legado do Supabase não está disponível.');
      return legacy.remove(paths);
    }
  };
`;
    if (!source.includes(attachmentAnchor)) throw new Error('Ponto de integração de anexos não encontrado.');
    source = source.replace(attachmentAnchor, attachmentService + attachmentAnchor);
    const attachmentListOld = "        const attachments=Array.isArray(r.anexos)?r.anexos:[];";
    const attachmentListNew = "        const attachments=(Array.isArray(r.anexos)?r.anexos:[]).filter(a=>a&&((typeof a.path==='string'&&a.path)||String(a.url||a.attachmentUrl||'').startsWith('https://res.cloudinary.com/')));\n        if(!attachments.length&&String(r.attachmentUrl||'').startsWith('https://res.cloudinary.com/'))attachments.push({url:r.attachmentUrl,name:'Comprovante'});";
    if (!source.includes(attachmentListOld)) throw new Error('Lista de anexos do histórico não localizada.');
    source = source.replace(attachmentListOld, attachmentListNew);
    const attachmentMergeOld = "const updated={...record,anexos:[...(record.anexos||[]),...uploads],attachmentUrl:uploads[uploads.length-1].url,updatedAt:new Date().toISOString()};";
    const attachmentMergeNew = "const previousAttachments=Array.isArray(record.anexos)?record.anexos:(String(record.attachmentUrl||'').startsWith('https://res.cloudinary.com/')?[{url:record.attachmentUrl,name:'Comprovante'}]:[]);const updated={...record,anexos:[...previousAttachments,...uploads],attachmentUrl:uploads[uploads.length-1].url,updatedAt:new Date().toISOString()};";
    if (!source.includes(attachmentMergeOld)) throw new Error('Persistência de anexos do registro não localizada.');
    source = source.replace(attachmentMergeOld, attachmentMergeNew);
    const attachmentLabelOld = "${esc(a.name||'Abrir comprovante')} ↗</button>`).join('')}";
    const attachmentLabelNew = "${esc(a.name||'Abrir comprovante')}${a.type||a.format?` · ${esc(a.type||a.format)}`:''} ↗</button>`).join('')}";
    if (!source.includes(attachmentLabelOld)) throw new Error('Botão de abertura de anexo não localizado.');
    source = source.replace(attachmentLabelOld, attachmentLabelNew);
    const deleteRecordOld = "  async function deleteRecord(id){\n    const record=state.registros.find(r=>r.id===id);if(!record)return;\n    if(!window.confirm('Excluir este lançamento? Os arquivos do Cloudinary não são apagados automaticamente.'))return;\n    try{await Services.DataService.remove('records',id);state.registros=state.registros.filter(r=>r.id!==id);notify('Lançamento excluído.','success');GM.renderApp();}\n    catch(e){notify('Falha ao excluir: '+e.message,'error');}\n  }";
    const deleteRecordNew = "  async function deleteRecord(id){\n    const record=state.registros.find(r=>r.id===id);if(!record)return;\n    if(!window.confirm('Excluir este lançamento? Os arquivos do Cloudinary não são apagados automaticamente.'))return;\n    const legacyPaths=(Array.isArray(record.anexos)?record.anexos:[]).filter(a=>a&&typeof a.path==='string'&&a.path.indexOf(String(state.farmId)+'/')===0).map(a=>a.path);\n    try{\n      await Services.DataService.remove('records',id);\n      state.registros=state.registros.filter(r=>r.id!==id);\n      let cleanupError=null;\n      if(legacyPaths.length){try{await Services.AttachmentService.remove(legacyPaths);}catch(error){cleanupError=error;}}\n      notify(cleanupError?'Lançamento excluído, mas os anexos legados do Supabase não foram removidos: '+cleanupError.message:'Lançamento excluído. Anexos do Cloudinary permanecem armazenados.',cleanupError?'warning':'success');\n      GM.renderApp();\n    }catch(e){notify('Falha ao excluir: '+e.message,'error');}\n  }";
    if (!source.includes(deleteRecordOld)) throw new Error('Rotina de exclusão de lançamento não localizada.');
    source = source.replace(deleteRecordOld, deleteRecordNew);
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
