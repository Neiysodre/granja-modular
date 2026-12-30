// Granja Modular - Ponte Firebase (Firebase Web SDK 11.1.0)
// Carregue este arquivo como módulo ES depois de firebase-config.js.
// A configuração ausente ou incompleta mantém o app em Modo Demo: nenhuma escrita falsa é feita.

import { initializeApp, getApps } from 'https://www.gstatic.com/firebasejs/11.1.0/firebase-app.js';
import {
  getAuth, onAuthStateChanged, createUserWithEmailAndPassword,
  signInWithEmailAndPassword, GoogleAuthProvider, signInWithPopup,
  sendPasswordResetEmail, verifyPasswordResetCode, confirmPasswordReset, signOut, updateProfile
} from 'https://www.gstatic.com/firebasejs/11.1.0/firebase-auth.js';
import {
  getFirestore, doc, collection, collectionGroup, getDoc, getDocs,
  setDoc, addDoc, updateDoc, deleteDoc, query, where, orderBy, limit,
  onSnapshot, writeBatch, runTransaction, serverTimestamp, Timestamp
} from 'https://www.gstatic.com/firebasejs/11.1.0/firebase-firestore.js';

const SDK_VERSION = '11.1.0';
const CFG = window.GRANJA_CLOUD_CONFIG || {};
const FIREBASE_CFG = CFG.firebase || {};
const STARTER_METRICS = Object.freeze([
  'temperature_c', 'humidity_pct', 'pressure_hpa',
  'water_level_pct', 'ac_ok', 'battery_pct'
]);
const ADVANCED_METRICS = Object.freeze([
  'temp_fundo_c', 'temp_agua_c', 'amonia_ppm',
  'co2_ppm', 'umid_cama_pct', 'vazao_lh'
]);
const ALL_METRICS = Object.freeze([...STARTER_METRICS, ...ADVANCED_METRICS]);
const FARM_SUBCOLLECTIONS = Object.freeze([
  'members', 'settings', 'flocks', 'records', 'relays',
  'sensor_latest', 'sensor_history', 'sanitary', 'closed_flocks',
  'closed_flock_finance', 'limits', 'telemetry'
]);

function looksConfigured(value) {
  return typeof value === 'string'
    && value.trim().length > 0
    && !/PREENCHER|SEU_PROJETO|SEU_SUBDOMINIO|YOUR_|CHANGE_ME/i.test(value);
}

const FIREBASE_READY = [
  FIREBASE_CFG.apiKey,
  FIREBASE_CFG.authDomain,
  FIREBASE_CFG.projectId,
  FIREBASE_CFG.appId
].every(looksConfigured);

let app = null;
let auth = null;
let db = null;
let activeContext = null;
let pendingWorkspaceMetadata = null;

if (FIREBASE_READY) {
  app = getApps().length ? getApps()[0] : initializeApp(FIREBASE_CFG);
  auth = getAuth(app);
  db = getFirestore(app);
}

function assertCloudReady() {
  if (!FIREBASE_READY || !auth || !db) {
    throw new Error(
      'Modo Demo: Firebase ainda não foi configurado. Copie firebase-config.example.js para firebase-config.js e preencha a configuração pública do Firebase Web.'
    );
  }
}

function assertFarmId(farmId) {
  const value = String(farmId || '').trim();
  if (!value || value.length > 128 || /[/.#\[\]]/.test(value)) {
    throw new Error('Identificador de granja inválido.');
  }
  return value;
}

function farmDoc(farmId, ...segments) {
  return doc(db, 'farms', assertFarmId(farmId), ...segments);
}

function snapshotObject(snapshot) {
  if (!snapshot || !snapshot.exists()) return null;
  return { id: snapshot.id, ...snapshot.data() };
}

function docsArray(snapshot) {
  return snapshot.docs.map((item) => ({ id: item.id, ...item.data() }));
}

function timestampToMillis(value) {
  if (!value) return 0;
  if (value instanceof Timestamp) return value.toMillis();
  if (typeof value.toMillis === 'function') return value.toMillis();
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) ? parsed : 0;
}

function safeText(value, fallback = '') {
  return String(value ?? fallback).trim();
}

function normalizeFlockBarnFields(data = {}) {
  const normalized = { ...data };
  if (Object.prototype.hasOwnProperty.call(normalized, 'galpao')) {
    normalized.galpao = safeText(normalized.galpao);
  }
  if (Object.prototype.hasOwnProperty.call(normalized, 'setor')) {
    normalized.setor = safeText(normalized.setor);
  }
  return normalized;
}

function flockBarnName(flock) {
  return safeText(flock?.galpao) || safeText(flock?.setor);
}

function normalizeMetricList(metrics, fallback = STARTER_METRICS) {
  const source = Array.isArray(metrics) ? metrics : fallback;
  return [...new Set(source.map((item) => String(item)).filter((item) => ALL_METRICS.includes(item)))];
}

function workerEndpoint(path) {
  const base = safeText(CFG.workerUrl).replace(/\/+$/, '');
  if (!/^https:\/\//i.test(base)) {
    throw new Error('URL HTTPS do Cloudflare Worker não configurada em firebase-config.js.');
  }
  return base + path;
}

async function workerPost(path, payload) {
  const user = auth.currentUser;
  if (!user) throw new Error('Faça login antes de chamar o serviço seguro.');
  const idToken = await user.getIdToken();
  const response = await fetch(workerEndpoint(path), {
    method: 'POST',
    headers: {
      authorization: 'Bearer ' + idToken,
      'content-type': 'application/json'
    },
    body: JSON.stringify(payload)
  });
  const result = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error(result.error || 'O Worker recusou a solicitação (HTTP ' + response.status + ').');
  }
  return result;
}

async function getFarmMember(farmId, uid) {
  const memberSnapshot = await getDoc(farmDoc(farmId, 'members', uid));
  return snapshotObject(memberSnapshot);
}

async function lookupMembershipByUid(uid) {
  const membershipQuery = query(
    collectionGroup(db, 'members'),
    where('uid', '==', uid),
    limit(10)
  );
  const result = await getDocs(membershipQuery);
  if (!result.empty) {
    const found = result.docs.find((item) => item.ref.parent.parent);
    if (found) {
      return {
        farmId: found.ref.parent.parent.id,
        member: { id: found.id, ...found.data() }
      };
    }
  }
  return null;
}

async function ensureUserWorkspaceInternal(user, metadata = {}) {
  assertCloudReady();
  if (!user || !user.uid) throw new Error('Usuário Firebase inválido.');

  const userRef = doc(db, 'users', user.uid);
  const userSnapshot = await getDoc(userRef);
  const userProfile = userSnapshot.exists() ? userSnapshot.data() : {};
  let farmId = safeText(userProfile.farmId);
  let member = null;

  if (farmId) {
    member = await getFarmMember(farmId, user.uid);
  }

  if (!member) {
    const membership = await lookupMembershipByUid(user.uid);
    if (membership) {
      farmId = membership.farmId;
      member = membership.member;
    }
  }

  if (!member && farmId) {
    const farmRef = doc(db, 'farms', farmId);
    const existingFarm = await getDoc(farmRef);
    if (existingFarm.exists() && existingFarm.data().ownerId === user.uid) {
      const memberRef = farmDoc(farmId, 'members', user.uid);
      const memberData = {
        uid: user.uid,
        role: 'owner',
        canViewFinancials: true,
        canControlRelays: true,
        allowedMetrics: [...STARTER_METRICS],
        createdAt: serverTimestamp()
      };
      await setDoc(memberRef, memberData);
      member = { id: user.uid, ...memberData };
    } else {
      throw new Error(
        'O perfil do usuário aponta para uma granja sem associação válida. Corrija a associação no Firebase Console antes de criar outra granja.'
      );
    }
  }

  if (!member) {
    farmId = doc(collection(db, 'farms')).id;
    const farmName = safeText(metadata.farm_name || user.displayName, 'Minha granja');
    const city = safeText(metadata.city, 'São Luís - MA');
    const farmRef = doc(db, 'farms', farmId);
    const memberRef = farmDoc(farmId, 'members', user.uid);
    const settingsRef = farmDoc(farmId, 'settings', 'general');
    const batch = writeBatch(db);

    batch.set(farmRef, {
      name: farmName,
      city: city,
      ownerId: user.uid,
      plan: 'beta',
      active: true,
      farmAllowedMetrics: [...STARTER_METRICS],
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp()
    });

    batch.set(memberRef, {
      uid: user.uid,
      role: 'owner',
      canViewFinancials: true,
      canControlRelays: true,
      allowedMetrics: [...STARTER_METRICS],
      createdAt: serverTimestamp()
    });

    batch.set(settingsRef, {
      granjaNome: farmName,
      cidade: city,
      perfil: null,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp()
    });

    if (!userSnapshot.exists()) {
      batch.set(userRef, {
        uid: user.uid,
        name: safeText(user.displayName || metadata.name, user.email || 'Produtor'),
        email: safeText(user.email),
        farmId: farmId,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp()
      });
    }

    await batch.commit();
    member = {
      id: user.uid,
      uid: user.uid,
      role: 'owner',
      canViewFinancials: true,
      canControlRelays: true,
      allowedMetrics: [...STARTER_METRICS]
    };
  } else if (!userSnapshot.exists()) {
    await setDoc(userRef, {
      uid: user.uid,
      name: safeText(user.displayName || metadata.name, user.email || 'Produtor'),
      email: safeText(user.email),
      farmId: farmId,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp()
    });
  }

  const [farmSnapshot, adminSnapshot] = await Promise.all([
    getDoc(doc(db, 'farms', farmId)),
    getDoc(doc(db, 'platform_admins', user.uid))
  ]);

  if (!farmSnapshot.exists()) {
    throw new Error('A granja vinculada ao usuário não existe no Firestore.');
  }

  const farm = snapshotObject(farmSnapshot);
  const isAdmin = adminSnapshot.exists() && adminSnapshot.data().active === true;
  activeContext = { user, farmId, isAdmin, member, farm };
  return activeContext;
}

// Impede dois bootstraps concorrentes quando signUp e onAuthStateChanged
// notificam a mesma sessão quase ao mesmo tempo.
const workspaceTasks = new Map();

function ensureUserWorkspace(user, metadata = {}) {
  assertCloudReady();
  if (!user || !user.uid) {
    return Promise.reject(new Error('Usuário Firebase inválido.'));
  }

  const existing = workspaceTasks.get(user.uid);
  if (existing) return existing;

  const task = ensureUserWorkspaceInternal(user, metadata)
    .finally(() => workspaceTasks.delete(user.uid));
  workspaceTasks.set(user.uid, task);
  return task;
}

function requireCurrentUser() {
  assertCloudReady();
  if (!auth.currentUser) throw new Error('Nenhum usuário autenticado.');
  return auth.currentUser;
}

const AuthBridge = {
  onChange(callback, onError = null) {
    assertCloudReady();
    if (typeof callback !== 'function') throw new TypeError('onChange precisa receber uma função.');
    return onAuthStateChanged(auth, async (user) => {
      if (!user) {
        activeContext = null;
        callback(null);
        return;
      }
      try {
        const context = await ensureUserWorkspace(user, pendingWorkspaceMetadata || {});
        callback(context);
      } catch (error) {
        activeContext = null;
        if (typeof onError === 'function') onError(error);
        else callback({ user, farmId: null, isAdmin: false, member: null, farm: null, error });
      }
    });
  },

  async signUp({ name, email, password, farmName, city, termsAccepted = false }) {
    assertCloudReady();
    if (!safeText(email) || !password || String(password).length < 8) {
      throw new Error('Informe um e-mail válido e uma senha com pelo menos 8 caracteres.');
    }
    if (termsAccepted !== true) {
      throw new Error('É necessário aceitar os Termos de Uso e a Política de Privacidade/LGPD.');
    }
    const metadata = {
      name: safeText(name),
      farm_name: safeText(farmName, 'Minha granja'),
      city: safeText(city, 'São Luís - MA')
    };
    pendingWorkspaceMetadata = metadata;
    try {
      const credentials = await createUserWithEmailAndPassword(auth, email.trim(), password);
      if (name) {
        await updateProfile(credentials.user, { displayName: safeText(name) });
      }
      const context = await ensureUserWorkspace(credentials.user, metadata);
      await setDoc(doc(db, 'users', credentials.user.uid), {
        termsAccepted: true,
        termsVersion: '2026-12-27',
        termsAcceptedAt: serverTimestamp(),
        updatedAt: serverTimestamp()
      }, { merge: true });
      return context;
    } finally {
      pendingWorkspaceMetadata = null;
    }
  },

  async ensureUserWorkspace(user = auth && auth.currentUser, metadata = {}) {
    assertCloudReady();
    if (!user) throw new Error('Nenhum usuário autenticado para preparar o workspace.');
    return ensureUserWorkspace(user, metadata);
  },

  async signIn(email, password) {
    assertCloudReady();
    const credentials = await signInWithEmailAndPassword(auth, safeText(email), password);
    return ensureUserWorkspace(credentials.user);
  },

  async signInGoogle() {
    assertCloudReady();
    const provider = new GoogleAuthProvider();
    provider.setCustomParameters({ prompt: 'select_account' });
    const credentials = await signInWithPopup(auth, provider);
    return ensureUserWorkspace(credentials.user);
  },

  async resetPassword(email) {
    assertCloudReady();
    await sendPasswordResetEmail(auth, safeText(email), {
      url: window.location.href.split('#')[0],
      handleCodeInApp: false
    });
    return true;
  },

  async verifyPasswordResetCode(code) {
    assertCloudReady();
    return verifyPasswordResetCode(auth, safeText(code));
  },

  async completePasswordReset(code, newPassword) {
    assertCloudReady();
    if (String(newPassword || '').length < 8) {
      throw new Error('A nova senha deve ter pelo menos 8 caracteres.');
    }
    await confirmPasswordReset(auth, safeText(code), String(newPassword));
    return true;
  },

  async signOut() {
    assertCloudReady();
    await signOut(auth);
    activeContext = null;
    return true;
  },

  async getIdToken(forceRefresh = false) {
    return requireCurrentUser().getIdToken(Boolean(forceRefresh));
  },

  currentUser() {
    return auth ? auth.currentUser : null;
  },

  currentContext() {
    return activeContext;
  }
};

const SensorBridge = {
  subscribeLatest(farmId, allowedMetrics, isAdmin, onData, onError = null) {
    assertCloudReady();
    assertFarmId(farmId);
    const metrics = normalizeMetricList(allowedMetrics, isAdmin ? ALL_METRICS : STARTER_METRICS);
    const latest = {};
    const unsubscribers = metrics.map((metricKey) => onSnapshot(
      collection(db, 'farms', farmId, 'sensor_latest', metricKey, 'devices'),
      (snapshot) => {
        snapshot.docChanges().forEach((change) => {
          const reading = { id: change.doc.id, ...change.doc.data() };
          const key = String(reading.deviceUid || change.doc.id) + ':' + metricKey;
          if (change.type === 'removed') delete latest[key];
          else latest[key] = reading;
        });
        onData({ ...latest });
      },
      (error) => {
        if (typeof onError === 'function') onError(error, metricKey);
        // Revogação de permissão não deve derrubar as assinaturas restantes.
      }
    ));
    return () => unsubscribers.forEach((unsubscribe) => unsubscribe());
  },

  async fetchHistory(farmId, allowedMetrics, isAdmin, maxItemsPerMetric = 100) {
    assertCloudReady();
    assertFarmId(farmId);
    const metrics = normalizeMetricList(allowedMetrics, isAdmin ? ALL_METRICS : STARTER_METRICS);
    const perMetricLimit = Math.min(1000, Math.max(1, Number(maxItemsPerMetric) || 100));
    const tasks = metrics.map((metricKey) => getDocs(query(
      collection(db, 'farms', farmId, 'sensor_history'),
      where('metricKey', '==', metricKey),
      orderBy('createdAt', 'desc'),
      limit(perMetricLimit)
    )).then((snapshot) => docsArray(snapshot)));

    const settled = await Promise.allSettled(tasks);
    const merged = [];
    settled.forEach((result) => {
      if (result.status === 'fulfilled') merged.push(...result.value);
    });
    merged.sort((a, b) => timestampToMillis(b.createdAt) - timestampToMillis(a.createdAt));
    return merged;
  },

  subscribeDevice(deviceUid, onData, onError = null) {
    assertCloudReady();
    const ref = doc(db, 'devices', safeText(deviceUid));
    return onSnapshot(ref, (snapshot) => {
      onData(snapshotObject(snapshot));
    }, (error) => {
      if (typeof onError === 'function') onError(error);
    });
  },

  async listFarmDevices(farmId) {
    assertCloudReady();
    const result = await getDocs(query(
      collection(db, 'devices'),
      where('farmId', '==', assertFarmId(farmId))
    ));
    return docsArray(result).map((device) => ({
      ...device,
      online: timestampToMillis(device.lastSeenAt) > 0
        && Date.now() - timestampToMillis(device.lastSeenAt) <= 5 * 60 * 1000
    }));
  },

  subscribeRelays(farmId, onData, onError = null) {
    assertCloudReady();
    const ref = collection(db, 'farms', assertFarmId(farmId), 'relays');
    return onSnapshot(ref, (snapshot) => onData(docsArray(snapshot)), (error) => {
      if (typeof onError === 'function') onError(error);
    });
  },

  async setRelayState(farmId, relayId, desiredOn, uid) {
    assertCloudReady();
    if (CFG.relayTransport === 'emqx') {
      if (window.GranjaEmqx && typeof window.GranjaEmqx.setRelayState === 'function') {
        return window.GranjaEmqx.setRelayState({ farmId, relayId, desiredOn, uid });
      }
      throw new Error('Transporte EMQX está selecionado, mas o adaptador EMQX da Fase 2 ainda não foi configurado. Nenhum comando foi enviado.');
    }
    await updateDoc(farmDoc(farmId, 'relays', safeText(relayId)), {
      desiredOn: Boolean(desiredOn),
      mode: 'manual',
      updatedAt: serverTimestamp(),
      updatedBy: safeText(uid || requireCurrentUser().uid)
    });
    return true;
  }
};

