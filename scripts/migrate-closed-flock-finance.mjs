import { applicationDefault, getApps, initializeApp } from 'firebase-admin/app';
import { FieldValue, getFirestore } from 'firebase-admin/firestore';

const projectId = process.env.FIREBASE_PROJECT_ID || process.env.GCLOUD_PROJECT;
if (!projectId) {
  throw new Error('Defina FIREBASE_PROJECT_ID com o ID do projeto Firebase.');
}
if (!process.env.GOOGLE_APPLICATION_CREDENTIALS) {
  throw new Error('Defina GOOGLE_APPLICATION_CREDENTIALS apontando para uma chave de Service Account com acesso de leitura/escrita ao Firestore.');
}

const app = getApps()[0] || initializeApp({
  credential: applicationDefault(),
  projectId
});
const db = getFirestore(app);
const financeFields = ['sales', 'expenses', 'realizedBalance', 'totalCost', 'custoAquisicao'];

function timestampMillis(value) {
  if (!value) return 0;
  if (typeof value.toMillis === 'function') return value.toMillis();
  if (value instanceof Date) return value.getTime();
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) ? parsed : 0;
}

function normalizedBarnName(value) {
  return String(value || '')
    .trim()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLocaleLowerCase('pt-BR')
    .replace(/[^a-z0-9_-]/g, '_');
}

function originalBarnName(flock) {
  return String(flock.galpao || flock.setor || '').trim();
}

function releaseTimestamp(flock) {
  const raw = flock.dataLiberacaoGalpao || flock.releaseDate;
  if (raw && typeof raw.toMillis === 'function') return raw;
  if (raw instanceof Date) return raw;
  if (raw) {
    const value = String(raw).trim();
    const dateOnly = value.match(/^(\d{4})-(\d{2})-(\d{2})$/);
    if (dateOnly) {
      const year = Number(dateOnly[1]), month = Number(dateOnly[2]), day = Number(dateOnly[3]);
      const date = new Date(Date.UTC(year, month - 1, day));
      if (date.getUTCFullYear() === year
          && date.getUTCMonth() === month - 1
          && date.getUTCDate() === day) {
        return new Date(Date.UTC(year, month - 1, day + 1, 2, 59, 59));
      }
      return null;
    }
    const parsed = Date.parse(value);
    if (Number.isFinite(parsed)) return new Date(parsed);
  }

  const closed = flock.dataEncerramento;
  const duration = Number(flock.vazioSanitarioDias || flock.durationDays || 0);
  if (closed && Number.isFinite(duration) && duration > 0) {
    const parts = String(closed).slice(0, 10).split('-').map(Number);
    if (parts.length === 3 && parts.every(Number.isFinite)) {
      // Encerramento + N dias, até 23:59:59 no fuso UTC-3.
      return new Date(Date.UTC(parts[0], parts[1] - 1, parts[2] + Math.ceil(duration) + 1, 2, 59, 59));
    }
  }
  return null;
}

function financeDestinationId(flock, fallbackId) {
  const originalId = String(flock.originalId || fallbackId);
  const cycleId = Number(flock.cycleId || 1);
  // Um arquivo já reaberto representa um ciclo passado. Nunca grave seu
  // snapshot como se fosse o financeiro do lote ativo atual.
  return flock.status === 'reaberto'
      || (flock.status !== 'closed' && flock.status !== 'encerrado' && Boolean(flock.reopenedAt))
    ? originalId + '__cycle_' + cycleId
    : originalId;
}

function mergeMissingFinanceFields(existing, source) {
  const output = {};
  for (const key of financeFields) {
    if (!Object.prototype.hasOwnProperty.call(existing, key)
        && source[key] !== null && source[key] !== undefined) {
      output[key] = source[key];
    }
  }
  return output;
}

