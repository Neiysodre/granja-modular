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

async function migrateArchive(archiveRef) {
  return db.runTransaction(async (transaction) => {
    const archiveSnapshot = await transaction.get(archiveRef);
    if (!archiveSnapshot.exists) return 'missing';

    const archive = archiveSnapshot.data();
    if (archive.financiallySanitized === true
        && financeFields.every((key) => archive[key] === null || archive[key] === undefined)) {
      return 'already-safe';
    }

    const finance = {};
    for (const key of financeFields) {
      if (archive[key] !== null && archive[key] !== undefined) {
        finance[key] = archive[key];
      }
    }

    const financeRef = archiveRef.parent.parent
      .collection('closed_flock_finance')
      .doc(String(archive.originalId || archiveRef.id));

    if (Object.keys(finance).length) {
      transaction.set(financeRef, {
        ...finance,
        flockId: String(archive.originalId || archiveRef.id),
        cycleId: Number(archive.cycleId || 1),
        updatedAt: FieldValue.serverTimestamp(),
        updatedBy: 'firebase-admin-archive-migration'
      }, { merge: true });
    }

    transaction.update(archiveRef, {
      sales: null,
      expenses: null,
      realizedBalance: null,
      totalCost: null,
      custoAquisicao: null,
      financiallySanitized: true,
      financialSanitizedAt: FieldValue.serverTimestamp(),
      updatedAt: FieldValue.serverTimestamp()
    });
    return Object.keys(finance).length ? 'migrated-with-finance' : 'migrated-no-finance';
  });
}

async function migrateActiveFlock(flockRef) {
  return db.runTransaction(async (transaction) => {
    const flockSnapshot = await transaction.get(flockRef);
    if (!flockSnapshot.exists) return 'missing';
    const flock = flockSnapshot.data();
    if (flock.financiallySanitized === true
        && financeFields.every((key) => flock[key] === null || flock[key] === undefined)) {
      return 'already-safe';
    }

    const finance = {};
    for (const key of financeFields) {
      if (flock[key] !== null && flock[key] !== undefined) finance[key] = flock[key];
    }
    const financeRef = flockRef.parent.parent
      .collection('closed_flock_finance')
      .doc(flockRef.id);
    if (Object.keys(finance).length) {
      transaction.set(financeRef, {
        ...finance,
        flockId: flockRef.id,
        cycleId: Number(flock.cycleId || 1),
        updatedAt: FieldValue.serverTimestamp(),
        updatedBy: 'firebase-admin-active-flock-migration'
      }, { merge: true });
    }
    transaction.update(flockRef, {
      sales: null,
      expenses: null,
      realizedBalance: null,
      totalCost: null,
      custoAquisicao: null,
      financiallySanitized: true,
      financialSanitizedAt: FieldValue.serverTimestamp(),
      updatedAt: FieldValue.serverTimestamp()
    });
    return Object.keys(finance).length ? 'migrated-with-finance' : 'migrated-no-finance';
  });
}

async function main() {
  let farms = 0;
  let archives = 0;
  let migratedWithFinance = 0;
  let migratedWithoutFinance = 0;
  let alreadySafe = 0;
  let activeLots = 0;
  let activeLotsWithFinance = 0;

  const farmsSnapshot = await db.collection('farms').get();
  for (const farmDocument of farmsSnapshot.docs) {
    farms += 1;
    const archivesSnapshot = await farmDocument.ref.collection('closed_flocks').get();
    for (const archiveDocument of archivesSnapshot.docs) {
      archives += 1;
      const result = await migrateArchive(archiveDocument.ref);
      if (result === 'migrated-with-finance') migratedWithFinance += 1;
      else if (result === 'migrated-no-finance') migratedWithoutFinance += 1;
      else if (result === 'already-safe') alreadySafe += 1;
    }

    const activeSnapshot = await farmDocument.ref.collection('flocks').get();
    for (const flockDocument of activeSnapshot.docs) {
      if (flockDocument.id.startsWith('__barn_lock__')
          || flockDocument.id.startsWith('__flock_lock__')) continue;
      activeLots += 1;
      const result = await migrateActiveFlock(flockDocument.ref);
      if (result === 'migrated-with-finance') activeLotsWithFinance += 1;
    }


  }

  process.stdout.write([
    'Migração de arquivos concluída.',
    'Granjas: ' + farms,
    'Lotes ativos examinados: ' + activeLots,
    'Lotes ativos com valores financeiros movidos: ' + activeLotsWithFinance,
    'Arquivos encerrados examinados: ' + archives,
    'Arquivos com valores financeiros movidos: ' + migratedWithFinance,
    'Arquivos sem valores financeiros marcados como seguros: ' + migratedWithoutFinance,
    'Arquivos já seguros: ' + alreadySafe
  ].join('\n') + '\n');
}

main().catch((error) => {
  process.stderr.write('Falha na migração: ' + (error?.stack || error) + '\n');
  process.exitCode = 1;
});