function flockRecordLockRef(farmId, flockId) {
  return farmDoc(farmId, 'flocks', '__flock_lock__' + safeText(flockId));
}

function barnRecordLockRef(farmId, barnName) {
  const normalized = safeText(barnName)
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLocaleLowerCase('pt-BR')
    .replace(/[^a-z0-9_-]/g, '_');
  if (!normalized || normalized.length > 100) return null;
  return farmDoc(farmId, 'flocks', '__barn_lock__' + normalized);
}

function isVacancyActive(lockData) {
  if (!lockData?.blockedUntil) return false;
  const value = lockData.blockedUntil instanceof Date
    ? lockData.blockedUntil.getTime()
    : timestampToMillis(lockData.blockedUntil);
  return value > Date.now();
}

function isClosedFlockStatus(value) {
  return ['closed', 'encerrado'].includes(String(value || '').trim().toLowerCase());
}

function isLifecycleMutationBlocked(flock) {
  return isClosedFlockStatus(flock?.status)
    || ['closing', 'deleting'].includes(String(flock?.lifecycleStatus || '').toLowerCase());
}

function canViewFinancialsInCurrentContext() {
  return activeContext?.isAdmin === true
    || activeContext?.member?.role === 'owner'
    || activeContext?.member?.canViewFinancials === true
    || Boolean(activeContext?.user?.uid
      && activeContext?.farm?.ownerId === activeContext.user.uid);
}

function canManageFlockDataInCurrentContext() {
  // Espelha canManageFlockData das regras: admin, proprietário real ou operador.
  return activeContext?.isAdmin === true
    || activeContext?.member?.role === 'operator'
    || Boolean(activeContext?.user?.uid
      && activeContext?.farm?.ownerId === activeContext.user.uid);
}

function buildFlockNormalizationPlan(safeFarmId, flockId, flock, lockSnapshot, barnSnapshot) {
  const lock = lockSnapshot?.exists() ? lockSnapshot.data() : {};
  const cycleId = Number(lock.cycleId || flock.cycleId || 1);
  const revision = Number(lock.revision || 0);
  if (!Number.isInteger(cycleId) || cycleId < 1) {
    throw new Error('O metadado cycleId deste lote está inválido; atualize o cadastro antes de lançar.');
  }
  if (!Number.isInteger(revision) || revision < 0) {
    throw new Error('A revisão do lock deste lote está inválida; atualize o cadastro antes de lançar.');
  }

  const assignedBarnName = flockBarnName(flock);
  const barnRef = flock.barnLockId
    ? farmDoc(safeFarmId, 'flocks', safeText(flock.barnLockId))
    : (assignedBarnName ? barnRecordLockRef(safeFarmId, assignedBarnName) : null);
  const barn = barnSnapshot?.exists() ? barnSnapshot.data() : {};
  const canNormalizeBarnAssignment = Boolean(assignedBarnName && barnRef);
  const hasOrphanedBarnLock = Boolean(!assignedBarnName && flock.barnLockId);
  const barnFieldsNeedNormalization = Boolean(assignedBarnName) && (
    (typeof flock.galpao === 'string' && flock.galpao !== safeText(flock.galpao))
    || (typeof flock.setor === 'string' && flock.setor !== safeText(flock.setor))
  );
  const shouldNormalizeFlock = Boolean(!hasOrphanedBarnLock && (
    flock.lifecycleStatus !== 'active'
    || !Number.isInteger(flock.cycleId)
    || Number(flock.cycleId) !== cycleId
    || (canNormalizeBarnAssignment && flock.barnLockId !== barnRef.id)
    || barnFieldsNeedNormalization
  ));
  const shouldRepairBarn = Boolean(canNormalizeBarnAssignment && (
    !barnSnapshot?.exists()
    || barn.barnName !== assignedBarnName
    || barn.activeFlockId !== flockId
  ));
  const shouldCreateLock = !lockSnapshot?.exists();

  return {
    lock,
    cycleId,
    revision,
    assignedBarnName,
    barnRef,
    barn,
    canNormalizeBarnAssignment,
    shouldNormalizeFlock,
    shouldRepairBarn,
    shouldCreateLock,
    needsPreRepair: Boolean(shouldNormalizeFlock || shouldRepairBarn || shouldCreateLock)
  };
}

function assertBarnReadyForFlock(flockId, barn, shouldCheck) {
  if (!shouldCheck) return;
  if (barn.activeFlockId && barn.activeFlockId !== flockId) {
    throw new Error('O galpão já está ocupado pelo lote ' + barn.activeFlockId + '.');
  }
  if (isVacancyActive(barn)) {
    const until = barn.blockedUntil?.toDate ? barn.blockedUntil.toDate() : new Date(barn.blockedUntil);
    throw new Error('Este galpão está em vazio sanitário até ' + until.toLocaleDateString('pt-BR') + '.');
  }
}

// barnIsAvailable() nas Security Rules consulta o estado anterior à transação (get/exists).
// Portanto, normalizações de lote/galpão e criação inicial do lock precisam ser confirmadas
// em uma transação prévia antes de criar ou atualizar registros vinculados.
async function ensureFlockReadyForRecordWrite(safeFarmId, flockId, user, options = {}) {
  if (!canManageFlockDataInCurrentContext()) return false;
  const flockRef = farmDoc(safeFarmId, 'flocks', flockId);
  const lockRef = flockRecordLockRef(safeFarmId, flockId);
  let repaired = false;

  await runTransaction(db, async (transaction) => {
    const [flockSnapshot, lockSnapshot] = await Promise.all([
      transaction.get(flockRef),
      transaction.get(lockRef)
    ]);
    if (!flockSnapshot.exists()) return;

    const flock = flockSnapshot.data();
    if (isLifecycleMutationBlocked(flock)) return;
    const lock = lockSnapshot.exists() ? lockSnapshot.data() : {};
    if (lock.status === 'closed') return;

    if (options.recordToValidate) {
      const targetCycleId = Number(lock.cycleId || flock.cycleId || 1);
      const recordCycleId = recordCycleNumber(options.recordToValidate);
      const cycleStartedAt = timestampToMillis(flock.cycleStartedAt);
      const legacyRecordIsCurrent = recordCycleId === null
        && (!cycleStartedAt || timestampToMillis(options.recordToValidate.createdAt) >= cycleStartedAt);
      if (recordCycleId === null ? !legacyRecordIsCurrent : recordCycleId !== targetCycleId) {
        return;
      }
    }

    const assignedBarnName = flockBarnName(flock);
    const barnRef = flock.barnLockId
      ? farmDoc(safeFarmId, 'flocks', safeText(flock.barnLockId))
      : (assignedBarnName ? barnRecordLockRef(safeFarmId, assignedBarnName) : null);
    const barnSnapshot = barnRef ? await transaction.get(barnRef) : null;
    const plan = buildFlockNormalizationPlan(safeFarmId, flockId, flock, lockSnapshot, barnSnapshot);
    assertBarnReadyForFlock(flockId, plan.barn, Boolean(plan.barnRef));
    if (!plan.needsPreRepair) return;

    if (plan.shouldNormalizeFlock) {
      const normalizedFlock = { lifecycleStatus: 'active', cycleId: plan.cycleId };
      if (plan.canNormalizeBarnAssignment) normalizedFlock.barnLockId = plan.barnRef.id;
      if (Object.prototype.hasOwnProperty.call(flock, 'galpao')) {
        normalizedFlock.galpao = safeText(flock.galpao);
      }
      if (Object.prototype.hasOwnProperty.call(flock, 'setor')) {
        normalizedFlock.setor = safeText(flock.setor);
      }
      transaction.update(flockRef, normalizedFlock);
    }

    if (plan.shouldRepairBarn) {
      transaction.set(plan.barnRef, {
        tipo: 'manejo',
        recordLock: true,
        lockType: 'barn',
        barnName: plan.assignedBarnName,
        revision: Number(plan.barn.revision || 0) + 1,
        blockedUntil: plan.barn.blockedUntil || null,
        blockedByFlockId: plan.barn.blockedByFlockId || null,
        activeFlockId: flockId,
        updatedAt: serverTimestamp(),
        updatedBy: user.uid
      });
    }

    if (plan.shouldCreateLock) {
      transaction.set(lockRef, {
        tipo: 'manejo',
        recordLock: true,
        lockType: 'flock',
        flockId,
        cycleId: plan.cycleId,
        status: 'active',
        revision: 0,
        lastRecordId: '__initial__',
        lastOperation: 'create',
        updatedAt: serverTimestamp(),
        updatedBy: user.uid
      });
    }

    repaired = true;
  });

  return repaired;
}

function recordCycleNumber(record) {
  const raw = record?.cycleId;
  if (raw === undefined || raw === null || raw === '') return null;
  const parsed = Number(raw);
  return Number.isFinite(parsed) ? parsed : NaN;
}

function sanitizeRecordUpdatePayload(data) {
  const safeData = { ...data };
  delete safeData.id;
  delete safeData.farmId;
  delete safeData.createdBy;
  delete safeData.createdAt;
  delete safeData.updatedAt;
  delete safeData.cycleId;
  delete safeData.recordLock;
  delete safeData.lockType;
  return safeData;
}

function recordFlockId(record) {
  return safeText(record?.flockId || record?.loteId || record?.lote_id || record?.flock_id);
}

function lifecycleLockRef(farmId, lockId) {
  return farmDoc(farmId, 'lifecycle_locks', safeText(lockId));
}

async function queryRecordsForFlock(farmId, flockId, canViewFinancials) {
  const base = collection(db, 'farms', assertFarmId(farmId), 'records');
  const fields = ['flockId', 'loteId', 'lote_id', 'flock_id'];
  const snapshots = await Promise.all(fields.map((field) => {
    const constraints = [where(field, '==', safeText(flockId))];
    if (!canViewFinancials) constraints.push(where('tipo', '==', 'manejo'));
    return getDocs(query(base, ...constraints));
  }));
  const unique = new Map();
  snapshots.forEach((snapshot) => {
    docsArray(snapshot).forEach((record) => {
      if (record.recordLock !== true) unique.set(String(record.id), record);
    });
  });
  return [...unique.values()];
}

function recordCycleMatches(record, flock, cycleId) {
  if (record.recordLock === true) return false;
  if (String(recordFlockId(record)) === '') return false;
  if (record.cycleId !== undefined && record.cycleId !== null) {
    return String(record.cycleId) === String(cycleId);
  }
  const startedAt = timestampToMillis(flock.cycleStartedAt);
  return !startedAt || timestampToMillis(record.createdAt) >= startedAt;
}

function recordClosureVersion(record) {
  const fields = [
    'tipo', 'data', 'date', 'evento', 'categoria',
    'ovosColetados', 'ovosBons', 'ovosQuebrados', 'ovosSujos',
    'mortalidade', 'mortalidadeAves',
    'avesDescartadas', 'qtdAvesDescartadas', 'descarteAves',
    'avesVendidas', 'qtdAvesVendidas', 'quantidadeAvesVendidas',
    'racaoKg', 'pesoMedioG', 'pesoMedioKg', 'avesAvaliadas',
    'uniformidadePct', 'pesoProduzidoKg', 'valor'
  ];
  return {
    id: String(record.id),
    createdAt: timestampToMillis(record.createdAt),
    updatedAt: timestampToMillis(record.updatedAt),
    fields: fields.map((key) => record[key] ?? null)
  };
}


function releaseDateMillis(value) {
  if (typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value)) {
    return new Date(value + 'T23:59:59').getTime();
  }
  return timestampToMillis(value);
}

async function findLegacyBarnBlocker(farmId, barnLockId, excludeFlockId = null) {
  const safeFarmId = assertFarmId(farmId);
  const [activeSnapshot, closedSnapshot, closedLegacySnapshot] = await Promise.all([
    getDocs(collection(db, 'farms', safeFarmId, 'flocks')),
    getDocs(query(collection(db, 'farms', safeFarmId, 'closed_flocks'), where('status', '==', 'closed'))),
    getDocs(query(collection(db, 'farms', safeFarmId, 'closed_flocks'), where('status', '==', 'encerrado')))
  ]);
  const activeBlocker = docsArray(activeSnapshot).find((flock) => {
    if (flock.recordLock === true
        || String(flock.id).startsWith('__barn_lock__')
        || String(flock.id).startsWith('__flock_lock__')
        || String(flock.id) === String(excludeFlockId || '')
        || isClosedFlockStatus(flock.status)
        || String(flock.lifecycleStatus || '').toLowerCase() === 'closed') return false;
    const ref = barnRecordLockRef(safeFarmId, flock.galpao || flock.setor);
    return Boolean(ref && ref.id === barnLockId);
  });
  if (activeBlocker) {
    return { message: 'O galpão ainda está vinculado ao lote ativo/legado "'
      + safeText(activeBlocker.nome || activeBlocker.codigo || activeBlocker.id)
      + '". Atualize ou encerre esse lote antes de criar outro.' };
  }
  const archived = [...docsArray(closedSnapshot), ...docsArray(closedLegacySnapshot)];
  const vacancy = archived.find((flock) => {
    const ref = barnRecordLockRef(safeFarmId, flock.galpao || flock.setor);
    return ref && ref.id === barnLockId
      && releaseDateMillis(flock.dataLiberacaoGalpao || flock.releaseDate) > Date.now();
  });
  if (vacancy) {
    const release = safeText(vacancy.dataLiberacaoGalpao || vacancy.releaseDate);
    return { message: 'O galpão está em vazio sanitário até ' + release + '.' };
  }
  return null;
}

function operationDocumentId(prefix, operationId) {
  const token = safeText(operationId).replace(/[^A-Za-z0-9_-]/g, '').slice(0, 90);
  return token ? prefix + token : null;
}