async function migrateArchive(archiveRef) {
  return db.runTransaction(async (transaction) => {
    const archiveSnapshot = await transaction.get(archiveRef);
    if (!archiveSnapshot.exists) return 'missing';

    const archive = archiveSnapshot.data();
    const farmRef = archiveRef.parent.parent;
    const financeRef = farmRef.collection('closed_flock_finance')
      .doc(financeDestinationId(archive, archiveRef.id));
    const barnName = originalBarnName(archive);
    const barnKey = normalizedBarnName(barnName);
    const barnRef = barnKey
      ? farmRef.collection('flocks').doc('__barn_lock__' + barnKey)
      : null;

    const reads = [transaction.get(financeRef)];
    if (barnRef) reads.push(transaction.get(barnRef));
    const [financeSnapshot, barnSnapshot] = await Promise.all(reads);
    const existingFinance = financeSnapshot.exists ? financeSnapshot.data() : {};
    const financePatch = mergeMissingFinanceFields(existingFinance, archive);
    const sanitized = archive.financiallySanitized === true
      && financeFields.every((key) => archive[key] === null || archive[key] === undefined);

    if (Object.keys(financePatch).length) {
      transaction.set(financeRef, {
        ...financePatch,
        flockId: String(archive.originalId || archiveRef.id),
        cycleId: Number(archive.cycleId || 1),
        // Preserva a data da origem. Não use serverTimestamp: isso faria um
        // snapshot antigo parecer mais recente que a reabertura.
        updatedAt: existingFinance.updatedAt || archive.closedAt || archive.updatedAt
          || FieldValue.serverTimestamp(),
        updatedBy: existingFinance.updatedBy || 'firebase-admin-archive-migration'
      }, { merge: true });
    }

    if (!sanitized || (barnRef && !archive.barnLockId)) {
      transaction.update(archiveRef, {
        sales: null,
        expenses: null,
        realizedBalance: null,
        totalCost: null,
        custoAquisicao: null,
        ...(barnRef ? { barnLockId: barnRef.id } : {}),
        financiallySanitized: true,
        financialSanitizedAt: FieldValue.serverTimestamp(),
        updatedAt: archive.updatedAt || FieldValue.serverTimestamp()
      });
    }

    let barnOutcome = 'no-barn';
    if (barnRef && ['closed', 'encerrado'].includes(String(archive.status || '').toLowerCase())) {
      const releaseAt = releaseTimestamp(archive);
      const existingBarn = barnSnapshot?.exists ? barnSnapshot.data() : {};
      const oldUntil = timestampMillis(existingBarn.blockedUntil);
      const requestedUntil = timestampMillis(releaseAt);
      const keepOld = oldUntil > requestedUntil;
      transaction.set(barnRef, {
        tipo: 'manejo',
        recordLock: true,
        lockType: 'barn',
        barnName,
        revision: Number(existingBarn.revision || 0) + 1,
        blockedUntil: keepOld ? existingBarn.blockedUntil : (releaseAt || existingBarn.blockedUntil || null),
        blockedByFlockId: keepOld
          ? (existingBarn.blockedByFlockId || String(archive.originalId || archiveRef.id))
          : (releaseAt ? String(archive.originalId || archiveRef.id) : (existingBarn.blockedByFlockId || null)),
        activeFlockId: existingBarn.activeFlockId === String(archive.originalId || archiveRef.id)
          ? null
          : (existingBarn.activeFlockId || null),
        updatedAt: FieldValue.serverTimestamp(),
        updatedBy: 'firebase-admin-barn-migration'
      }, { merge: true });
      barnOutcome = releaseAt ? 'barn-release-backfilled' : 'barn-lock-backfilled';
    }

    if (sanitized && !Object.keys(financePatch).length && barnOutcome === 'no-barn') {
      return 'already-safe';
    }
    return Object.keys(financePatch).length
      ? (barnOutcome === 'no-barn' ? 'migrated-with-finance' : 'migrated-finance-and-barn')
      : (barnOutcome === 'no-barn' ? 'migrated-no-finance' : barnOutcome);
  });
}

