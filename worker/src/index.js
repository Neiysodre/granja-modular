const FIREBASE_JWKS_URL = 'https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com';
const FIRESTORE_API = 'https://firestore.googleapis.com/v1';
const MAX_REQUEST_BYTES = 65536;

function isAllowedOrigin(origin, env) {
  if (!origin) return true;
  const origins = String(env.ALLOWED_ORIGINS || '').split(',').map(function (v) {
    return v.trim();
  }).filter(Boolean);
  if (origins.indexOf(origin) !== -1) return true;
  return env.ALLOW_LOCALHOST === 'true'
    && /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin);
}

function jsonResponse(request, env, data, status) {
  const headers = {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
    'x-content-type-options': 'nosniff',
    'vary': 'Origin'
  };
  const origin = request.headers.get('Origin');
  if (origin && isAllowedOrigin(origin, env)) {
    headers['access-control-allow-origin'] = origin;
    headers['access-control-allow-methods'] = 'GET, POST, OPTIONS';
    headers['access-control-allow-headers'] = 'Authorization, Content-Type';
    headers['access-control-max-age'] = '86400';
  }
  return new Response(status === 204 ? null : JSON.stringify(data), {
    status: status || 200,
    headers: headers
  });
}

function base64UrlToBytes(value) {
  const normalized = value.replace(/-/g, '+').replace(/_/g, '/');
  const padded = normalized + '='.repeat((4 - normalized.length % 4) % 4);
  const binary = atob(padded);
  const result = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) result[i] = binary.charCodeAt(i);
  return result;
}