const RecordsBridge = {
  async list(farmId, canViewFinancials, isAdmin) {
    assertCloudReady();
    const base = collection(db, 'farms', assertFarmId(farmId), 'records');
    const constraints = [];
    if (!isAdmin && canViewFinancials !== true) constraints.push(where('tipo', '==', 'manejo'));
    constraints.push(orderBy('createdAt', 'desc'));
    const result = await getDocs(query(base, ...constraints));
    return docsArray(result).filter((record) => record.recordLock !== true);
  },

  async listForFlock(farmId, flockId, canViewFinancials = null, isAdmin = null) {
    assertCloudReady();
    const id = safeText(flockId);
    const safeFarmId = assertFarmId(farmId);
    const mayReadFinancials = canViewFinancials === true
      || isAdmin === true
      || (canViewFinancials === null && isAdmin === null && canViewFinancialsInCurrentContext());
    const lockRef = flockRecordLockRef(safeFarmId, id);
    for (let attempt = 0; attempt < 3; attempt += 1) {
      const lockBefore = await getDoc(lockRef);
      const revision = Number(lockBefore.exists() ? lockBefore.data().revision || 0 : 0);
      const flockSnapshot = await getDoc(farmDoc(safeFarmId, 'flocks', id));
      const flock = snapshotObject(flockSnapshot) || {};
      const cycleId = Number(lockBefore.exists()
        ? lockBefore.data().cycleId || flock.cycleId || 1
        : flock.cycleId || 1);
      const records = await queryRecordsForFlock(safeFarmId, id, mayReadFinancials);
      const currentRecords = records.filter((record) => {
        if (record.cycleId !== undefined && record.cycleId !== null) return String(record.cycleId) === String(cycleId);
        const since = timestampToMillis(flock.cycleStartedAt);
        return !since || timestampToMillis(record.createdAt) >= since;
      });
      const lockFinal = await getDoc(lockRef);
      if (Number(lockFinal.exists() ? lockFinal.data().revision || 0 : 0) !== revision) continue;
      return { records: currentRecords, revision, cycleId, flockUpdatedAt: flock.updatedAt || null };
    }
    throw new Error('Os lançamentos deste lote estão sendo atualizados. Tente novamente.');
  },

  async add(farmId, data) {
    let stage = 'validate-input';
    let safeFarmId = '';
    let flockId = '';
    let recordRef = null;
    let attemptedWrites = [];

    try {
      assertCloudReady();
      if (!data || !safeText(data.tipo)) throw new Error('Registro precisa informar o tipo.');
      const user = requireCurrentUser();
      safeFarmId = assertFarmId(farmId);
      flockId = recordFlockId(data);
      const recordId = operationDocumentId('op_', data.idempotencyKey);
      const base = collection(db, 'farms', safeFarmId, 'records');
      recordRef = recordId ? doc(base, recordId) : doc(base);
      const record = {
        ...data,
        ...(flockId ? { flockId } : {}),
        farmId: safeFarmId,
        createdBy: user.uid,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp()
      };
      delete record.idempotencyKey;
      delete record.recordLock;
      delete record.lockType;

      if (!flockId) {
        if (!recordId) {
          stage = 'records.add (sem lote)';
          const created = await addDoc(base, record);
          return { id: created.id, ...data, createdAt: new Date().toISOString() };
        }
        stage = 'records.transaction.get (idempotência, sem lote)';
        return await runTransaction(db, async (transaction) => {
          attemptedWrites = [];
          const previous = await transaction.get(recordRef);
          if (previous.exists()) return snapshotObject(previous);
          stage = 'records.transaction.set recordRef (sem lote)';
          attemptedWrites.push('recordRef.set');
          transaction.set(recordRef, record);
          stage = 'transaction.commit: ' + attemptedWrites.join(', ');
          return { id: recordRef.id, ...data, createdAt: new Date().toISOString() };
        });
      }

      const flockRef = farmDoc(safeFarmId, 'flocks', flockId);
      const lockRef = flockRecordLockRef(safeFarmId, flockId);
      if (recordId) {
        stage = 'records.idempotency.read recordRef';
        const existingBeforeRepair = await getDoc(recordRef);
        if (existingBeforeRepair.exists()) return snapshotObject(existingBeforeRepair);
      }
      stage = 'records.pre-repair flock/barn/lock';
      await ensureFlockReadyForRecordWrite(safeFarmId, flockId, user);
      stage = 'records.transaction.read flockRef/lockRef/recordRef';
      return await runTransaction(db, async (transaction) => {
        attemptedWrites = [];
        stage = 'transaction.read flockRef/lockRef/recordRef';
        const reads = [transaction.get(flockRef), transaction.get(lockRef)];
        if (recordId) reads.push(transaction.get(recordRef));
        const snapshots = await Promise.all(reads);
        const flockSnapshot = snapshots[0];
        const lockSnapshot = snapshots[1];
        const existingRecord = recordId ? snapshots[2] : null;
        if (existingRecord?.exists()) return snapshotObject(existingRecord);
        if (!flockSnapshot.exists()) throw new Error('O lote não está ativo; novos lançamentos foram bloqueados.');

        const flock = flockSnapshot.data();
        if (isLifecycleMutationBlocked(flock)) {
          throw new Error('O lote está encerrado ou em processo de encerramento; novos lançamentos foram bloqueados.');
        }
        const rawLock = lockSnapshot.exists() ? lockSnapshot.data() : {};
        if (rawLock.status === 'closed') throw new Error('O ciclo deste lote foi encerrado.');
        const assignedBarnName = flockBarnName(flock);
        const barnRef = flock.barnLockId
          ? farmDoc(safeFarmId, 'flocks', safeText(flock.barnLockId))
          : (assignedBarnName ? barnRecordLockRef(safeFarmId, assignedBarnName) : null);

        const mayNormalizeLegacy = canManageFlockDataInCurrentContext();
        stage = 'transaction.read barnRef';
        const barnSnapshot = barnRef ? await transaction.get(barnRef) : null;
        const plan = buildFlockNormalizationPlan(safeFarmId, flockId, flock, lockSnapshot, barnSnapshot);
        const keepLegacyWritePath = Boolean(
          !mayNormalizeLegacy && assignedBarnName && !flock.barnLockId && !lockSnapshot.exists()
        );
        const shouldClaimBarn = Boolean(
          barnRef && (mayNormalizeLegacy || flock.barnLockId === barnRef.id)
        );
        assertBarnReadyForFlock(flockId, plan.barn, shouldClaimBarn);

        const cycleRecord = { ...record, cycleId: plan.cycleId };
        if (!keepLegacyWritePath) {
          stage = 'transaction.set lockRef';
          attemptedWrites.push('lockRef.set');
          transaction.set(lockRef, {
            tipo: 'manejo',
            recordLock: true,
            lockType: 'flock',
            flockId,
            cycleId: plan.cycleId,
            status: 'active',
            lastRecordId: recordRef.id,
            lastOperation: 'create',
            revision: plan.revision + 1,
            updatedAt: serverTimestamp(),
            updatedBy: user.uid
          });
        }

        stage = 'transaction.set recordRef';
        attemptedWrites.push('recordRef.set');
        transaction.set(recordRef, cycleRecord);
        stage = 'transaction.commit: ' + attemptedWrites.join(', ');
        return { id: recordRef.id, ...data, flockId, cycleId: plan.cycleId, createdAt: new Date().toISOString() };
      });
    } catch (error) {
      console.error('[Granja Modular] RecordsBridge.add falhou', {
        code: error?.code || null,
        message: error?.message || String(error),
        stage,
        farmId: safeFarmId || null,
        flockId: flockId || null,
        recordId: recordRef?.id || null,
        tipo: safeText(data?.tipo),
        idempotencyKeyPresent: Boolean(data?.idempotencyKey),
        attemptedWrites: attemptedWrites.slice()
      });
      throw error;
    }
  },

  async update(farmId, recordId, data) {
    let stage = 'validate-input';
    let safeFarmId = '';
    const safeRecordId = safeText(recordId);
    let currentFlockId = '';
    let recordCycleId = null;
    let currentCycleId = null;
    let keepLegacyWritePath = false;
    let preRepaired = false;
    let attemptedWrites = [];
    try {
      assertCloudReady();
      const user = requireCurrentUser();
      safeFarmId = assertFarmId(farmId);
      const ref = farmDoc(safeFarmId, 'records', safeRecordId);
      const safeData = sanitizeRecordUpdatePayload(data);

      stage = 'records.update.read recordRef';
      const initialRecordSnapshot = await getDoc(ref);
      if (!initialRecordSnapshot.exists() || initialRecordSnapshot.data().recordLock === true) {
        throw new Error('Lançamento não encontrado.');
      }
      const initialCurrent = initialRecordSnapshot.data();
      currentFlockId = recordFlockId(initialCurrent);
      const requestedFlockId = recordFlockId(safeData);
      if (requestedFlockId && requestedFlockId !== currentFlockId) {
        throw new Error('Não é permitido transferir um lançamento entre lotes pela edição.');
      }

      if (currentFlockId) {
        stage = 'records.update.pre-repair flock/barn/lock';
        preRepaired = await ensureFlockReadyForRecordWrite(
          safeFarmId,
          currentFlockId,
          user,
          { recordToValidate: initialCurrent }
        );
      }

      stage = 'records.update.transaction.read recordRef';
      return await runTransaction(db, async (transaction) => {
        attemptedWrites = [];
        stage = 'transaction.get recordRef';
        const recordSnapshot = await transaction.get(ref);
        if (!recordSnapshot.exists() || recordSnapshot.data().recordLock === true) {
          throw new Error('Lançamento não encontrado.');
        }
        const current = recordSnapshot.data();
        currentFlockId = recordFlockId(current);
        if (requestedFlockId && requestedFlockId !== currentFlockId) {
          throw new Error('Não é permitido transferir um lançamento entre lotes pela edição.');
        }
        if (!currentFlockId) {
          stage = 'transaction.update unlinked recordRef';
          attemptedWrites.push('recordRef.update');
          transaction.update(ref, { ...safeData, updatedBy: user.uid, updatedAt: serverTimestamp() });
          stage = 'transaction.commit: recordRef.update';
          return true;
        }

        const flockRef = farmDoc(safeFarmId, 'flocks', currentFlockId);
        const closedRef = farmDoc(safeFarmId, 'closed_flocks', currentFlockId);
        const lockRef = flockRecordLockRef(safeFarmId, currentFlockId);
        stage = 'transaction.read linked flock/closedFlock/lock';
        const [flockSnapshot, closedSnapshot, lockSnapshot] = await Promise.all([
          transaction.get(flockRef),
          transaction.get(closedRef),
          transaction.get(lockRef)
        ]);
        if (!flockSnapshot.exists()) {
          if (closedSnapshot.exists()) throw new Error('O histórico de um lote encerrado é imutável.');
          stage = 'transaction.update recordRef (lote legado sem documento ativo)';
          attemptedWrites.push('recordRef.update');
          transaction.update(ref, { ...safeData, flockId: currentFlockId, updatedBy: user.uid, updatedAt: serverTimestamp() });
          stage = 'transaction.commit: recordRef.update';
          return true;
        }
        const flock = flockSnapshot.data();
        const lock = lockSnapshot.exists() ? lockSnapshot.data() : {};
        currentCycleId = Number(lock.cycleId || flock.cycleId || 1);
        const revision = Number(lock.revision || 0);
        if (!Number.isInteger(currentCycleId) || currentCycleId < 1) {
          throw new Error('O metadado cycleId deste lote está inválido; atualize o cadastro antes de editar.');
        }
        if (!Number.isInteger(revision) || revision < 0) {
          throw new Error('A revisão do lock deste lote está inválida; atualize o cadastro antes de editar.');
        }
        recordCycleId = recordCycleNumber(current);
        const cycleStartedAt = timestampToMillis(flock.cycleStartedAt);
        const legacyRecordIsCurrent = recordCycleId === null
          && (!cycleStartedAt || timestampToMillis(current.createdAt) >= cycleStartedAt);
        if (isLifecycleMutationBlocked(flock)
            || lock.status === 'closed'
            || (recordCycleId === null ? !legacyRecordIsCurrent : recordCycleId !== currentCycleId)) {
          throw new Error('Este lançamento pertence a um ciclo encerrado e não pode ser alterado.');
        }

        const assignedBarnName = flockBarnName(flock);
        const barnRef = flock.barnLockId
          ? farmDoc(safeFarmId, 'flocks', safeText(flock.barnLockId))
          : (assignedBarnName ? barnRecordLockRef(safeFarmId, assignedBarnName) : null);
        const mayNormalizeLegacy = canManageFlockDataInCurrentContext();
        stage = 'transaction.read barnRef';
        const barnSnapshot = barnRef ? await transaction.get(barnRef) : null;
        const barn = barnSnapshot?.exists() ? barnSnapshot.data() : {};
        keepLegacyWritePath = Boolean(
          !mayNormalizeLegacy && assignedBarnName && !flock.barnLockId && !lockSnapshot.exists()
        );
        const shouldCheckBarn = Boolean(
          barnRef && (mayNormalizeLegacy || flock.barnLockId === barnRef.id)
        );
        assertBarnReadyForFlock(currentFlockId, barn, shouldCheckBarn);

        const recordUpdate = {
          ...safeData,
          flockId: currentFlockId,
          updatedBy: user.uid,
          updatedAt: serverTimestamp()
        };
        if (!keepLegacyWritePath) {
          recordUpdate.cycleId = currentCycleId;
        }
        stage = 'transaction.update recordRef';
        attemptedWrites.push('recordRef.update');
        transaction.update(ref, recordUpdate);
        if (!keepLegacyWritePath) {
          stage = 'transaction.set flock lockRef';
          attemptedWrites.push('flockLockRef.set');
          transaction.set(lockRef, {
            tipo: 'manejo', recordLock: true, lockType: 'flock',
            flockId: currentFlockId, cycleId: currentCycleId, status: 'active',
            lastRecordId: ref.id, lastOperation: 'update',
            revision: revision + 1,
            updatedAt: serverTimestamp(), updatedBy: user.uid
          });
        }
        stage = 'transaction.commit: ' + attemptedWrites.join(', ');
        return true;
      });
    } catch (error) {
      console.error('[Granja Modular] RecordsBridge.update falhou', {
        code: error?.code || null,
        message: error?.message || String(error),
        stage,
        farmId: safeFarmId || null,
        recordId: safeRecordId || null,
        flockId: currentFlockId || null,
        recordCycleId,
        currentCycleId,
        keepLegacyWritePath,
        preRepaired,
        attemptedWrites: attemptedWrites.slice(),
        fields: data && typeof data === 'object' ? Object.keys(data) : []
      });
      throw error;
    }
  },

  async remove(farmId, recordId) {
    assertCloudReady();
    const user = requireCurrentUser();
    const safeFarmId = assertFarmId(farmId);
    const ref = farmDoc(safeFarmId, 'records', safeText(recordId));
    return runTransaction(db, async (transaction) => {
      const recordSnapshot = await transaction.get(ref);
      if (!recordSnapshot.exists()) return true;
      const current = recordSnapshot.data();
      if (current.recordLock === true) {
        throw new Error('Registro técnico interno não pode ser excluído pela tela de lançamentos.');
      }
      const flockId = recordFlockId(current);
      if (!flockId) {
        transaction.delete(ref);
        return true;
      }

      const flockRef = farmDoc(safeFarmId, 'flocks', flockId);
      const closedRef = farmDoc(safeFarmId, 'closed_flocks', flockId);
      const lockRef = flockRecordLockRef(safeFarmId, flockId);
      const [flockSnapshot, closedSnapshot, lockSnapshot] = await Promise.all([
        transaction.get(flockRef),
        transaction.get(closedRef),
        transaction.get(lockRef)
      ]);
      if (!flockSnapshot.exists()) {
        if (closedSnapshot.exists()) {
          throw new Error('O histórico de um lote encerrado é preservado e não pode ser excluído.');
        }
        transaction.delete(ref);
        return true;
      }
      const flock = flockSnapshot.data();
      const lock = lockSnapshot.exists() ? lockSnapshot.data() : {};
      const currentCycleId = Number(lock.cycleId || flock.cycleId || 1);
      const recordCycleId = current.cycleId === undefined ? null : Number(current.cycleId);
      const cycleStartedAt = timestampToMillis(flock.cycleStartedAt);
      const legacyRecordIsCurrent = recordCycleId === null
        && (!cycleStartedAt || timestampToMillis(current.createdAt) >= cycleStartedAt);
      if (isLifecycleMutationBlocked(flock)
          || lock.status === 'closed'
          || (recordCycleId === null ? !legacyRecordIsCurrent : recordCycleId !== currentCycleId)) {
        throw new Error('Este lançamento pertence a um ciclo encerrado e não pode ser excluído.');
      }
      transaction.delete(ref);
      transaction.set(lockRef, {
        tipo: 'manejo', recordLock: true, lockType: 'flock',
        flockId, cycleId: currentCycleId, status: 'active',
        lastRecordId: ref.id, lastOperation: 'delete',
        revision: Number(lock.revision || 0) + 1,
        updatedAt: serverTimestamp(), updatedBy: user.uid
      });
      return true;
    });
  }
};