async function migrateActiveFlock(flockRef) {
  return db.runTransaction(async (transaction) => {
    const flockSnapshot = await transaction.get(flockRef);
    if (!flockSnapshot.exists) return 'missing';

    const flock = flockSnapshot.data();
    const farmRef = flockRef.parent.parent;
    const destinationId = financeDestinationId(flock, flockRef.id);
    const financeRef = farmRef.collection('closed_flock_finance').doc(destinationId);
    const barnName = originalBarnName(flock);
    const barnKey = normalizedBarnName(barnName);
    const barnRef = barnKey
      ? farmRef.collection('flocks').doc('__barn_lock__' + barnKey)
      : null;

    const reads = [transaction.get(financeRef)];
    if (barnRef) reads.push(transaction.get(barnRef));
    const [financeSnapshot, barnSnapshot] = await Promise.all(reads);
    const existingFinance = financeSnapshot.exists ? financeSnapshot.data() : {};
    const financePatch = mergeMissingFinanceFields(existingFinance, flock);
    const sanitized = flock.financiallySanitized === true
      && financeFields.every((key) => flock[key] === null || flock[key] === undefined);

    if (Object.keys(financePatch).length) {
      transaction.set(financeRef, {
        ...financePatch,
        flockId: flockRef.id,
        cycleId: Number(flock.cycleId || 1),
        updatedAt: existingFinance.updatedAt || flock.updatedAt || FieldValue.serverTimestamp(),
        updatedBy: existingFinance.updatedBy || 'firebase-admin-active-flock-migration'
      }, { merge: true });
    }

    if (!sanitized || (barnRef && !flock.barnLockId)) {
      transaction.update(flockRef, {
        sales: null,
        expenses: null,
        realizedBalance: null,
        totalCost: null,
        custoAquisicao: null,
        ...(barnRef ? { barnLockId: barnRef.id } : {}),
        financiallySanitized: true,
        financialSanitizedAt: FieldValue.serverTimestamp(),
        // A data original do lote é preservada para não simular atividade atual.
        updatedAt: flock.updatedAt || FieldValue.serverTimestamp()
      });
    }

    let barnOutcome = 'no-barn';
    if (barnRef) {
      const existingBarn = barnSnapshot?.exists ? barnSnapshot.data() : {};
      const occupiedBy = String(existingBarn.activeFlockId || '');
      const blockedUntil = timestampMillis(existingBarn.blockedUntil);
      if (blockedUntil > Date.now()) {
        throw new Error('O lote ativo ' + flockRef.id + ' aponta para o galpão ' + barnName
          + ', que ainda está bloqueado até ' + new Date(blockedUntil).toISOString()
          + '. Resolva a ocupação/vazio sanitário antes de publicar as novas regras.');
      }
      if (occupiedBy && occupiedBy !== flockRef.id) {
        throw new Error('Conflito de ocupação: os lotes ' + occupiedBy + ' e ' + flockRef.id
          + ' usam o mesmo galpão ' + barnName + '. Resolva antes de publicar as novas regras.');
      }
      transaction.set(barnRef, {
        tipo: 'manejo',
        recordLock: true,
        lockType: 'barn',
        barnName,
        revision: Number(existingBarn.revision || 0) + 1,
        blockedUntil: existingBarn.blockedUntil || null,
        blockedByFlockId: existingBarn.blockedByFlockId || null,
        activeFlockId: flockRef.id,
        updatedAt: FieldValue.serverTimestamp(),
        updatedBy: 'firebase-admin-barn-migration'
      }, { merge: true });
      barnOutcome = 'barn-occupancy-backfilled';
    }

    if (sanitized && !Object.keys(financePatch).length && barnOutcome === 'no-barn') {
      return 'already-safe';
    }
    return Object.keys(financePatch).length ? 'active-finance-migrated' : barnOutcome;
  });
}

async function main() {
  let farms = 0;
  let archives = 0;
  let activeLots = 0;
  let financeDocumentsUpdated = 0;
  let alreadySafe = 0;
  let barnLocksBackfilled = 0;

  const farmsSnapshot = await db.collection('farms').get();
  for (const farmDocument of farmsSnapshot.docs) {
    farms += 1;

    // Primeiro migra arquivos: eles estabelecem eventuais bloqueios sanitários
    // antes que lotes ativos sejam marcados como ocupantes de um galpão.
    const archivesSnapshot = await farmDocument.ref.collection('closed_flocks').get();
    for (const archiveDocument of archivesSnapshot.docs) {
      archives += 1;
      const result = await migrateArchive(archiveDocument.ref);
      if (result === 'already-safe') alreadySafe += 1;
      if (String(result).includes('finance')) financeDocumentsUpdated += 1;
      if (String(result).includes('barn')) barnLocksBackfilled += 1;
    }

    const activeSnapshot = await farmDocument.ref.collection('flocks').get();
    for (const flockDocument of activeSnapshot.docs) {
      if (flockDocument.id.startsWith('__barn_lock__')
          || flockDocument.id.startsWith('__flock_lock__')) continue;
      activeLots += 1;
      const result = await migrateActiveFlock(flockDocument.ref);
      if (result === 'already-safe') alreadySafe += 1;
      if (String(result).includes('finance')) financeDocumentsUpdated += 1;
      if (String(result).includes('barn')) barnLocksBackfilled += 1;
    }

    // Publica o marcador apenas depois que arquivos e lotes ativos desta granja
    // passaram pela migração. As regras exigem essa confirmação para qualquer
    // escrita que atribua um galpão, evitando confiar em um lock parcial.
    await farmDocument.ref.collection('settings').doc('lot_lifecycle_migration').set({
      status: 'complete',
      version: 1,
      completedAt: FieldValue.serverTimestamp(),
      completedBy: 'firebase-admin-lifecycle-migration',
      activeLotsExamined: activeSnapshot.size,
      closedArchivesExamined: archivesSnapshot.size
    }, { merge: true });

  }

  process.stdout.write([
    'Migração concluída sem apagar valores protegidos mais recentes.',
    'Granjas: ' + farms,
    'Arquivos encerrados examinados: ' + archives,
    'Lotes ativos examinados: ' + activeLots,
    'Documentos financeiros migrados/atualizados: ' + financeDocumentsUpdated,
    'Locks de galpão criados/atualizados: ' + barnLocksBackfilled,
    'Documentos já seguros: ' + alreadySafe
  ].join('\n') + '\n');
}

main().catch((error) => {
  process.stderr.write('Falha na migração: ' + (error?.stack || error) + '\n');
  process.exitCode = 1;
});