function bytesToBase64Url(bytes) {
  let binary = '';
  for (let i = 0; i < bytes.length; i += 1) binary += String.fromCharCode(bytes[i]);
  return btoa(binary).replace(/=/g, '').replace(/\+/g, '-').replace(/\//g, '_');
}

function decodeJwtPart(value) {
  return JSON.parse(new TextDecoder().decode(base64UrlToBytes(value)));
}

async function getFirebaseJwks(forceRefresh) {
  const cacheKey = new Request(FIREBASE_JWKS_URL);
  if (!forceRefresh) {
    try {
      const cached = await caches.default.match(cacheKey);
      if (cached) return await cached.json();
    } catch (_) {
      // O cache é uma otimização; a consulta oficial continua sendo a fonte.
    }
  }

  const response = await fetch(FIREBASE_JWKS_URL, {
    headers: { accept: 'application/json' }
  });
  if (!response.ok) throw new Error('Falha ao consultar as chaves públicas do Firebase.');
  const jwks = await response.json();
  try {
    await caches.default.put(cacheKey, new Response(JSON.stringify(jwks), {
      headers: { 'content-type': 'application/json', 'cache-control': 'public, max-age=3600' }
    }));
  } catch (_) {
    // O Worker segue sem cache se o recurso não estiver disponível.
  }
  return jwks;
}

async function verifyFirebaseIdToken(token, projectId) {
  const parts = String(token || '').split('.');
  if (parts.length !== 3 || !projectId) throw new Error('Firebase ID Token ausente ou malformado.');
  const header = decodeJwtPart(parts[0]);
  const claims = decodeJwtPart(parts[1]);
  const now = Math.floor(Date.now() / 1000);

  if (header.alg !== 'RS256' || !header.kid
      || claims.aud !== projectId
      || claims.iss !== 'https://securetoken.google.com/' + projectId
      || typeof claims.sub !== 'string' || claims.sub.length < 1 || claims.sub.length > 128
      || typeof claims.exp !== 'number' || typeof claims.iat !== 'number'
      || typeof claims.auth_time !== 'number'
      || claims.exp <= now || claims.iat > now + 60 || claims.auth_time > now + 60) {
    throw new Error('Declarações ou validade do Firebase ID Token inválidas.');
  }

  let jwks = await getFirebaseJwks(false);
  let jwk = (jwks.keys || []).find(function (item) { return item.kid === header.kid; });
  if (!jwk) {
    jwks = await getFirebaseJwks(true);
    jwk = (jwks.keys || []).find(function (item) { return item.kid === header.kid; });
  }
  if (!jwk) throw new Error('Chave pública do Firebase não encontrada.');

  const publicKey = await crypto.subtle.importKey(
    'jwk',
    jwk,
    { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' },
    false,
    ['verify']
  );
  const valid = await crypto.subtle.verify(
    'RSASSA-PKCS1-v1_5',
    publicKey,
    base64UrlToBytes(parts[2]),
    new TextEncoder().encode(parts[0] + '.' + parts[1])
  );
  if (!valid) throw new Error('Assinatura do Firebase ID Token inválida.');
  return { uid: claims.sub, email: claims.email || null, claims: claims };
}

function decodeFirestoreValue(value) {
  if (!value || typeof value !== 'object') return null;
  if ('stringValue' in value) return value.stringValue;
  if ('booleanValue' in value) return value.booleanValue;
  if ('integerValue' in value) return Number(value.integerValue);
  if ('doubleValue' in value) return Number(value.doubleValue);
  if ('timestampValue' in value) return value.timestampValue;
  if ('nullValue' in value) return null;
  if (value.arrayValue) return (value.arrayValue.values || []).map(decodeFirestoreValue);
  if (value.mapValue) return decodeFirestoreFields(value.mapValue.fields || {});
  return null;
}

function decodeFirestoreFields(fields) {
  const output = {};
  Object.keys(fields || {}).forEach(function (key) {
    output[key] = decodeFirestoreValue(fields[key]);
  });
  return output;
}

async function getFirestoreDocument(env, path, idToken) {
  const url = FIRESTORE_API + '/projects/' + encodeURIComponent(env.FIREBASE_PROJECT_ID)
    + '/databases/(default)/documents/' + path;
  const response = await fetch(url, { headers: { authorization: 'Bearer ' + idToken } });
  if (response.status === 403 || response.status === 404) return null;
  if (!response.ok) throw new Error('Erro ao consultar autorização no Firestore.');
  const document = await response.json();
  return decodeFirestoreFields(document.fields || {});
}

async function verifyFarmAccess(env, farmId, user, idToken) {
  const admin = await getFirestoreDocument(
    env, 'platform_admins/' + encodeURIComponent(user.uid), idToken
  );
  if (admin && admin.active === true) return { isAdmin: true, member: null };

  const member = await getFirestoreDocument(
    env,
    'farms/' + encodeURIComponent(farmId) + '/members/' + encodeURIComponent(user.uid),
    idToken
  );
  if (!member || !['owner', 'operator'].includes(member.role)) {
    throw new Error('Usuário não possui acesso a esta granja.');
  }
  return { isAdmin: false, member: member };
}

function bearerToken(request) {
  const value = request.headers.get('Authorization') || '';
  const match = value.match(/^Bearer\s+(.+)$/i);
  return match ? match[1].trim() : '';
}

async function authenticate(request, env) {
  const token = bearerToken(request);
  if (!token) throw new Error('Firebase ID Token não informado.');
  return { token: token, user: await verifyFirebaseIdToken(token, env.FIREBASE_PROJECT_ID) };
}

function sanitizeFarmId(value) {
  const farmId = String(value || '').trim();
  if (!/^[A-Za-z0-9_-]{1,128}$/.test(farmId)) throw new Error('farmId inválido.');
  return farmId;
}

async function readJsonBody(request) {
  const length = Number(request.headers.get('content-length') || 0);
  if (length > MAX_REQUEST_BYTES) throw new Error('Corpo da requisição excede o limite permitido.');
  const raw = await request.text();
  if (raw.length > MAX_REQUEST_BYTES) throw new Error('Corpo da requisição excede o limite permitido.');
  try {
    return raw ? JSON.parse(raw) : {};
  } catch (_) {
    throw new Error('JSON da requisição inválido.');
  }
}

async function cloudinarySignature(env, farmId) {
  if (!env.CLOUDINARY_CLOUD_NAME || !env.CLOUDINARY_API_KEY || !env.CLOUDINARY_API_SECRET) {
    throw new Error('Cloudinary não está configurado.');
  }
  const timestamp = Math.floor(Date.now() / 1000);
  const params = {
    allowed_formats: 'jpg,jpeg,png,webp,pdf',
    folder: 'granja-modular/' + farmId + '/comprovantes',
    timestamp: timestamp
  };
  const canonical = Object.keys(params).sort().map(function (key) {
    return key + '=' + params[key];
  }).join('&') + env.CLOUDINARY_API_SECRET;
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(canonical));
  const signature = Array.from(new Uint8Array(digest)).map(function (byte) {
    return byte.toString(16).padStart(2, '0');
  }).join('');
  return {
    cloudName: env.CLOUDINARY_CLOUD_NAME,
    apiKey: env.CLOUDINARY_API_KEY,
    timestamp: timestamp,
    folder: params.folder,
    allowedFormats: params.allowed_formats,
    signature: signature
  };
}

function severitySettings(severity) {
  if (severity === 'critical') return { priority: '5', tags: 'rotating_light,warning', color: 15158332 };
  if (severity === 'warning') return { priority: '4', tags: 'warning', color: 16753920 };
  return { priority: '3', tags: 'information_source', color: 3066993 };
}

async function sendNtfy(env, alert) {
  if (!env.NTFY_TOPIC) return { configured: false, ok: false, reason: 'NTFY_TOPIC ausente' };
  const settings = severitySettings(alert.severity);
  const response = await fetch('https://ntfy.sh/' + encodeURIComponent(env.NTFY_TOPIC), {
    method: 'POST',
    headers: {
      Title: String(alert.title || 'Granja Modular').slice(0, 200),
      Priority: settings.priority,
      Tags: settings.tags,
      'Content-Type': 'text/plain; charset=utf-8'
    },
    body: String(alert.message || '').slice(0, 3500)
  });
  return { configured: true, ok: response.ok, status: response.status };
}

async function sendDiscord(env, farmId, alert) {
  if (!env.DISCORD_WEBHOOK_URL) {
    return { configured: false, ok: false, reason: 'Webhook não configurado' };
  }
  const settings = severitySettings(alert.severity);
  const response = await fetch(env.DISCORD_WEBHOOK_URL, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      embeds: [{
        title: String(alert.title || 'Granja Modular').slice(0, 240),
        description: String(alert.message || '').slice(0, 3500),
        color: settings.color,
        footer: { text: 'Granja Modular | Granja: ' + farmId },
        timestamp: new Date().toISOString()
      }]
    })
  });
  return { configured: true, ok: response.ok, status: response.status };
}