const FlocksBridge = {
  async list(farmId) {
    assertCloudReady();
    const safeFarmId = assertFarmId(farmId);
    const result = await getDocs(query(
      collection(db, 'farms', safeFarmId, 'flocks'),
      orderBy('createdAt', 'desc')
    ));
    let flocks = docsArray(result).filter((flock) =>
      !String(flock.id || '').startsWith('__barn_lock__')
      && !String(flock.id || '').startsWith('__flock_lock__')
    );
    const mayReadFinancials = canViewFinancialsInCurrentContext();
    const mayNormalizeLegacyFinance = mayReadFinancials && canManageFlockDataInCurrentContext();
    if (!mayReadFinancials || !flocks.length) {
      return flocks.map((flock) => {
        const safeFlock = { ...flock };
        ['custoAquisicao', 'sales', 'expenses', 'realizedBalance', 'totalCost'].forEach((key) => {
          delete safeFlock[key];
        });
        return safeFlock;
      });
    }

    if (mayNormalizeLegacyFinance) {
      const financeKeys = ['sales', 'expenses', 'realizedBalance', 'totalCost', 'custoAquisicao'];
      flocks = await Promise.all(flocks.map(async (flock) => {
        const hasLegacyFinance = financeKeys.some((key) =>
          flock[key] !== undefined && flock[key] !== null
        );
        if (!hasLegacyFinance || flock.financiallySanitized === true) return flock;
        const currentRef = farmDoc(safeFarmId, 'flocks', safeText(flock.id));
        const financeRef = farmDoc(safeFarmId, 'closed_flock_finance', safeText(flock.id));
        try {
          await runTransaction(db, async (transaction) => {
            const [currentSnapshot, financeSnapshot] = await Promise.all([
              transaction.get(currentRef), transaction.get(financeRef)
            ]);
            if (!currentSnapshot.exists()) return;
            const current = currentSnapshot.data();
            const existing = financeSnapshot.exists() ? financeSnapshot.data() : {};
            const moved = {};
            financeKeys.forEach((key) => {
              if (!Object.prototype.hasOwnProperty.call(existing, key)
                  && current[key] !== undefined && current[key] !== null) {
                moved[key] = current[key];
              }
            });
            if (Object.keys(moved).length) {
              transaction.set(financeRef, {
                ...moved,
                flockId: safeText(current.id || flock.id),
                cycleId: Number(current.cycleId || 1),
                updatedAt: existing.updatedAt || current.updatedAt || serverTimestamp(),
                updatedBy: existing.updatedBy || activeContext?.user?.uid || requireCurrentUser().uid
              }, { merge: true });
            }
            transaction.update(currentRef, {
              sales: null,
              expenses: null,
              realizedBalance: null,
              totalCost: null,
              custoAquisicao: null,
              financiallySanitized: true,
              financialSanitizedAt: serverTimestamp(),
              updatedAt: current.updatedAt || serverTimestamp()
            });
          });
          return {
            ...flock,
            sales: null,
            expenses: null,
            realizedBalance: null,
            totalCost: null,
            custoAquisicao: null,
            financiallySanitized: true
          };
        } catch (error) {
          console.warn('[Granja Modular] Migração financeira sob demanda falhou para o lote ' + flock.id + ':', error);
          return flock;
        }
      }));
    }

    const settled = await Promise.all(flocks.map(async (flock) => {
      const finance = snapshotObject(await getDoc(
        farmDoc(safeFarmId, 'closed_flock_finance', safeText(flock.id))
      )) || {};
      const reopenedAt = timestampToMillis(flock.reopenedAt);
      const financeUpdatedAt = timestampToMillis(finance.updatedAt);
      const financeCycleMatches = finance.cycleId !== undefined
        && Number(finance.cycleId) === Number(flock.cycleId || 1);
      const hasCurrentCycleFinance = reopenedAt
        ? financeUpdatedAt > reopenedAt
        : (financeCycleMatches || (!flock.cycleStartedAt && !finance.cycleId));
      return { ...flock, ...(hasCurrentCycleFinance ? finance : {}) };
    }));
    return settled;
  },

  async add(farmId, data) {
    assertCloudReady();
    const user = requireCurrentUser();
    const safeFarmId = assertFarmId(farmId);
    const operationId = operationDocumentId('flock_', data?.idempotencyKey);
    const flocks = collection(db, 'farms', safeFarmId, 'flocks');
    const flockRef = operationId ? doc(flocks, operationId) : doc(flocks);
    const source = normalizeFlockBarnFields(data || {});
    const initialCost = Number(source.initialAcquisitionCost || 0);
    delete source.idempotencyKey;
    delete source.initialAcquisitionCost;
    delete source.custoAquisicao;
    delete source.sales;
    delete source.expenses;
    delete source.realizedBalance;
    delete source.totalCost;
    if (!Number.isFinite(initialCost) || initialCost < 0) throw new Error('Custo inicial inválido.');
    if (initialCost > 0 && !canViewFinancialsInCurrentContext()) {
      throw new Error('Seu acesso não permite lançar o custo inicial do lote.');
    }
    const barnName = flockBarnName(source);
    const barnRef = barnRecordLockRef(safeFarmId, barnName);
    if (!barnRef) throw new Error('Informe o galpão ou setor para controlar o vazio sanitário.');
    const legacyBarnBlocker = await findLegacyBarnBlocker(safeFarmId, barnRef.id);
    if (legacyBarnBlocker) throw new Error(legacyBarnBlocker.message);
    const flockLockRef = flockRecordLockRef(safeFarmId, flockRef.id);
    const acquisitionId = initialCost > 0
      ? operationDocumentId('op_', (data?.idempotencyKey || flockRef.id) + '_acq')
      : null;
    const acquisitionRef = acquisitionId
      ? doc(collection(db, 'farms', safeFarmId, 'records'), acquisitionId)
      : null;
    return runTransaction(db, async (transaction) => {
      const reads = [transaction.get(flockRef), transaction.get(barnRef), transaction.get(flockLockRef)];
      if (acquisitionRef) reads.push(transaction.get(acquisitionRef));
      const snapshots = await Promise.all(reads);
      const existing = snapshots[0];
      if (operationId && existing.exists()) return snapshotObject(existing);
      const barnSnapshot = snapshots[1];
      const flockLockSnapshot = snapshots[2];
      const acquisitionSnapshot = acquisitionRef ? snapshots[3] : null;
      if (acquisitionSnapshot?.exists()) {
        throw new Error('Já existe uma despesa de aquisição com esta chave; atualize a lista de lotes.');
      }
      const barn = barnSnapshot.exists() ? barnSnapshot.data() : {};
      if (barn.activeFlockId && barn.activeFlockId !== flockRef.id) {
        throw new Error('Este galpão já está ocupado pelo lote ' + barn.activeFlockId + '.');
      }
      if (isVacancyActive(barn)) {
        const blocked = barn.blockedUntil;
        const blockedDate = blocked?.toDate ? blocked.toDate() : new Date(blocked);
        throw new Error('Este galpão ainda está em vazio sanitário até ' + blockedDate.toLocaleDateString('pt-BR') + '.');
      }
      const flock = {
        ...source,
        barnLockId: barnRef.id,
        lifecycleStatus: 'active',
        financiallySanitized: true,
        farmId: safeFarmId,
        createdBy: user.uid,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
        cycleId: 1,
        status: source.status || 'ativo'
      };
      transaction.set(flockRef, flock);
      const flockLock = flockLockSnapshot.exists() ? flockLockSnapshot.data() : {};
      if (flockLockSnapshot.exists() && flockLock.status !== 'active') {
        throw new Error('O identificador deste lote possui um ciclo encerrado. Gere um novo cadastro para preservar o histórico.');
      }
      transaction.set(flockLockRef, {
        tipo: 'manejo', recordLock: true, lockType: 'flock',
        flockId: flockRef.id, cycleId: 1, status: 'active',
        revision: 0, lastRecordId: '__initial__', lastOperation: 'create',
        updatedAt: serverTimestamp(), updatedBy: user.uid
      });
      transaction.set(barnRef, {
        tipo: 'manejo', recordLock: true, lockType: 'barn',
        barnName,
        revision: Number(barn.revision || 0) + 1,
        blockedUntil: barn.blockedUntil || null,
        blockedByFlockId: barn.blockedByFlockId || null,
        activeFlockId: flockRef.id,
        updatedAt: serverTimestamp(), updatedBy: user.uid
      });
      let acquisitionRecord = null;
      if (acquisitionRef) {
        const expense = {
          tipo: 'despesa',
          evento: 'aquisicao_inicial',
          categoria: 'Aquisicao inicial',
          data: new Date().toISOString().slice(0, 10),
          titulo: 'Aquisição inicial do lote · ' + safeText(source.nome || source.codigo || flockRef.id),
          detalhe: 'Custo de aquisição das aves alojadas.',
          valor: -Math.abs(initialCost),
          flockId: flockRef.id,
          cycleId: 1,
          farmId: safeFarmId,
          createdBy: user.uid,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp()
        };
        transaction.set(acquisitionRef, expense);
        acquisitionRecord = { id: acquisitionRef.id, ...expense, createdAt: new Date().toISOString() };
      }
      return {
        id: flockRef.id,
        ...source,
        status: source.status || 'ativo',
        cycleId: 1,
        ...(acquisitionRecord ? { acquisitionRecord } : {})
      };
    });
  },

  async update(farmId, flockId, data) {
    data = normalizeFlockBarnFields(data || {});
    assertCloudReady();
    const user = requireCurrentUser();
    const safeFarmId = assertFarmId(farmId);
    const id = safeText(flockId);
    const flockRef = farmDoc(safeFarmId, 'flocks', id);
    let profileGuard = null;
    const selectedSnapshot = await getDoc(flockRef);
    if (!selectedSnapshot.exists()) throw new Error('Lote não encontrado.');
    const selectedFlock = selectedSnapshot.data();
    const requestedProfile = data && Object.prototype.hasOwnProperty.call(data, 'perfil')
      ? safeText(data.perfil) : null;
    const currentProfile = safeText(selectedFlock.perfil || 'poedeiras');
    const selectedBarnName = flockBarnName(data) || flockBarnName(selectedFlock);
    const selectedBarnRef = selectedBarnName ? barnRecordLockRef(safeFarmId, selectedBarnName) : null;
    if (selectedBarnRef) {
      const legacyBarnBlocker = await findLegacyBarnBlocker(safeFarmId, selectedBarnRef.id, id);
      if (legacyBarnBlocker) throw new Error(legacyBarnBlocker.message);
    }
    if (requestedProfile && requestedProfile !== currentProfile) {
      if (!canViewFinancialsInCurrentContext()) {
        throw new Error('O perfil não pode ser alterado sem acesso ao histórico completo do lote.');
      }
      const cycleLockRef = flockRecordLockRef(safeFarmId, id);
      const lockBefore = await getDoc(cycleLockRef);
      const linked = await queryRecordsForFlock(safeFarmId, id, true);
      if (linked.length) {
        throw new Error('O perfil não pode ser alterado porque há lançamentos vinculados a este lote.');
      }
      profileGuard = {
        exists: lockBefore.exists(),
        revision: Number(lockBefore.exists() ? lockBefore.data().revision || 0 : 0)
      };
    }
    await runTransaction(db, async (transaction) => {
      const currentSnapshot = await transaction.get(flockRef);
      if (!currentSnapshot.exists()) throw new Error('Lote não encontrado.');
      const current = currentSnapshot.data();
      if (isLifecycleMutationBlocked(current)) throw new Error('O lote está em encerramento ou remoção; alterações foram bloqueadas.');
      const cycleLockRef = flockRecordLockRef(safeFarmId, id);
      const cycleLockSnapshot = await transaction.get(cycleLockRef);
      if (profileGuard && (cycleLockSnapshot.exists() !== profileGuard.exists
          || Number(cycleLockSnapshot.exists() ? cycleLockSnapshot.data().revision || 0 : 0) !== profileGuard.revision)) {
        throw new Error('Novos lançamentos foram registrados durante a edição. O perfil permaneceu inalterado; atualize o lote.');
      }
      const newBarnName = flockBarnName(data) || flockBarnName(current);
      if (!newBarnName && safeText(current.barnLockId)) {
        throw new Error('Este lote possui uma trava de galpão ativa, mas o nome está vazio. Informe um galpão ou setor válido para não liberar o bloqueio sanitário.');
      }
      const newBarnRef = current.barnLockId && newBarnName === flockBarnName(current)
        ? farmDoc(safeFarmId, 'flocks', safeText(current.barnLockId))
        : (newBarnName ? barnRecordLockRef(safeFarmId, newBarnName) : null);
      const oldBarnName = flockBarnName(current);
      const oldBarnRef = current.barnLockId
        ? farmDoc(safeFarmId, 'flocks', safeText(current.barnLockId))
        : (oldBarnName ? barnRecordLockRef(safeFarmId, oldBarnName) : null);
      const refs = [...new Map([oldBarnRef, newBarnRef].filter(Boolean).map((ref) => [ref.path, ref])).values()];
      const lockSnapshots = await Promise.all(refs.map((ref) => transaction.get(ref)));
      const oldBarnKey = oldBarnRef?.path || '';
      const newBarnKey = newBarnRef?.path || '';
      const lockByPath = new Map(refs.map((ref, index) => [ref.path, lockSnapshots[index]]));
      if (newBarnRef) {
        const destinationSnapshot = lockByPath.get(newBarnRef.path);
        const destination = destinationSnapshot?.exists() ? destinationSnapshot.data() : {};
        if (destination.activeFlockId && destination.activeFlockId !== id) {
          throw new Error('Este galpão já está ocupado por outro lote.');
        }
        if (isVacancyActive(destination)) {
          throw new Error('Este galpão ainda está em vazio sanitário; a edição não pode transferir o lote para ele.');
        }
      }
      const safePatch = { ...data };
      [
        'status', 'lifecycleStatus', 'lifecycleChangedAt', 'lifecycleChangedBy',
        'lifecycleOperationId', 'cycleId', 'barnLockId'
      ].forEach((key) => { delete safePatch[key]; });
      Object.assign(safePatch, {
        lifecycleStatus: 'active',
        cycleId: Number(current.cycleId || 1),
        financiallySanitized: true
      });
      if (newBarnRef) safePatch.barnLockId = newBarnRef.id;
      else delete safePatch.barnLockId;
      ['custoAquisicao', 'sales', 'expenses', 'realizedBalance', 'totalCost'].forEach((key) => { delete safePatch[key]; });
      transaction.update(flockRef, { ...safePatch, updatedAt: serverTimestamp() });
      if (!cycleLockSnapshot.exists()) {
        transaction.set(cycleLockRef, {
          tipo: 'manejo', recordLock: true, lockType: 'flock',
          flockId: id, cycleId: Number(current.cycleId || 1), status: 'active',
          revision: 0, lastRecordId: '__initial__', lastOperation: 'create',
          updatedAt: serverTimestamp(), updatedBy: user.uid
        });
      }
      refs.forEach((ref, index) => {
        const lock = lockSnapshots[index].exists() ? lockSnapshots[index].data() : {};
        const isDestination = ref.path === newBarnKey;
        transaction.set(ref, {
          tipo: 'manejo', recordLock: true, lockType: 'barn',
          barnName: isDestination ? newBarnName : oldBarnName,
          revision: Number(lock.revision || 0) + 1,
          blockedUntil: lock.blockedUntil || null,
          blockedByFlockId: lock.blockedByFlockId || null,
          activeFlockId: isDestination
            ? id
            : (lock.activeFlockId === id ? null : (lock.activeFlockId || null)),
          updatedAt: serverTimestamp(), updatedBy: user.uid
        });
      });
    });
    const updatedSnapshot = await getDoc(flockRef);
    return snapshotObject(updatedSnapshot) || true;
  },

  async remove(farmId, flockId) {
    assertCloudReady();
    const safeFarmId = assertFarmId(farmId);
    const id = safeText(flockId);
    if (!id) throw new Error('Identificador do lote inválido.');
    const user = requireCurrentUser();
    if (!canViewFinancialsInCurrentContext()) {
      throw new Error('A exclusão do cadastro exige permissão para consultar todos os lançamentos vinculados, inclusive financeiros.');
    }
    const flockRef = farmDoc(safeFarmId, 'flocks', id);
    const closedRef = farmDoc(safeFarmId, 'closed_flocks', id);
    const lockRef = flockRecordLockRef(safeFarmId, id);

    await runTransaction(db, async (transaction) => {
      const [flockSnapshot, closedSnapshot] = await Promise.all([
        transaction.get(flockRef), transaction.get(closedRef)
      ]);
      if (!flockSnapshot.exists()) throw new Error('Lote ativo não encontrado.');
      if (closedSnapshot.exists() && closedSnapshot.data().status === 'closed') {
        throw new Error('Encerre ou reabra o lote antes de remover o cadastro.');
      }
      const flock = flockSnapshot.data();
      if (isLifecycleMutationBlocked(flock)) throw new Error('O lote já está em outra operação de ciclo de vida.');
      transaction.update(flockRef, {
        lifecycleStatus: 'deleting',
        lifecycleChangedAt: serverTimestamp(),
        lifecycleChangedBy: user.uid,
        updatedAt: serverTimestamp()
      });
    });

    try {
      // O gate bloqueia clientes antigos antes da consulta; registros vinculados nunca são apagados.
      const linked = await queryRecordsForFlock(safeFarmId, id, true);
      if (linked.length) {
        throw new Error('Este lote possui lançamentos vinculados. Encerre o ciclo para preservar o histórico antes de remover o cadastro.');
      }
      const stagedSnapshot = await getDoc(flockRef);
      if (!stagedSnapshot.exists()) throw new Error('O lote foi removido por outra sessão.');
      await runTransaction(db, async (transaction) => {
        const [flockSnapshot, closedSnapshot, lockSnapshot] = await Promise.all([
          transaction.get(flockRef), transaction.get(closedRef), transaction.get(lockRef)
        ]);
        if (!flockSnapshot.exists() || flockSnapshot.data().lifecycleStatus !== 'deleting') {
          throw new Error('O estado do lote mudou durante a exclusão; atualize a tela.');
        }
        if (closedSnapshot.exists() && closedSnapshot.data().status === 'closed') {
          throw new Error('O lote foi encerrado durante a exclusão e seu histórico foi preservado.');
        }
        const currentBarnRef = flockSnapshot.data().barnLockId
          ? farmDoc(safeFarmId, 'flocks', safeText(flockSnapshot.data().barnLockId))
          : null;
        const barnSnapshot = currentBarnRef ? await transaction.get(currentBarnRef) : null;
        if (barnSnapshot?.exists() && barnSnapshot.data().activeFlockId
            && barnSnapshot.data().activeFlockId !== id) {
          throw new Error('A ocupação do galpão mudou; atualize o cadastro antes de remover.');
        }
        const markerRef = lifecycleLockRef(safeFarmId, 'flock_' + id);
        const marker = await transaction.get(markerRef);
        if (marker.exists()) throw new Error('Este cadastro já possui um marcador de exclusão.');
        transaction.set(markerRef, {
          action: 'delete_active_flock',
          flockId: id,
          expectedUpdatedAt: flockSnapshot.data().updatedAt,
          status: 'complete',
          deletedBy: user.uid,
          deletedAt: serverTimestamp()
        });
        transaction.delete(flockRef);
        if (currentBarnRef && barnSnapshot?.exists()) {
          transaction.update(currentBarnRef, {
            activeFlockId: null,
            revision: Number(barnSnapshot.data().revision || 0) + 1,
            updatedAt: serverTimestamp(),
            updatedBy: user.uid
          });
        }
        if (lockSnapshot.exists()) {
          const lock = lockSnapshot.data();
          transaction.update(lockRef, {
            status: 'deleted',
            revision: Number(lock.revision || 0) + 1,
            lastRecordId: safeText(lock.lastRecordId || '__initial__'),
            lastOperation: lock.lastOperation || 'create',
            updatedAt: serverTimestamp(),
            updatedBy: user.uid
          });
        }
      });
      return true;
    } catch (error) {
      await runTransaction(db, async (transaction) => {
        const current = await transaction.get(flockRef);
        if (current.exists() && current.data().lifecycleStatus === 'deleting') {
          transaction.update(flockRef, {
            lifecycleStatus: 'active',
            lifecycleChangedAt: serverTimestamp(),
            lifecycleChangedBy: user.uid,
            updatedAt: serverTimestamp()
          });
        }
      }).catch(() => {});
      throw error;
    }
  },

  async close(farmId, flockId, summary = {}) {
    assertCloudReady();
    const safeFarmId = assertFarmId(farmId);
    const id = safeText(flockId);
    if (!id) throw new Error('Identificador do lote inválido.');
    const user = requireCurrentUser();
    const sourceRef = farmDoc(safeFarmId, 'flocks', id);
    const closedRef = farmDoc(safeFarmId, 'closed_flocks', id);
    const flockLockRef = flockRecordLockRef(safeFarmId, id);
    const canStoreFinancialSummary = canViewFinancialsInCurrentContext();
    const closeOperationToken = operationDocumentId('close_', summary.closureId || String(Date.now()));

    // Primeiro fecha a porta do ciclo. As regras também rejeitam clientes antigos
    // que não conhecem revision/lifecycleStatus a partir desta gravação.
    const staged = await runTransaction(db, async (transaction) => {
      const [sourceSnapshot, lockSnapshot, archiveSnapshot] = await Promise.all([
        transaction.get(sourceRef), transaction.get(flockLockRef), transaction.get(closedRef)
      ]);
      if (!sourceSnapshot.exists()) {
        if (archiveSnapshot.exists() && archiveSnapshot.data().status === 'closed') {
          return { alreadyClosed: true };
        }
        throw new Error('Lote não encontrado ou já removido.');
      }
      const flock = sourceSnapshot.data();
      const legacyFinanceFields = ['sales', 'expenses', 'realizedBalance', 'totalCost', 'custoAquisicao'];
      if (!canStoreFinancialSummary && legacyFinanceFields.some((key) =>
        flock[key] !== undefined && flock[key] !== null
      )) {
        throw new Error('Este lote ainda contém dados financeiros antigos. Entre como proprietário/administrador uma vez para a migração automática antes de encerrá-lo com este acesso.');
      }
      if (isClosedFlockStatus(flock.status)
          || ['closing', 'deleting'].includes(String(flock.lifecycleStatus || '').toLowerCase())) {
        throw new Error('O lote já está em outra operação de ciclo de vida. Atualize a tela antes de tentar novamente.');
      }
      if (summary.flockUpdatedAt
          && timestampToMillis(summary.flockUpdatedAt) !== timestampToMillis(flock.updatedAt)) {
        throw new Error('O cadastro do lote mudou durante a confirmação. Atualize o Raio-X.');
      }
      const lock = lockSnapshot.exists() ? lockSnapshot.data() : {};
      const revision = Number(lock.revision || 0);
      if (summary.recordsRevision !== undefined && Number(summary.recordsRevision) !== revision) {
        throw new Error('Os lançamentos mudaram durante a confirmação. Atualize o Raio-X e tente novamente.');
      }
      const cycleId = Number(lock.cycleId || flock.cycleId || 1);
      if (!lockSnapshot.exists()) {
        transaction.set(flockLockRef, {
          tipo: 'manejo', recordLock: true, lockType: 'flock',
          flockId: id, cycleId, status: 'active', revision: 0,
          lastRecordId: '__initial__', lastOperation: 'create',
          updatedAt: serverTimestamp(), updatedBy: user.uid
        });
      }
      transaction.update(sourceRef, {
        lifecycleStatus: 'closing',
        lifecycleOperationId: closeOperationToken,
        lifecycleChangedAt: serverTimestamp(),
        lifecycleChangedBy: user.uid,
        updatedAt: serverTimestamp()
      });
      return { cycleId, revision, operationToken: closeOperationToken };
    });
    if (staged.alreadyClosed) return { alreadyClosed: true };

    try {
      // A consulta acontece depois do gate; lançamentos legados gravados antes dele
      // aparecem aqui, e regras novas impedem novas gravações durante o fechamento.
      const stagedFlockSnapshot = await getDoc(sourceRef);
      if (!stagedFlockSnapshot.exists()
          || stagedFlockSnapshot.data().lifecycleStatus !== 'closing'
          || stagedFlockSnapshot.data().lifecycleOperationId !== closeOperationToken) {
        throw new Error('O lote saiu deste processo de fechamento; atualize a tela.');
      }
      const flock = stagedFlockSnapshot.data();
      const cycleId = staged.cycleId;
      const currentRows = (await queryRecordsForFlock(safeFarmId, id, canStoreFinancialSummary))
        .filter((record) => recordCycleMatches(record, flock, cycleId));
      const currentIds = currentRows.map((record) => String(record.id)).sort();
      if (Array.isArray(summary.recordIds)) {
        const expectedIds = [...new Set(summary.recordIds.map(String))].sort();
        if (JSON.stringify(currentIds) !== JSON.stringify(expectedIds)) {
          throw new Error('Houve um lançamento novo ou removido durante a confirmação. Atualize os indicadores antes de encerrar.');
        }
      }
      if (Array.isArray(summary.recordVersions)) {
        const expectedVersions = [...summary.recordVersions].sort((a, b) => String(a.id).localeCompare(String(b.id)));
        const currentVersions = currentRows.map(recordClosureVersion)
          .sort((a, b) => String(a.id).localeCompare(String(b.id)));
        if (JSON.stringify(currentVersions) !== JSON.stringify(expectedVersions)) {
          throw new Error('Um lançamento foi alterado durante a confirmação, inclusive por uma versão antiga do aplicativo. Atualize o Raio-X e tente novamente.');
        }
      }

      const barnRef = flock.barnLockId
        ? farmDoc(safeFarmId, 'flocks', safeText(flock.barnLockId))
        : barnRecordLockRef(safeFarmId, flock.galpao || flock.setor);
      const closureToken = operationDocumentId('', summary.closureId || String(Date.now())) || String(Date.now());
      const taskRef = farmDoc(safeFarmId, 'sanitary', 'void_' + id + '_' + cycleId + '_' + closureToken);
      const financeRef = farmDoc(safeFarmId, 'closed_flock_finance', id);
      const releaseText = safeText(summary.dataLiberacaoGalpao || summary.releaseDate);
      const releaseDate = releaseText ? new Date(releaseText + 'T23:59:59') : null;
      if (releaseDate && !Number.isFinite(releaseDate.getTime())) {
        throw new Error('Data de liberação do galpão inválida.');
      }
      const {
        sales, expenses, realizedBalance, recordIds, recordVersions, closureId,
        linkedRecords: clientLinkedRecords, linkedOperationalRecords: clientOperationalCount,
        ...publicSummary
      } = summary || {};
      const operationalSummary = {
        ...publicSummary,
        ...(canStoreFinancialSummary
          ? { linkedRecords: currentRows.length, linkedRecordsScope: 'todos' }
          : { linkedOperationalRecords: currentRows.length, linkedRecordsScope: 'manejo_visivel' }),
        recordsRevision: staged.revision,
        cycleId,
        summaryBasis: 'consulta Firestore após o bloqueio de escrita do ciclo'
      };
      const closureHistory = Array.isArray(flock.closureHistory) ? [...flock.closureHistory] : [];
      let taskPayload = null;

      await runTransaction(db, async (transaction) => {
        const finalReads = [
          transaction.get(sourceRef), transaction.get(flockLockRef),
          transaction.get(closedRef), transaction.get(taskRef)
        ];
        if (barnRef) finalReads.push(transaction.get(barnRef));
        const finalSnapshots = await Promise.all(finalReads);
        const [sourceSnapshot, lockSnapshot, previousArchiveSnapshot, taskSnapshot] = finalSnapshots;
        const barnSnapshot = barnRef ? finalSnapshots[4] : null;
        if (!sourceSnapshot.exists()) throw new Error('O lote já foi encerrado por outra sessão.');
        const currentFlock = sourceSnapshot.data();
        if (currentFlock.lifecycleStatus !== 'closing'
            || currentFlock.lifecycleOperationId !== closeOperationToken) {
          throw new Error('O lote deixou de pertencer a este processo de fechamento.');
        }
        if (timestampToMillis(currentFlock.updatedAt) !== timestampToMillis(flock.updatedAt)) {
          throw new Error('O cadastro do lote foi alterado durante o fechamento. Atualize e tente novamente.');
        }
        const currentLock = lockSnapshot.exists() ? lockSnapshot.data() : {};
        const currentRevision = Number(currentLock.revision || 0);
        const currentCycleId = Number(currentLock.cycleId || currentFlock.cycleId || 1);
        if (currentRevision !== staged.revision || currentCycleId !== cycleId) {
          throw new Error('Os lançamentos ou o ciclo mudaram durante o fechamento. Atualize e tente novamente.');
        }
        if (safeText(currentFlock.barnLockId || '') !== safeText(flock.barnLockId || '')) {
          throw new Error('O galpão do lote mudou durante o fechamento.');
        }

        let history = Array.isArray(currentFlock.closureHistory) ? [...currentFlock.closureHistory] : closureHistory;
        if (previousArchiveSnapshot.exists()) {
          const previous = previousArchiveSnapshot.data();
          if (previous.status === 'reaberto' && previous.closedAt) {
            history.push({
              cycleId: previous.cycleId || Math.max(1, cycleId - 1),
              closedAt: previous.closedAt,
              dataEncerramento: previous.dataEncerramento || null,
              motivoEncerramento: previous.motivoEncerramento || '',
              observacaoEncerramento: previous.observacaoEncerramento || '',
              vazioSanitarioDias: previous.vazioSanitarioDias || null,
              dataLiberacaoGalpao: previous.dataLiberacaoGalpao || null,
              linkedRecords: previous.linkedRecords || 0,
              avesVivasFinal: previous.avesVivasFinal ?? null,
              viabilidadeFinalPct: previous.viabilidadeFinalPct ?? null
            });
          } else if (previous.status === 'closed') {
            throw new Error('Este ciclo já foi arquivado por outra sessão.');
          }
        }

        const {
          sales: sourceSales,
          expenses: sourceExpenses,
          realizedBalance: sourceBalance,
          totalCost: sourceTotalCost,
          custoAquisicao: sourceAcquisition,
          lifecycleStatus: sourceLifecycleStatus,
          lifecycleOperationId: sourceLifecycleOperationId,
          ...publicFlockData
        } = currentFlock;
        const archivedData = {
          ...publicFlockData,
          ...operationalSummary,
          originalId: id,
          closureHistory: history.slice(-20),
          sanitaryTaskId: taskRef.id,
          lifecycleStatus: 'closed',
          financiallySanitized: true,
          status: 'closed',
          dataEncerramento: summary.dataEncerramento || releaseText || '',
          closedAt: serverTimestamp(),
          updatedAt: serverTimestamp()
        };
        transaction.set(closedRef, archivedData);
        transaction.set(flockLockRef, {
          tipo: 'manejo', recordLock: true, lockType: 'flock',
          flockId: id, cycleId, status: 'closed',
          revision: currentRevision + 1,
          lastRecordId: safeText(currentLock.lastRecordId || '__initial__'),
          lastOperation: currentLock.lastOperation || 'create',
          updatedAt: serverTimestamp(), updatedBy: user.uid
        });
        if (canStoreFinancialSummary) {
          const financePayload = {
            flockId: id,
            cycleId,
            updatedAt: serverTimestamp(),
            updatedBy: user.uid
          };
          if (sales !== undefined && sales !== null) {
            const currentSales = Number(sales);
            financePayload.sales = currentSales === 0 && sourceSales !== undefined && sourceSales !== null
              ? Number(sourceSales) : currentSales;
          } else if (sourceSales !== undefined && sourceSales !== null) financePayload.sales = Number(sourceSales);
          if (expenses !== undefined && expenses !== null) {
            const currentExpenses = Number(expenses);
            financePayload.expenses = currentExpenses === 0 && sourceExpenses !== undefined && sourceExpenses !== null
              ? Number(sourceExpenses) : currentExpenses;
          } else if (sourceExpenses !== undefined && sourceExpenses !== null) financePayload.expenses = Number(sourceExpenses);
          if (realizedBalance !== undefined && realizedBalance !== null) {
            const currentBalance = Number(realizedBalance);
            financePayload.realizedBalance = currentBalance === 0 && sourceBalance !== undefined && sourceBalance !== null
              ? Number(sourceBalance) : currentBalance;
          } else if (sourceBalance !== undefined && sourceBalance !== null) financePayload.realizedBalance = Number(sourceBalance);
          if (sourceTotalCost !== undefined && sourceTotalCost !== null) financePayload.totalCost = Number(sourceTotalCost);
          if (sourceAcquisition !== undefined && sourceAcquisition !== null) financePayload.custoAquisicao = Number(sourceAcquisition);
          transaction.set(financeRef, financePayload, { merge: true });
        }
        const barn = barnSnapshot?.exists() ? barnSnapshot.data() : {};
        if (barn.activeFlockId && barn.activeFlockId !== id) {
          throw new Error('O galpão está ocupado por outro lote; o fechamento foi cancelado.');
        }
        const existingUntil = timestampToMillis(barn.blockedUntil);
        const requestedUntil = releaseDate ? releaseDate.getTime() : 0;
        const keepExistingBlock = existingUntil > requestedUntil;
        if (barnRef) {
          transaction.set(barnRef, {
            tipo: 'manejo', recordLock: true, lockType: 'barn',
            barnName: safeText(currentFlock.galpao || currentFlock.setor),
            revision: Number(barn.revision || 0) + 1,
            blockedUntil: keepExistingBlock ? barn.blockedUntil : (releaseDate || null),
            blockedByFlockId: keepExistingBlock ? (barn.blockedByFlockId || id) : id,
            activeFlockId: null,
            updatedAt: serverTimestamp(), updatedBy: user.uid
          });
        }
        if (!taskSnapshot.exists() || taskSnapshot.data().status === 'cancelado') {
          taskPayload = {
            type: 'vazio_sanitario',
            title: 'Vazio sanitário · ' + safeText(currentFlock.nome || currentFlock.codigo || id),
            date: summary.dataEncerramento || new Date().toISOString().slice(0, 10),
            releaseDate: releaseText,
            durationDays: Number(summary.vazioSanitarioDias || 0),
            flockId: id,
            cycleId,
            status: 'pendente',
            notes: 'Motivo: ' + safeText(summary.motivoEncerramento)
              + (summary.observacaoEncerramento ? '. ' + safeText(summary.observacaoEncerramento) : ''),
            createdBy: user.uid,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp()
          };
          transaction.set(taskRef, taskPayload);
        }
        transaction.delete(sourceRef);
      });
      return {
        closed: true, cycleId, linkedRecords: currentRows.length,
        sanitaryTask: taskPayload ? { id: taskRef.id, ...taskPayload } : null
      };
    } catch (error) {
      // Não deixa lote preso em "closing" quando a validação final falha.
      await runTransaction(db, async (transaction) => {
        const current = await transaction.get(sourceRef);
        if (current.exists()
            && current.data().lifecycleStatus === 'closing'
            && current.data().lifecycleOperationId === closeOperationToken) {
          transaction.update(sourceRef, {
            lifecycleStatus: 'active',
            lifecycleChangedAt: serverTimestamp(),
            lifecycleChangedBy: user.uid,
            updatedAt: serverTimestamp()
          });
        }
      }).catch(() => {});
      throw error;
    }
  },

  async reopen(farmId, flockId) {
    assertCloudReady();
    const safeFarmId = assertFarmId(farmId);
    const id = safeText(flockId);
    if (!id) throw new Error('Identificador do lote inválido.');
    const closedRef = farmDoc(safeFarmId, 'closed_flocks', id);
    const activeRef = farmDoc(safeFarmId, 'flocks', id);
    const flockLockRef = flockRecordLockRef(safeFarmId, id);
    const user = requireCurrentUser();
    let reopenedCycleId = 1;
    const reopened = await runTransaction(db, async (transaction) => {
      const [closedSnapshot, activeSnapshot, flockLockSnapshot] = await Promise.all([
        transaction.get(closedRef),
        transaction.get(activeRef),
        transaction.get(flockLockRef)
      ]);
      if (!closedSnapshot.exists()) throw new Error('Lote encerrado não encontrado.');
      if (activeSnapshot.exists()) throw new Error('Já existe um ciclo ativo para este lote.');
      const data = closedSnapshot.data();
      if (data.status === 'reaberto') throw new Error('Este lote já foi reaberto.');
      const financeKeys = ['sales', 'expenses', 'realizedBalance', 'totalCost', 'custoAquisicao'];
      const hasLegacyFinance = financeKeys.some((key) => data[key] !== undefined && data[key] !== null);
      const mayMigrateFinance = canViewFinancialsInCurrentContext();
      if (hasLegacyFinance && !mayMigrateFinance) {
        throw new Error('Este arquivo ainda contém dados financeiros antigos. Entre como proprietário/administrador uma vez para a migração automática antes de reabri-lo.');
      }
      const currentCycleId = Number(data.cycleId || 1);
      reopenedCycleId = currentCycleId;
      const financeRef = farmDoc(safeFarmId, 'closed_flock_finance', id + '__cycle_' + currentCycleId);
      const baseFinanceRef = farmDoc(safeFarmId, 'closed_flock_finance', id);
      const financeSnapshots = mayMigrateFinance
        ? await Promise.all([transaction.get(financeRef), transaction.get(baseFinanceRef)])
        : [null, null];
      const financeSnapshot = financeSnapshots[0];
      const baseFinanceSnapshot = financeSnapshots[1];
      // Reabrir desfaz o encerramento do mesmo grupo; não cria novo ciclo nem zera idade/aves.
      const restored = { ...data };
      [
        'status','closedAt','originalId','dataEncerramento','motivoEncerramento',
        'observacaoEncerramento','vazioSanitarioDias','dataLiberacaoGalpao',
        'releaseDate','durationDays','mortality','birdsDiscarded','birdsSold',
        'eggsGood','eggsBroken','eggsDirty','productionKg','sales','expenses',
        'realizedBalance','custoAquisicao','totalCost','linkedRecords','avesVivasFinal','viabilidadeFinalPct',
        'summaryBasis','recordsRevision','lifecycleStatus'
      ].forEach((key) => { delete restored[key]; });
      restored.cycleId = currentCycleId;
      const nowDate = new Date();
      const restoredData = {
        ...restored,
        status: 'ativo',
        cycleId: currentCycleId,
        reopenedAt: serverTimestamp(),
        reopenedBy: user.uid,
        updatedAt: serverTimestamp()
      };
      const lock = flockLockSnapshot.exists() ? flockLockSnapshot.data() : {};
      const barnName = safeText(data.galpao || data.setor);
      const actualBarnRef = data.barnLockId
        ? farmDoc(safeFarmId, 'flocks', safeText(data.barnLockId))
        : (barnName ? barnRecordLockRef(safeFarmId, barnName) : null);
      restored.lifecycleStatus = 'active';
      restoredData.lifecycleStatus = 'active';
      restoredData.cycleId = currentCycleId;
      if (actualBarnRef) {
        restored.barnLockId = actualBarnRef.id;
        restoredData.barnLockId = actualBarnRef.id;
      } else {
        delete restored.barnLockId;
        delete restoredData.barnLockId;
      }
      restoredData.financiallySanitized = true;
      const vacancyTaskRef = farmDoc(safeFarmId, 'sanitary', safeText(data.sanitaryTaskId || ('void_' + id + '_' + currentCycleId)));
      const refs = actualBarnRef ? [actualBarnRef, vacancyTaskRef] : [vacancyTaskRef];
      const relatedSnapshots = await Promise.all(refs.map((ref) => transaction.get(ref)));
      const barnSnapshot = actualBarnRef ? relatedSnapshots[0] : null;
      const taskSnapshot = actualBarnRef ? relatedSnapshots[1] : relatedSnapshots[0];
      const barn = barnSnapshot?.exists() ? barnSnapshot.data() : {};
      const financeExisting = financeSnapshot?.exists() ? financeSnapshot.data() : {};
      const baseFinanceExisting = baseFinanceSnapshot?.exists() ? baseFinanceSnapshot.data() : {};
      const baseFinanceIsNewer = timestampToMillis(baseFinanceExisting.updatedAt)
        > timestampToMillis(financeExisting.updatedAt);
      const financePatch = {};
      if (mayMigrateFinance) {
        financeKeys.forEach((key) => {
          const latestStored = baseFinanceIsNewer ? baseFinanceExisting[key] : financeExisting[key];
          if (latestStored !== undefined && latestStored !== null) {
            if (baseFinanceIsNewer || financeExisting[key] === undefined || financeExisting[key] === null) {
              financePatch[key] = latestStored;
            }
          } else if (data[key] !== undefined && data[key] !== null) {
            financePatch[key] = data[key];
          }
        });
      }
      if (actualBarnRef && barn.activeFlockId && barn.activeFlockId !== id) {
        throw new Error('O galpão já está ocupado pelo lote ' + barn.activeFlockId + '. Não é possível reabrir este ciclo nele.');
      }
      const archivedRelease = releaseDateMillis(data.dataLiberacaoGalpao || data.releaseDate);
      if ((actualBarnRef && isVacancyActive(barn)) || archivedRelease > Date.now()) {
        const blocked = barn.blockedUntil;
        const blockedDate = actualBarnRef && isVacancyActive(barn)
          ? (blocked?.toDate ? blocked.toDate() : new Date(blocked))
          : new Date(archivedRelease);
        throw new Error('O galpão permanece em vazio sanitário até '
          + blockedDate.toLocaleDateString('pt-BR')
          + '. Não é possível reabrir este lote antes da liberação.');
      }

      // Todas as leituras da transação terminam antes da primeira escrita.
      transaction.set(activeRef, restoredData);
      if (Object.keys(financePatch).length) {
        transaction.set(financeRef, {
          ...financePatch,
          flockId: id,
          cycleId: currentCycleId,
          updatedAt: financeExisting.updatedAt || baseFinanceExisting.updatedAt || data.closedAt || data.updatedAt || serverTimestamp(),
          updatedBy: financeExisting.updatedBy || baseFinanceExisting.updatedBy || user.uid
        }, { merge: true });
      }
      transaction.update(closedRef, {
        status: 'reaberto',
        reopenedAt: serverTimestamp(),
        reopenedBy: user.uid,
        // Documentos operacionais são legíveis por membros; custos ficam somente
        // na subcoleção closed_flock_finance protegida por canViewFinancials.
        custoAquisicao: null,
        totalCost: null,
        sales: null,
        expenses: null,
        realizedBalance: null,
        financiallySanitized: true,
        financialSanitizedAt: serverTimestamp(),
        updatedAt: serverTimestamp()
      });
      transaction.set(flockLockRef, {
        tipo: 'manejo', recordLock: true, lockType: 'flock',
        flockId: id, cycleId: currentCycleId, status: 'active',
        revision: flockLockSnapshot.exists() ? Number(lock.revision || 0) + 1 : 0,
        lastRecordId: safeText(lock.lastRecordId || '__initial__'),
        lastOperation: lock.lastOperation || 'create',
        updatedAt: serverTimestamp(), updatedBy: user.uid
      });
      if (actualBarnRef) {
        transaction.set(actualBarnRef, {
          tipo: 'manejo', recordLock: true, lockType: 'barn',
          barnName,
          revision: Number(barn.revision || 0) + 1,
          blockedUntil: barn.blockedUntil || null,
          blockedByFlockId: barn.blockedByFlockId || null,
          activeFlockId: id,
          updatedAt: serverTimestamp(), updatedBy: user.uid
        });
      }
      if (taskSnapshot.exists()
          && taskSnapshot.data().type === 'vazio_sanitario'
          && taskSnapshot.data().status === 'pendente') {
        transaction.update(vacancyTaskRef, {
          status: 'cancelado',
          cancelledAt: serverTimestamp(),
          cancelledReason: 'Encerramento desfeito; o ciclo original foi reativado.',
          updatedAt: serverTimestamp()
        });
      }
      return { id, ...restored, status: 'ativo', cycleId: currentCycleId, reopenedAt: nowDate.toISOString() };
    });

    // Tarefas legadas (IDs aleatórios) são canceladas fora da transação principal,
    // em lotes limitados. A tarefa determinística do ciclo já foi cancelada atomicamente.
    let sanitationCancellationWarning = null;
    try {
      const taskSnapshot = await getDocs(query(
        collection(db, 'farms', safeFarmId, 'sanitary'),
        where('flockId', '==', id)
      ));
      const deterministicTaskId = 'void_' + id + '_' + reopenedCycleId;
      const pendingLegacy = taskSnapshot.docs.filter((snapshot) => {
        const task = snapshot.data();
        return snapshot.id !== deterministicTaskId
          && task.type === 'vazio_sanitario'
          && task.status === 'pendente'
          && (task.cycleId === undefined || Number(task.cycleId) === reopenedCycleId);
      });
      for (let offset = 0; offset < pendingLegacy.length; offset += 400) {
        const batch = writeBatch(db);
        pendingLegacy.slice(offset, offset + 400).forEach((snapshot) => {
          batch.update(snapshot.ref, {
            status: 'cancelado',
            cancelledAt: serverTimestamp(),
            cancelledReason: 'Encerramento desfeito; o ciclo original foi reativado.',
            updatedAt: serverTimestamp()
          });
        });
        await batch.commit();
      }
    } catch (error) {
      sanitationCancellationWarning = safeText(error?.message || 'Não foi possível cancelar todas as tarefas sanitárias antigas.');
    }
    return { ...reopened, sanitationCancellationWarning };
  },

  async recoverLifecycle(farmId, flockId) {
    assertCloudReady();
    const safeFarmId = assertFarmId(farmId);
    const id = safeText(flockId);
    const user = requireCurrentUser();
    if (!(activeContext?.isAdmin === true
        || (activeContext?.farm?.ownerId && activeContext.farm.ownerId === user.uid))) {
      throw new Error('Somente o proprietário real ou administrador pode recuperar operações interrompidas.');
    }
    const flockRef = farmDoc(safeFarmId, 'flocks', id);
    const archiveRef = farmDoc(safeFarmId, 'closed_flocks', id);
    const flockLockRef = flockRecordLockRef(safeFarmId, id);
    const firstSnapshot = await getDoc(flockRef);
    if (!firstSnapshot.exists()) {
      const archiveSnapshot = await getDoc(archiveRef);
      if (archiveSnapshot.exists() && archiveSnapshot.data().status === 'closed') {
        return { action: 'finalized', id };
      }
      throw new Error('O lote não está mais na coleção ativa; atualize a lista e confira o arquivo.');
    }
    const selected = firstSnapshot.data();
    const state = safeText(selected.lifecycleStatus || 'active').toLowerCase();
    if (!['closing', 'deleting'].includes(state)) {
      throw new Error('O lote não está em closing/deleting. O estado atual é ' + (state || 'active') + '.');
    }
    const selectedUpdatedAt = timestampToMillis(selected.updatedAt);
    const userCanSeeAll = canViewFinancialsInCurrentContext();

    if (state === 'closing') {
      const [archiveSnapshot, lockSnapshot] = await Promise.all([
        getDoc(archiveRef), getDoc(flockLockRef)
      ]);
      const archiveClosed = archiveSnapshot.exists() && archiveSnapshot.data().status === 'closed';
      const lockClosed = lockSnapshot.exists() && lockSnapshot.data().status === 'closed';
      if (archiveClosed && lockClosed) {
        await runTransaction(db, async (transaction) => {
          const [currentSnapshot, currentArchive, currentLock] = await Promise.all([
            transaction.get(flockRef), transaction.get(archiveRef), transaction.get(flockLockRef)
          ]);
          if (!currentSnapshot.exists()) return;
          if (currentSnapshot.data().lifecycleStatus !== 'closing'
              || !currentArchive.exists() || currentArchive.data().status !== 'closed'
              || !currentLock.exists() || currentLock.data().status !== 'closed') {
            throw new Error('O estado mudou durante a recuperação; nada foi alterado.');
          }
          transaction.delete(flockRef);
        });
        return { action: 'finalized', id };
      }
      if (archiveClosed !== lockClosed) {
        throw new Error('O lote e o arquivo estão inconsistentes. A recuperação automática foi interrompida para proteger o histórico.');
      }
      await runTransaction(db, async (transaction) => {
        const [currentSnapshot, currentArchive, currentLock] = await Promise.all([
          transaction.get(flockRef), transaction.get(archiveRef), transaction.get(flockLockRef)
        ]);
        if (!currentSnapshot.exists()) throw new Error('O lote já foi removido por outra sessão.');
        const current = currentSnapshot.data();
        if (current.lifecycleStatus !== 'closing'
            || timestampToMillis(current.updatedAt) !== selectedUpdatedAt
            || (currentArchive.exists() && currentArchive.data().status === 'closed')) {
          throw new Error('O estado do lote mudou; atualize a tela antes de recuperar.');
        }
        transaction.update(flockRef, {
          lifecycleStatus: 'active',
          lifecycleChangedAt: serverTimestamp(),
          lifecycleChangedBy: user.uid,
          updatedAt: serverTimestamp()
        });
        if (currentLock.exists() && currentLock.data().status !== 'active') {
          const lock = currentLock.data();
          transaction.update(flockLockRef, {
            status: 'active',
            revision: Number(lock.revision || 0) + 1,
            lastRecordId: safeText(lock.lastRecordId || '__initial__'),
            lastOperation: lock.lastOperation || 'create',
            updatedAt: serverTimestamp(),
            updatedBy: user.uid
          });
        }
      });
      return { action: 'reverted', id };
    }

    const linked = await queryRecordsForFlock(safeFarmId, id, userCanSeeAll);
    if (linked.length) {
      await runTransaction(db, async (transaction) => {
        const current = await transaction.get(flockRef);
        if (!current.exists() || current.data().lifecycleStatus !== 'deleting'
            || timestampToMillis(current.data().updatedAt) !== selectedUpdatedAt) {
          throw new Error('O lote mudou durante a recuperação; atualize e tente novamente.');
        }
        transaction.update(flockRef, {
          lifecycleStatus: 'active',
          lifecycleChangedAt: serverTimestamp(),
          lifecycleChangedBy: user.uid,
          updatedAt: serverTimestamp()
        });
      });
      return { action: 'reverted', id, linkedRecords: linked.length };
    }

    const barnName = safeText(selected.galpao || selected.setor);
    const barnRef = selected.barnLockId
      ? farmDoc(safeFarmId, 'flocks', safeText(selected.barnLockId))
      : (barnName ? barnRecordLockRef(safeFarmId, barnName) : null);
    const markerRef = lifecycleLockRef(safeFarmId, 'flock_' + id);
    const reads = [
      transaction => transaction.get(flockRef),
      transaction => transaction.get(archiveRef),
      transaction => transaction.get(flockLockRef),
      transaction => transaction.get(markerRef)
    ];
    if (barnRef) reads.push(transaction => transaction.get(barnRef));
    await runTransaction(db, async (transaction) => {
      const snapshots = await Promise.all(reads.map(read => read(transaction)));
      const [currentSnapshot, archiveSnapshot, lockSnapshot, markerSnapshot] = snapshots;
      const barnSnapshot = barnRef ? snapshots[4] : null;
      if (!currentSnapshot.exists() || currentSnapshot.data().lifecycleStatus !== 'deleting'
          || timestampToMillis(currentSnapshot.data().updatedAt) !== selectedUpdatedAt) {
        throw new Error('O lote mudou durante a recuperação; atualize e tente novamente.');
      }
      if (archiveSnapshot.exists() && archiveSnapshot.data().status === 'closed') {
        throw new Error('O lote foi encerrado; a exclusão foi cancelada para preservar o arquivo.');
      }
      if (markerSnapshot.exists()) throw new Error('Já existe um marcador de exclusão. Atualize o lote antes de tentar novamente.');
      const barn = barnSnapshot?.exists() ? barnSnapshot.data() : {};
      if (barn.activeFlockId && barn.activeFlockId !== id) {
        throw new Error('O galpão agora está vinculado a outro lote; a recuperação não apagará esse vínculo.');
      }
      transaction.set(markerRef, {
        action: 'delete_active_flock',
        flockId: id,
        expectedUpdatedAt: currentSnapshot.data().updatedAt,
        status: 'complete',
        deletedBy: user.uid,
        deletedAt: serverTimestamp()
      });
      transaction.delete(flockRef);
      if (barnRef && barnSnapshot?.exists()) {
        transaction.update(barnRef, {
          activeFlockId: null,
          revision: Number(barn.revision || 0) + 1,
          updatedAt: serverTimestamp(),
          updatedBy: user.uid
        });
      }
      if (lockSnapshot.exists()) {
        const lock = lockSnapshot.data();
        transaction.update(flockLockRef, {
          status: 'deleted',
          revision: Number(lock.revision || 0) + 1,
          lastRecordId: safeText(lock.lastRecordId || '__initial__'),
          lastOperation: lock.lastOperation || 'create',
          updatedAt: serverTimestamp(),
          updatedBy: user.uid
        });
      }
    });
    return { action: 'deleted', id };
  },

  async removeClosed(farmId, flockId) {
    assertCloudReady();
    const safeFarmId = assertFarmId(farmId);
    const id = safeText(flockId);
    if (!id) throw new Error('Identificador do lote inválido.');
    const user = requireCurrentUser();
    const closedRef = farmDoc(safeFarmId, 'closed_flocks', id);
    const activeRef = farmDoc(safeFarmId, 'flocks', id);
    const financeRef = farmDoc(safeFarmId, 'closed_flock_finance', id);
    const markerRef = lifecycleLockRef(safeFarmId, 'archive_' + id);

    // Fixe a versão que o usuário efetivamente selecionou antes da transação.
    const selectedArchiveSnapshot = await getDoc(closedRef);
    if (!selectedArchiveSnapshot.exists() || selectedArchiveSnapshot.data().status !== 'closed') {
      throw new Error('Arquivo do lote não encontrado ou já reaberto.');
    }
    const selectedArchive = selectedArchiveSnapshot.data();
    const selectedUpdatedAt = timestampToMillis(selectedArchive.updatedAt);
    const selectedClosedAt = timestampToMillis(selectedArchive.closedAt);
    const selectedCycleId = Number(selectedArchive.cycleId || 1);

    await runTransaction(db, async (transaction) => {
      const [closedSnapshot, activeSnapshot, markerSnapshot] = await Promise.all([
        transaction.get(closedRef), transaction.get(activeRef), transaction.get(markerRef)
      ]);
      if (!closedSnapshot.exists()) throw new Error('Arquivo do lote não encontrado.');
      const archive = closedSnapshot.data();
      if (archive.status !== 'closed') {
        throw new Error('Somente um ciclo encerrado pode ser excluído.');
      }
      if (activeSnapshot.exists()) {
        throw new Error('O lote foi reaberto; o histórico não será excluído.');
      }
      if (timestampToMillis(archive.updatedAt) !== selectedUpdatedAt
          || timestampToMillis(archive.closedAt) !== selectedClosedAt
          || Number(archive.cycleId || 1) !== selectedCycleId) {
        throw new Error('O arquivo mudou depois que a exclusão foi solicitada. Atualize a lista e confirme novamente.');
      }
      const existingMarker = markerSnapshot.exists() ? markerSnapshot.data() : {};
      if (existingMarker.expectedUpdatedAt
          && timestampToMillis(existingMarker.expectedUpdatedAt) === selectedUpdatedAt) {
        throw new Error('Esta versão do arquivo já foi excluída.');
      }
      // A transação só pode apagar a versão previamente selecionada. Uma reabertura
      // ou novo fechamento muda updatedAt/closedAt/cycleId e invalida esta tentativa.
      transaction.set(markerRef, {
        action: 'delete_closed_archive',
        flockId: id,
        expectedUpdatedAt: archive.updatedAt,
        status: 'complete',
        deletedBy: user.uid,
        deletedAt: serverTimestamp()
      });
      transaction.delete(closedRef);
      transaction.delete(financeRef);
    });
    return true;
  },

  async listClosed(farmId, includeFinancials = null) {
    assertCloudReady();
    const safeFarmId = assertFarmId(farmId);
    const mayReadFinancials = includeFinancials === true
      || (includeFinancials === null && canViewFinancialsInCurrentContext());
    const base = collection(db, 'farms', safeFarmId, 'closed_flocks');
    // O documento operacional inteiro é seguro após a migração pré-deploy;
    // manter a consulta antiga (somente orderBy) preserva a compatibilidade da main.
    const result = await getDocs(query(base, orderBy('closedAt', 'desc')));
    let flocks = docsArray(result);
    if (!flocks.length) return flocks;

    // Migração incremental e idempotente dos arquivos legados. Um usuário com
    // permissão financeira e de gestão move os campos protegidos para a coleção
    // privada antes de liberar o documento operacional para membros comuns.
    if (mayReadFinancials && canManageFlockDataInCurrentContext()) {
      flocks = await Promise.all(flocks.map(async (flock) => {
        if (flock.financiallySanitized === true) return flock;
        const archiveRef = farmDoc(safeFarmId, 'closed_flocks', safeText(flock.id));
        const financeId = String(flock.originalId || flock.id)
          + (flock.status === 'reaberto' ? '__cycle_' + Number(flock.cycleId || 1) : '');
        const financeRef = farmDoc(safeFarmId, 'closed_flock_finance', financeId);
        let sanitized = { ...flock };
        try {
          await runTransaction(db, async (transaction) => {
          const currentSnapshot = await transaction.get(archiveRef);
          if (!currentSnapshot.exists()) return;
          const current = currentSnapshot.data();
          const financeKeys = ['sales', 'expenses', 'realizedBalance', 'totalCost', 'custoAquisicao'];
          const hasNoLegacyFinance = financeKeys.every((key) =>
            current[key] === null || current[key] === undefined
          );
          if (current.financiallySanitized === true && hasNoLegacyFinance) {
            sanitized = { id: flock.id, ...current };
            return;
          }
          const financeSnapshot = await transaction.get(financeRef);
          const existingFinance = financeSnapshot.exists() ? financeSnapshot.data() : {};
          const finance = {};
          ['sales', 'expenses', 'realizedBalance', 'totalCost', 'custoAquisicao'].forEach((key) => {
            if (!Object.prototype.hasOwnProperty.call(existingFinance, key)
                && Object.prototype.hasOwnProperty.call(current, key)
                && current[key] !== undefined && current[key] !== null) {
              finance[key] = current[key];
            }
          });
          if (Object.keys(finance).length) {
            transaction.set(financeRef, {
              ...finance,
              flockId: safeText(current.originalId || current.id || flock.id),
              cycleId: Number(current.cycleId || 1),
              // Preserve source-cycle chronology; migration time must not make old
              // finance appear newer than reopenedAt in the active-lot UI.
              updatedAt: existingFinance.updatedAt || current.closedAt || current.updatedAt || serverTimestamp(),
              updatedBy: existingFinance.updatedBy || activeContext?.user?.uid || requireCurrentUser().uid
            }, { merge: true });
          }
          transaction.update(archiveRef, {
            sales: null,
            expenses: null,
            realizedBalance: null,
            totalCost: null,
            custoAquisicao: null,
            financiallySanitized: true,
            financialSanitizedAt: serverTimestamp(),
            updatedAt: current.updatedAt || serverTimestamp()
          });
          sanitized = {
            id: flock.id,
            ...current,
            sales: null,
            expenses: null,
            realizedBalance: null,
            totalCost: null,
            custoAquisicao: null,
            financiallySanitized: true
          };
          });
        } catch (error) {
          // A falha na limpeza de um arquivo não pode impedir a abertura da granja.
          console.warn('[Granja Modular] Limpeza financeira sob demanda falhou para o lote ' + flock.id + ':', error);
          sanitized = { id: flock.id, ...flock };
        }
        return sanitized;
      }));
    }

    if (!mayReadFinancials) {
      return flocks.map((flock) => {
        const safeFlock = { ...flock };
        ['sales', 'expenses', 'realizedBalance', 'totalCost', 'custoAquisicao'].forEach((key) => {
          delete safeFlock[key];
        });
        return safeFlock;
      });
    }

    const settled = await Promise.all(flocks.map(async (flock) => {
      const financeId = safeText(flock.originalId || flock.id);
      const cycleFinanceRef = farmDoc(
        safeFarmId, 'closed_flock_finance',
        financeId + '__cycle_' + Number(flock.cycleId || 1)
      );
      const baseFinanceRef = farmDoc(safeFarmId, 'closed_flock_finance', financeId);
      const cycleFinance = await getDoc(cycleFinanceRef);
      const finance = cycleFinance.exists()
        ? cycleFinance
        : await getDoc(baseFinanceRef);
      return { flock, finance: snapshotObject(finance) || {} };
    }));
    return settled.map(({ flock, finance }) => {
      const reopenedAt = timestampToMillis(flock.reopenedAt);
      const cycleStartedAt = timestampToMillis(flock.cycleStartedAt);
      const financeUpdatedAt = timestampToMillis(finance.updatedAt);
      const financeCycleMatches = finance.cycleId !== undefined
        && Number(finance.cycleId) === Number(flock.cycleId || 1);
      const hasCurrentCycleFinance = reopenedAt
        ? financeUpdatedAt > reopenedAt
        : (financeCycleMatches || (!cycleStartedAt && !finance.cycleId));
      return { ...flock, ...(hasCurrentCycleFinance ? finance : {}) };
    });
  }
};

const SettingsBridge = {
  async get(farmId) {
    assertCloudReady();
    const [generalSnapshot, limitsSnapshot, farmSnapshot] = await Promise.all([
      getDoc(farmDoc(farmId, 'settings', 'general')),
      getDoc(farmDoc(farmId, 'limits', 'current')),
      getDoc(doc(db, 'farms', farmId))
    ]);
    return {
      general: snapshotObject(generalSnapshot) || {},
      limits: snapshotObject(limitsSnapshot) || {},
      farm: snapshotObject(farmSnapshot) || {}
    };
  },

  async save(farmId, data) {
    assertCloudReady();
    const general = { ...data, updatedAt: serverTimestamp() };
    await setDoc(farmDoc(farmId, 'settings', 'general'), general, { merge: true });
    const farmUpdates = {};
    if (Object.prototype.hasOwnProperty.call(data, 'granjaNome')) farmUpdates.name = safeText(data.granjaNome);
    if (Object.prototype.hasOwnProperty.call(data, 'cidade')) farmUpdates.city = safeText(data.cidade);
    if (Object.keys(farmUpdates).length) {
      farmUpdates.updatedAt = serverTimestamp();
      await updateDoc(doc(db, 'farms', farmId), farmUpdates);
    }
    return true;
  },

  async saveLimits(farmId, limits) {
    assertCloudReady();
    await setDoc(farmDoc(farmId, 'limits', 'current'), {
      ...limits,
      updatedAt: serverTimestamp(),
      updatedBy: requireCurrentUser().uid
    }, { merge: true });
    return true;
  },

  async getLimits(farmId) {
    assertCloudReady();
    const snapshot = await getDoc(farmDoc(farmId, 'limits', 'current'));
    return snapshotObject(snapshot) || {};
  }
};