async function sendWhatsapp(env, alert) {
  if (!env.WA_PHONE_NUMBER_ID || !env.WA_ACCESS_TOKEN) {
    return { configured: false, ok: false, reason: 'WhatsApp não configurado' };
  }
  const recipient = String(env.WA_TO || alert.to || '').replace(/[^0-9]/g, '');
  if (!recipient) return { configured: false, ok: false, reason: 'Destinatário WhatsApp ausente' };

  const payload = {
    messaging_product: 'whatsapp',
    recipient_type: 'individual',
    to: recipient
  };
  if ((env.WA_MODE || 'template') === 'text') {
    payload.type = 'text';
    payload.text = {
      preview_url: false,
      body: String(alert.title || 'Granja Modular') + '\n' + String(alert.message || '')
    };
  } else {
    payload.type = 'template';
    payload.template = {
      name: env.WA_TEMPLATE_NAME || 'hello_world',
      language: { code: env.WA_TEMPLATE_LANG || 'en_US' }
    };
    if (env.WA_TEMPLATE_WITH_PARAMS === 'true') {
      payload.template.components = [{
        type: 'body',
        parameters: [
          { type: 'text', text: String(alert.title || 'Alerta').slice(0, 500) },
          { type: 'text', text: String(alert.message || '').slice(0, 500) }
        ]
      }];
    }
  }

  const response = await fetch(
    'https://graph.facebook.com/' + (env.WA_GRAPH_VERSION || 'v26.0') + '/'
      + encodeURIComponent(env.WA_PHONE_NUMBER_ID) + '/messages',
    {
      method: 'POST',
      headers: {
        authorization: 'Bearer ' + env.WA_ACCESS_TOKEN,
        'content-type': 'application/json'
      },
      body: JSON.stringify(payload)
    }
  );
  return { configured: true, ok: response.ok, status: response.status };
}

async function dispatchAlert(env, farmId, alert) {
  const tasks = await Promise.allSettled([
    sendNtfy(env, alert),
    sendDiscord(env, farmId, alert),
    sendWhatsapp(env, alert)
  ]);
  const names = ['ntfy', 'discord', 'whatsapp'];
  const channels = {};
  tasks.forEach(function (task, index) {
    channels[names[index]] = task.status === 'fulfilled'
      ? task.value
      : { configured: true, ok: false, reason: 'Falha ao enviar alerta' };
  });
  return channels;
}