const SanitaryBridge = {
  async list(farmId) {
    assertCloudReady();
    const result = await getDocs(query(
      collection(db, 'farms', assertFarmId(farmId), 'sanitary'),
      orderBy('date', 'asc')
    ));
    return docsArray(result);
  },

  async add(farmId, data) {
    assertCloudReady();
    const user = requireCurrentUser();
    const safeFarmId = assertFarmId(farmId);
    const operationId = operationDocumentId('op_', data?.idempotencyKey);
    const base = collection(db, 'farms', safeFarmId, 'sanitary');
    const ref = operationId ? doc(base, operationId) : doc(base);
    const payload = {
      ...data,
      createdBy: user.uid,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp()
    };
    delete payload.idempotencyKey;
    if (!operationId) {
      const created = await addDoc(base, payload);
      return { id: created.id, ...data };
    }
    return runTransaction(db, async (transaction) => {
      const prior = await transaction.get(ref);
      if (prior.exists()) return snapshotObject(prior);
      transaction.set(ref, payload);
      return { id: ref.id, ...data };
    });
  },

  async update(farmId, itemId, data) {
    assertCloudReady();
    await updateDoc(farmDoc(farmId, 'sanitary', safeText(itemId)), {
      ...data,
      updatedAt: serverTimestamp()
    });
    return true;
  },

  async remove(farmId, itemId) {
    assertCloudReady();
    await deleteDoc(farmDoc(farmId, 'sanitary', safeText(itemId)));
    return true;
  }
};