function pemToDer(pem) {
  const base64 = String(pem || '').replace(/\\n/g, '\n')
    .replace(/-----BEGIN PRIVATE KEY-----/g, '')
    .replace(/-----END PRIVATE KEY-----/g, '')
    .replace(/\s+/g, '');
  if (!base64) throw new Error('GOOGLE_SA_PRIVATE_KEY ausente.');
  const normalized = base64.replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
  return base64UrlToBytes(normalized);
}

async function serviceAccountAccessToken(env) {
  if (!env.GOOGLE_SA_EMAIL || !env.GOOGLE_SA_PRIVATE_KEY) {
    throw new Error('Credenciais da Service Account ausentes.');
  }
  const now = Math.floor(Date.now() / 1000);
  const header = bytesToBase64Url(new TextEncoder().encode(JSON.stringify({
    alg: 'RS256', typ: 'JWT'
  })));
  const claims = bytesToBase64Url(new TextEncoder().encode(JSON.stringify({
    iss: env.GOOGLE_SA_EMAIL,
    scope: 'https://www.googleapis.com/auth/datastore',
    aud: 'https://oauth2.googleapis.com/token',
    iat: now,
    exp: now + 3600
  })));
  const input = header + '.' + claims;
  const key = await crypto.subtle.importKey(
    'pkcs8',
    pemToDer(env.GOOGLE_SA_PRIVATE_KEY),
    { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' },
    false,
    ['sign']
  );
  const signature = await crypto.subtle.sign(
    'RSASSA-PKCS1-v1_5', key, new TextEncoder().encode(input)
  );
  const assertion = input + '.' + bytesToBase64Url(new Uint8Array(signature));
  const response = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
      assertion: assertion
    })
  });
  const data = await response.json();
  if (!response.ok || !data.access_token) {
    throw new Error('Não foi possível obter token OAuth2 da Service Account.');
  }
  return data.access_token;
}

function timestampMillis(value) {
  const time = value ? Date.parse(value) : 0;
  return Number.isFinite(time) ? time : 0;
}

async function listActiveDevices(env, accessToken) {
  const url = FIRESTORE_API + '/projects/' + encodeURIComponent(env.FIREBASE_PROJECT_ID)
    + '/databases/(default)/documents:runQuery';
  const response = await fetch(url, {
    method: 'POST',
    headers: {
      authorization: 'Bearer ' + accessToken,
      'content-type': 'application/json'
    },
    body: JSON.stringify({
      structuredQuery: {
        from: [{ collectionId: 'devices' }],
        where: {
          fieldFilter: {
            field: { fieldPath: 'active' },
            op: 'EQUAL',
            value: { booleanValue: true }
          }
        }
      }
    })
  });
  if (!response.ok) throw new Error('Falha ao listar dispositivos ativos no Firestore.');
  const rows = await response.json();
  return rows.filter(function (row) { return !!row.document; }).map(function (row) {
    return {
      name: row.document.name,
      id: row.document.name.split('/').pop(),
      data: decodeFirestoreFields(row.document.fields || {})
    };
  });
}

async function updateDeviceOfflineFlag(env, accessToken, device, isOffline) {
  const url = 'https://firestore.googleapis.com/v1/' + device.name
    + '?updateMask.fieldPaths=alertedOffline&updateMask.fieldPaths=lastOfflineAlertAt';
  const response = await fetch(url, {
    method: 'PATCH',
    headers: {
      authorization: 'Bearer ' + accessToken,
      'content-type': 'application/json'
    },
    body: JSON.stringify({
      fields: {
        alertedOffline: { booleanValue: isOffline },
        lastOfflineAlertAt: { timestampValue: new Date().toISOString() }
      }
    })
  });
  if (!response.ok) throw new Error('Falha ao atualizar estado offline do dispositivo.');
}

async function checkOfflineDevices(env) {
  if (!env.FIREBASE_PROJECT_ID || !env.GOOGLE_SA_EMAIL || !env.GOOGLE_SA_PRIVATE_KEY) {
    return { skipped: true, reason: 'Service Account do monitoramento não configurada.' };
  }
  const accessToken = await serviceAccountAccessToken(env);
  const devices = await listActiveDevices(env, accessToken);
  const now = Date.now();
  const timeout = Math.max(1, Number(env.OFFLINE_TIMEOUT_MIN || 5)) * 60000;
  const cooldown = Math.max(1, Number(env.ALERT_COOLDOWN_MIN || 30)) * 60000;
  const outcomes = [];

  for (const device of devices) {
    const farmId = String(device.data.farmId || '');
    const lastSeen = timestampMillis(device.data.lastSeenAt);
    if (!farmId || !lastSeen) continue;

    const offline = now - lastSeen > timeout;
    const alreadyAlerted = device.data.alertedOffline === true;
    const lastAlert = timestampMillis(device.data.lastOfflineAlertAt);

    if (offline && (!alreadyAlerted || now - lastAlert >= cooldown)) {
      const channels = await dispatchAlert(env, farmId, {
        severity: 'critical',
        title: 'ESP32 offline',
        message: 'O dispositivo ' + device.id + ' está sem comunicação há mais de '
          + String(env.OFFLINE_TIMEOUT_MIN || 5) + ' minutos.'
      });
      await updateDeviceOfflineFlag(env, accessToken, device, true);
      outcomes.push({ deviceUid: device.id, state: 'offline-alerted', channels: channels });
    } else if (!offline && alreadyAlerted) {
      const channels = await dispatchAlert(env, farmId, {
        severity: 'info',
        title: 'ESP32 recuperado',
        message: 'O dispositivo ' + device.id + ' voltou a comunicar.'
      });
      await updateDeviceOfflineFlag(env, accessToken, device, false);
      outcomes.push({ deviceUid: device.id, state: 'recovered', channels: channels });
    }
  }
  return { checked: devices.length, outcomes: outcomes };
}

async function handleRequest(request, env) {
  const origin = request.headers.get('Origin');
  if (origin && !isAllowedOrigin(origin, env)) {
    return jsonResponse(request, env, { error: 'Origem não autorizada.' }, 403);
  }
  if (request.method === 'OPTIONS') {
    return jsonResponse(request, env, null, 204);
  }

  const path = new URL(request.url).pathname.replace(/\/+$/, '') || '/';
  if (request.method === 'GET' && path === '/health') {
    return jsonResponse(request, env, {
      ok: true,
      service: 'granja-modular-api',
      configured: {
        cloudinary: !!(env.CLOUDINARY_CLOUD_NAME && env.CLOUDINARY_API_KEY && env.CLOUDINARY_API_SECRET),
        ntfy: !!env.NTFY_TOPIC,
        discord: !!env.DISCORD_WEBHOOK_URL,
        whatsapp: !!(env.WA_PHONE_NUMBER_ID && env.WA_ACCESS_TOKEN && env.WA_TO),
        cronMonitor: !!(env.FIREBASE_PROJECT_ID && env.GOOGLE_SA_EMAIL && env.GOOGLE_SA_PRIVATE_KEY)
      }
    }, 200);
  }
  if (request.method !== 'POST') {
    return jsonResponse(request, env, { error: 'Rota ou método não encontrado.' }, 404);
  }

  try {
    const body = await readJsonBody(request);
    const auth = await authenticate(request, env);
    const farmId = sanitizeFarmId(body.farmId);
    const access = await verifyFarmAccess(env, farmId, auth.user, auth.token);

    if (path === '/api/cloudinary/sign') {
      return jsonResponse(request, env, await cloudinarySignature(env, farmId), 200);
    }

    if (path === '/api/alerts/dispatch' || path === '/api/alerts/test') {
      const severity = ['critical', 'warning', 'info'].includes(body.severity)
        ? body.severity : 'info';
      const alert = {
        severity: severity,
        title: String(body.title || (path.endsWith('/test') ? 'Teste de alerta' : 'Granja Modular')).slice(0, 200),
        message: String(body.message || (path.endsWith('/test')
          ? 'Teste dos canais de alerta configurados.'
          : 'Alerta emitido pela Granja Modular.')).slice(0, 3500),
        to: body.to
      };
      const channels = await dispatchAlert(env, farmId, alert);
      const success = Object.keys(channels).some(function (key) {
        return channels[key].configured && channels[key].ok;
      });
      return jsonResponse(request, env, {
        ok: success,
        farmId: farmId,
        isAdmin: access.isAdmin,
        channels: channels
      }, 200);
    }

    return jsonResponse(request, env, { error: 'Rota não encontrada.' }, 404);
  } catch (error) {
    const message = error && error.message ? error.message : 'Falha interna na requisição.';
    const status = /token|autoriz|acesso|origem/i.test(message) ? 401 : 400;
    return jsonResponse(request, env, { error: message }, status);
  }
}

export default {
  async fetch(request, env) {
    return handleRequest(request, env);
  },
  async scheduled(event, env, ctx) {
    ctx.waitUntil(checkOfflineDevices(env));
  }
};