function readAsImageBitmap(file) {
  if (typeof createImageBitmap === 'function') return createImageBitmap(file);
  return new Promise((resolve, reject) => {
    const image = new Image();
    const objectUrl = URL.createObjectURL(file);
    image.onload = () => {
      URL.revokeObjectURL(objectUrl);
      resolve(image);
    };
    image.onerror = () => {
      URL.revokeObjectURL(objectUrl);
      reject(new Error('O navegador não conseguiu abrir esta imagem para compressão.'));
    };
    image.src = objectUrl;
  });
}

async function compressImageToJpeg(file) {
  const bitmap = await readAsImageBitmap(file);
  const width = bitmap.width || bitmap.naturalWidth;
  const height = bitmap.height || bitmap.naturalHeight;
  const scale = Math.min(1, 1280 / Math.max(width, height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(width * scale));
  canvas.height = Math.max(1, Math.round(height * scale));
  const context = canvas.getContext('2d', { alpha: false });
  if (!context) throw new Error('Não foi possível preparar a imagem no navegador.');
  context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  if (typeof bitmap.close === 'function') bitmap.close();
  const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.72));
  if (!blob) throw new Error('Falha ao comprimir a imagem para JPEG.');
  return new File([blob], (file.name.replace(/\.[^.]+$/, '') || 'comprovante') + '.jpg', {
    type: 'image/jpeg',
    lastModified: Date.now()
  });
}

async function uploadComprovante(farmId, file) {
  let stage = 'validate-file';
  let safeFarmId = '';
  try {
    assertCloudReady();
    safeFarmId = assertFarmId(farmId);
    if (!(file instanceof File)) throw new TypeError('Selecione um arquivo válido.');
    if (file.size > 5 * 1024 * 1024) throw new Error('O arquivo deve ter no máximo 5 MB.');
    if (!(file.type.startsWith('image/') || file.type === 'application/pdf')) {
      throw new Error('Use uma imagem ou um arquivo PDF.');
    }

    stage = 'prepare-attachment';
    const preparedFile = file.type.startsWith('image/')
      ? await compressImageToJpeg(file)
      : file;
    stage = 'request-cloudinary-signature';
    const signed = await workerPost('/api/cloudinary/sign', { farmId: safeFarmId });
    const form = new FormData();
    form.append('file', preparedFile);
    form.append('api_key', signed.apiKey);
    form.append('timestamp', String(signed.timestamp));
    form.append('folder', signed.folder);
    form.append('allowed_formats', signed.allowedFormats);
    form.append('signature', signed.signature);

    const uploadUrl = 'https://api.cloudinary.com/v1_1/'
      + encodeURIComponent(signed.cloudName) + '/auto/upload';
    stage = 'cloudinary.upload';
    const response = await fetch(uploadUrl, { method: 'POST', body: form });
    const result = await response.json().catch(() => ({}));
    if (!response.ok || !result.secure_url || !result.public_id) {
      throw new Error(result.error?.message || 'O Cloudinary não concluiu o envio do comprovante.');
    }
    return {
      url: result.secure_url,
      publicId: result.public_id,
      bytes: result.bytes || preparedFile.size,
      format: result.format || (preparedFile.type === 'application/pdf' ? 'pdf' : 'jpg')
    };
  } catch (error) {
    console.error('[Granja Modular] uploadComprovante falhou', {
      code: error?.code || null,
      message: error?.message || String(error),
      stage,
      farmId: safeFarmId || null
    });
    throw error;
  }
}

async function dispatchAlert({ farmId, severity = 'info', title, message, test = false, to }) {
  assertCloudReady();
  const path = test ? '/api/alerts/test' : '/api/alerts/dispatch';
  return workerPost(path, { farmId, severity, title, message, to });
}

const LocationBridge = {
  async fetchCep(cep) {
    const digits = String(cep || '').replace(/\D/g, '');
    if (!/^\d{8}$/.test(digits)) throw new Error('Informe um CEP com 8 dígitos.');
    const response = await fetch('https://viacep.com.br/ws/' + digits + '/json/');
    if (!response.ok) throw new Error('Não foi possível consultar o ViaCEP.');
    const result = await response.json();
    if (result.erro) throw new Error('CEP não encontrado.');
    return result;
  },

  async geocodeCity(cityQuery) {
    const queryText = safeText(cityQuery);
    if (queryText.length < 2) throw new Error('Informe o nome da cidade para pesquisar.');
    const url = new URL('https://geocoding-api.open-meteo.com/v1/search');
    url.search = new URLSearchParams({
      name: queryText,
      count: '10',
      language: 'pt',
      format: 'json'
    }).toString();
    const response = await fetch(url);
    if (!response.ok) throw new Error('Falha na pesquisa de localização Open-Meteo.');
    const data = await response.json();
    return (data.results || []).map((item) => ({
      id: item.id,
      name: item.name,
      admin1: item.admin1 || '',
      country: item.country || '',
      latitude: item.latitude,
      longitude: item.longitude,
      timezone: item.timezone || 'America/Fortaleza'
    }));
  },

  async fetchWeather(latitude, longitude) {
    const lat = Number(latitude);
    const lon = Number(longitude);
    if (!Number.isFinite(lat) || !Number.isFinite(lon)
        || lat < -90 || lat > 90 || lon < -180 || lon > 180) {
      throw new Error('Coordenadas geográficas inválidas.');
    }
    const url = new URL('https://api.open-meteo.com/v1/forecast');
    url.search = new URLSearchParams({
      latitude: String(lat),
      longitude: String(lon),
      current: 'temperature_2m,relative_humidity_2m,wind_speed_10m,apparent_temperature',
      timezone: 'auto'
    }).toString();
    const response = await fetch(url);
    if (!response.ok) throw new Error('Falha ao consultar o clima Open-Meteo.');
    return response.json();
  }
};

async function listCollection(pathSegments) {
  const result = await getDocs(collection(db, ...pathSegments));
  return docsArray(result);
}

function downloadJson(filename, data) {
  const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  URL.revokeObjectURL(url);
}

const AdminBridge = {
  async listAllUsers() {
    assertCloudReady();
    return listCollection(['users']);
  },

  async listAllFarms() {
    assertCloudReady();
    return listCollection(['farms']);
  },

  async listFarmMembers(farmId) {
    assertCloudReady();
    return listCollection(['farms', assertFarmId(farmId), 'members']);
  },

  async listAllDevices() {
    assertCloudReady();
    const result = await listCollection(['devices']);
    return result.map((device) => ({
      ...device,
      online: timestampToMillis(device.lastSeenAt) > 0
        && Date.now() - timestampToMillis(device.lastSeenAt) <= 5 * 60 * 1000
    }));
  },

  async registerDevice({ uid, name, farmId, mode = 'test', enabledMetrics = STARTER_METRICS }) {
    assertCloudReady();
    const deviceUid = safeText(uid);
    if (!deviceUid) throw new Error('Informe o UID do usuário ESP32 cadastrado no Firebase Authentication.');
    if (!['test', 'sensor'].includes(mode)) throw new Error('Modo ESP32 inválido.');
    await setDoc(doc(db, 'devices', deviceUid), {
      uid: deviceUid,
      name: safeText(name, 'ESP32'),
      farmId: assertFarmId(farmId),
      mode: mode,
      active: true,
      enabledMetrics: normalizeMetricList(enabledMetrics),
      alertedOffline: false,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp()
    });
    await this.logAuditAction({
      action: 'register_device',
      targetType: 'device',
      targetId: deviceUid,
      details: { farmId, mode, enabledMetrics: normalizeMetricList(enabledMetrics) }
    });
    return true;
  },

  async updateDevice(deviceUid, updates) {
    assertCloudReady();
    const allowed = { ...updates, updatedAt: serverTimestamp() };
    if (Object.prototype.hasOwnProperty.call(allowed, 'enabledMetrics')) {
      allowed.enabledMetrics = normalizeMetricList(allowed.enabledMetrics);
    }
    await updateDoc(doc(db, 'devices', safeText(deviceUid)), allowed);
    await this.logAuditAction({
      action: 'update_device',
      targetType: 'device',
      targetId: safeText(deviceUid),
      details: updates
    });
    return true;
  },

  async setFarmSensors(farmId, metrics) {
    assertCloudReady();
    const allowedMetrics = normalizeMetricList(metrics);
    await updateDoc(doc(db, 'farms', assertFarmId(farmId)), {
      farmAllowedMetrics: allowedMetrics,
      updatedAt: serverTimestamp()
    });
    await this.logAuditAction({
      action: 'set_farm_sensors',
      targetType: 'farm',
      targetId: farmId,
      details: { allowedMetrics }
    });
    return true;
  },

  async setUserSensors(farmId, userUid, {
    allowedMetrics,
    canViewFinancials,
    canControlRelays
  }) {
    assertCloudReady();
    const auditDetails = {};
    const updates = { updatedAt: serverTimestamp() };
    if (Array.isArray(allowedMetrics)) {
      updates.allowedMetrics = normalizeMetricList(allowedMetrics);
      auditDetails.allowedMetrics = updates.allowedMetrics;
    }
    if (typeof canViewFinancials === 'boolean') {
      updates.canViewFinancials = canViewFinancials;
      auditDetails.canViewFinancials = canViewFinancials;
    }
    if (typeof canControlRelays === 'boolean') {
      updates.canControlRelays = canControlRelays;
      auditDetails.canControlRelays = canControlRelays;
    }
    await updateDoc(farmDoc(farmId, 'members', safeText(userUid)), updates);
    await this.logAuditAction({
      action: 'set_user_permissions',
      targetType: 'member',
      targetId: safeText(userUid),
      details: auditDetails
    });
    return true;
  },

  async logAuditAction({ action, targetType, targetId, details = {} }) {
    assertCloudReady();
    const user = requireCurrentUser();
    const ref = await addDoc(collection(db, 'admin_audit_logs'), {
      action: safeText(action),
      targetType: safeText(targetType),
      targetId: safeText(targetId),
      details: details,
      actorUid: user.uid,
      actorEmail: safeText(user.email),
      createdAt: serverTimestamp()
    });
    return ref.id;
  },

  async exportFullBackupJson() {
    assertCloudReady();
    const [users, farms, devices, auditLogs, publicTrace] = await Promise.all([
      this.listAllUsers(),
      this.listAllFarms(),
      this.listAllDevices(),
      listCollection(['admin_audit_logs']),
      listCollection(['public_trace'])
    ]);
    const farmExports = await Promise.all(farms.map(async (farm) => {
      const collections = {};
      for (const collectionName of FARM_SUBCOLLECTIONS) {
        try {
          collections[collectionName] = await listCollection([
            'farms', farm.id, collectionName
          ]);
        } catch (error) {
          collections[collectionName] = { error: error.message || 'Falha na leitura' };
        }
      }
      return { ...farm, collections };
    }));
    const backup = {
      format: 'granja-modular-firestore-export-v1',
      exportedAt: new Date().toISOString(),
      projectId: FIREBASE_CFG.projectId,
      users: users,
      farms: farmExports,
      devices: devices,
      admin_audit_logs: auditLogs,
      public_trace: publicTrace
    };
    downloadJson('granja-modular-backup-' + new Date().toISOString().slice(0, 10) + '.json', backup);
    return backup;
  }
};

const RelayBridge = {
  async add(farmId, data = {}) {
    assertCloudReady();
    const user = requireCurrentUser();
    const ref = await addDoc(collection(db, 'farms', assertFarmId(farmId), 'relays'), {
      name: safeText(data.name, 'Relé'),
      desc: safeText(data.desc),
      desiredOn: false,
      actualOn: false,
      mode: 'manual',
      createdBy: user.uid,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp()
    });
    return { id: ref.id, name: safeText(data.name, 'Relé'), desiredOn: false, actualOn: false };
  },

  async remove(farmId, relayId) {
    assertCloudReady();
    await deleteDoc(farmDoc(farmId, 'relays', safeText(relayId)));
    return true;
  }
};

function traceText(value, fallback = '', maxLength = 120) {
  return safeText(value, fallback)
    .replace(/[\u0000-\u001f\u007f]/g, '')
    .slice(0, maxLength);
}

function validTraceDate(value) {
  if (!value) return true;
  const match = String(value).match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!match) return false;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const date = new Date(Date.UTC(year, month - 1, day));
  return date.getUTCFullYear() === year
    && date.getUTCMonth() === month - 1
    && date.getUTCDate() === day;
}

function traceDateText(value) {
  if (value === null || value === undefined || value === '') return '';
  let candidate = value;
  if (candidate && typeof candidate.toDate === 'function') candidate = candidate.toDate();
  else if (candidate && typeof candidate.toMillis === 'function') candidate = new Date(candidate.toMillis());
  if (candidate instanceof Date) {
    return Number.isFinite(candidate.getTime()) ? candidate.toISOString().slice(0, 10) : '';
  }
  if (typeof candidate === 'number') {
    const date = new Date(candidate);
    return Number.isFinite(date.getTime()) ? date.toISOString().slice(0, 10) : '';
  }
  const text = String(candidate).trim();
  const isoDate = text.match(/^(\d{4}-\d{2}-\d{2})(?:T.*)?$/);
  return isoDate ? isoDate[1] : text;
}

const TraceBridge = {
  async publish(farmId, flock, options = {}) {
    assertCloudReady();
    const safeFarmId = assertFarmId(farmId);
    if (!flock || !flock.id) throw new Error('Lote inválido para publicação.');
    const code = traceText(options.code || flock.traceCode)
      || Array.from(crypto.getRandomValues(new Uint8Array(12)))
        .map((value) => value.toString(16).padStart(2, '0')).join('');
    if (!/^[A-Za-z0-9_-]{12,64}$/.test(code)) {
      throw new Error('Código público de rastreabilidade inválido.');
    }
    const startDate = traceDateText(flock.entrada || flock.dataAlojamento || flock.startDate);
    const endDate = traceDateText(options.endDate || flock.endDate || flock.closedAt);
    if (!validTraceDate(startDate) || !startDate) throw new Error('A data de entrada do lote é inválida.');
    if (!validTraceDate(endDate)) throw new Error('A data de encerramento do lote é inválida.');
    const profile = ['poedeiras', 'corte'].includes(String(flock.perfil || '').toLowerCase())
      ? String(flock.perfil).toLowerCase() : 'não informado';
    const status = traceText(flock.status, 'informado pelo produtor', 40);
    const publicData = {
      code,
      farmId: safeFarmId,
      farmName: traceText(options.farmName, 'Granja participante', 100),
      flockName: traceText(flock.nome, 'Lote sem nome', 100),
      profile,
      lineage: traceText(flock.linhagem, '', 100),
      startDate,
      endDate,
      initialBirds: Number.isSafeInteger(Number(flock.avesIniciais)) && Number(flock.avesIniciais) >= 0
        ? Number(flock.avesIniciais) : null,
      currentBirds: Number.isSafeInteger(Number(flock.avesAtuais)) && Number(flock.avesAtuais) >= 0
        ? Number(flock.avesAtuais) : null,
      status,
      publicNotes: traceText(options.publicNotes, '', 500),
      published: true,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp()
    };
    // setDoc sem merge elimina campos antigos/adicionais potencialmente gravados no documento público.
    await setDoc(doc(db, 'public_trace', code), publicData);
    const collectionName = isClosedFlockStatus(flock.status) ? 'closed_flocks' : 'flocks';
    await updateDoc(farmDoc(safeFarmId, collectionName, safeText(flock.id)), {
      traceCode: code,
      updatedAt: serverTimestamp()
    });
    return code;
  },

  async get(code) {
    assertCloudReady();
    const safeCode = traceText(code, '', 64);
    if (!/^[A-Za-z0-9_-]{12,64}$/.test(safeCode)) {
      throw new Error('Código de rastreabilidade inválido.');
    }
    const snapshot = await getDoc(doc(db, 'public_trace', safeCode));
    const raw = snapshotObject(snapshot);
    if (!raw || raw.published !== true || raw.code !== safeCode) {
      throw new Error('Registro público não encontrado ou indisponível.');
    }
    // Nunca entrega o documento cru do Firestore ao componente de rastreabilidade.
    return {
      code: safeCode,
      farmName: traceText(raw.farmName, 'Granja participante', 100),
      flockName: traceText(raw.flockName, 'Lote sem nome', 100),
      profile: traceText(raw.profile, '', 40),
      lineage: traceText(raw.lineage, '', 100),
      startDate: validTraceDate(raw.startDate) ? raw.startDate : '',
      endDate: validTraceDate(raw.endDate) ? raw.endDate : '',
      initialBirds: Number.isSafeInteger(raw.initialBirds) && raw.initialBirds >= 0 ? raw.initialBirds : null,
      currentBirds: Number.isSafeInteger(raw.currentBirds) && raw.currentBirds >= 0 ? raw.currentBirds : null,
      status: traceText(raw.status, '', 40),
      publicNotes: traceText(raw.publicNotes, '', 500),
      published: true
    };
  }
};

const PrivacyBridge = {
  async exportFarmData(farmId, context = activeContext) {
    assertCloudReady();
    if (!context || context.farmId !== farmId) {
      throw new Error('A exportação LGPD só pode incluir a granja vinculada à sessão atual.');
    }
    const member = context.member || {};
    const allowedMetrics = normalizeMetricList(member.allowedMetrics);
    const [farmSnapshot, settings, flocks, closedFlocks, records, sanitary, latest, history, relays] = await Promise.all([
      getDoc(doc(db, 'farms', farmId)),
      SettingsBridge.get(farmId),
      FlocksBridge.list(farmId),
      FlocksBridge.listClosed(
        farmId,
        context.isAdmin === true || member.role === 'owner' || member.canViewFinancials === true
      ),
      RecordsBridge.list(farmId, member.role === 'owner' || member.canViewFinancials === true, context.isAdmin === true),
      SanitaryBridge.list(farmId),
      Promise.all(allowedMetrics.map(async (metric) => {
        const snap = await getDoc(farmDoc(farmId, 'sensor_latest', metric));
        return snapshotObject(snap);
      })),
      SensorBridge.fetchHistory(farmId, allowedMetrics, context.isAdmin === true, 1000),
      listCollection(['farms', farmId, 'relays'])
    ]);
    const result = {
      exportedAt: new Date().toISOString(),
      user: {
        uid: context.user.uid,
        email: context.user.email || null
      },
      farm: snapshotObject(farmSnapshot),
      settings: settings,
      flocks: flocks,
      closed_flocks: closedFlocks,
      records: records,
      sanitary: sanitary,
      sensor_latest: latest.filter(Boolean),
      sensor_history: history,
      relays: relays,
      allowedMetrics: allowedMetrics
    };
    downloadJson('meus-dados-granja-' + new Date().toISOString().slice(0, 10) + '.json', result);
    return result;
  }
};

const GranjaCloud = Object.freeze({
  configured: FIREBASE_READY,
  mode: FIREBASE_READY ? 'firebase' : 'demo',
  sdkVersion: SDK_VERSION,
  projectId: FIREBASE_READY ? FIREBASE_CFG.projectId : null,
  relayTransport: CFG.relayTransport || 'firestore',
  STARTER_METRICS,
  ADVANCED_METRICS,
  ALL_METRICS,
  AuthBridge,
  SensorBridge,
  RecordsBridge,
  FlocksBridge,
  SettingsBridge,
  SanitaryBridge,
  RelayBridge,
  TraceBridge,
  AdminBridge,
  PrivacyBridge,
  LocationBridge,
  uploadComprovante,
  dispatchAlert,
  get db() { return db; },
  get auth() { return auth; }
});

window.GranjaCloud = GranjaCloud;
console.info('[Granja Modular] Ponte Firebase carregada:', GranjaCloud.mode);
