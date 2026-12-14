// Sign in with ChatGPT (OpenAI SIWC, Token-Sharing für lokale/Open-Source-Apps).
// Doku: https://developers.openai.com/siwc/token-sharing-open-source
//
// Der Redirect muss auf eine HTTP-Loopback-Adresse zeigen. Eine Erweiterung kann dort keinen
// Server starten; stattdessen wird der Login in einem Tab geöffnet und die Weiterleitung auf
// die Loopback-Adresse über chrome.tabs.onUpdated abgefangen. Der Tab wird danach geschlossen.

const SIWC = {
  authorize: 'https://auth.openai.com/api/accounts/authorize',
  token: 'https://auth.openai.com/api/accounts/oauth/token',
  discovery: 'https://auth.openai.com/.well-known/openid-configuration',
  resource: 'https://api.openai.com/v1',
  scope: 'openid profile email offline_access resource.invoke chatgpt.tokens.use.direct',
  usageScope: 'chatgpt.tokens.use.direct',
  redirect: 'http://127.0.0.1:1458/auth/callback',
  appName: 'Rechtschreibung (Browser-Erweiterung)'
};

const CHATGPT_ERRORS = {
  subscription_sharing_usage_limit_exceeded: 'Das ChatGPT-Kontingent für diese App ist erreicht. Prüfe das App-Limit in den ChatGPT-Einstellungen.',
  subscription_sharing_usage_unavailable: 'Die Nutzung über dein ChatGPT-Abo ist gerade nicht verfügbar. Prüfe die Freigabe für Apps in den ChatGPT-Einstellungen.',
  subscription_sharing_user_not_eligible: 'Dein ChatGPT-Konto ist für die Nutzung in Apps nicht berechtigt (Plus oder Pro nötig).',
  subscription_sharing_unsupported_capability: 'Diese Anfrage wird über das ChatGPT-Abo nicht unterstützt.',
  subscription_sharing_route_not_supported: 'Diese Anfrage wird über das ChatGPT-Abo nicht unterstützt.'
};

// ---------- Hilfsfunktionen ----------

function base64Url(bytes) {
  let binary = '';
  new Uint8Array(bytes).forEach((byte) => { binary += String.fromCharCode(byte); });
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function base64UrlToBytes(value) {
  const padded = value.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (value.length % 4)) % 4);
  return Uint8Array.from(atob(padded), (character) => character.charCodeAt(0));
}

function randomToken(length = 32) {
  return base64Url(crypto.getRandomValues(new Uint8Array(length)));
}

async function sha256Base64Url(text) {
  return base64Url(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text)));
}

async function fetchJson(url, options) {
  const response = await fetch(url, options);
  const payload = await response.json().catch(() => null);
  if (!response.ok) {
    const error = new Error(payload?.error_description || payload?.error?.message || payload?.error || `Anfrage fehlgeschlagen (${response.status})`);
    error.status = response.status;
    error.code = typeof payload?.error === 'string' ? payload.error : payload?.error?.code;
    throw error;
  }
  return payload;
}

function postForm(url, fields) {
  return fetchJson(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams(fields).toString()
  });
}

let discoveryCache = null;
async function discovery() {
  discoveryCache = discoveryCache || fetchJson(SIWC.discovery).catch((error) => {
    discoveryCache = null;
    throw error;
  });
  return discoveryCache;
}

async function getHostId() {
  const { chatgptHostId } = await chrome.storage.local.get({ chatgptHostId: '' });
  if (chatgptHostId) return chatgptHostId;
  const hostId = `urn:uuid:${crypto.randomUUID()}`;
  await chrome.storage.local.set({ chatgptHostId: hostId });
  return hostId;
}

function setLoginStatus(state, message = '') {
  return chrome.storage.session.set({ chatgptLoginStatus: { state, message, at: Date.now() } });
}

// ---------- Anmeldung ----------

async function startChatGPTLogin() {
  const { chatgptAuth } = await chrome.storage.local.get({ chatgptAuth: null });
  const clientId = chatgptAuth?.clientId || '';
  const state = randomToken();
  const nonce = randomToken();
  const verifier = randomToken(48);
  const params = new URLSearchParams({
    response_type: 'code',
    client_id: clientId || 'dynamic_agent_client',
    ext_agent_host_id: await getHostId(),
    redirect_uri: SIWC.redirect,
    scope: SIWC.scope,
    resource: SIWC.resource,
    state,
    nonce,
    code_challenge_method: 'S256',
    code_challenge: await sha256Base64Url(verifier)
  });
  if (!clientId) {
    params.set('agent_name_hint', SIWC.appName);
  } else {
    if (chatgptAuth.idToken && chatgptAuth.refreshToken) params.set('id_token_hint', chatgptAuth.idToken);
    if (chatgptAuth.email) params.set('login_hint', chatgptAuth.email);
  }

  // Zustand vor dem Öffnen speichern, damit auch eine sehr schnelle Weiterleitung erkannt wird.
  const pending = { state, nonce, verifier, tabId: null, clientId, previousSub: chatgptAuth?.refreshToken ? chatgptAuth.sub || '' : '' };
  await chrome.storage.session.set({ chatgptPending: pending });
  await setLoginStatus('pending');
  let tab;
  try {
    tab = await chrome.tabs.create({ url: `${SIWC.authorize}?${params}` });
  } catch (error) {
    await chrome.storage.session.remove('chatgptPending');
    await setLoginStatus('error', 'Der Anmelde-Tab konnte nicht geöffnet werden.');
    throw error;
  }
  const { chatgptPending } = await chrome.storage.session.get({ chatgptPending: null });
  if (chatgptPending?.state === state) {
    await chrome.storage.session.set({ chatgptPending: { ...chatgptPending, tabId: tab.id } });
  }
}

// Listener auf oberster Ebene, damit sie den Service Worker auch nach einer Pause wieder wecken.
chrome.tabs.onUpdated.addListener((tabId, changeInfo) => {
  const url = changeInfo.url;
  if (!url || !(url === SIWC.redirect || url.startsWith(`${SIWC.redirect}?`))) return;
  handleChatGPTCallback(tabId, url).catch((error) => setLoginStatus('error', error.message || 'Anmeldung fehlgeschlagen.'));
});

chrome.tabs.onRemoved.addListener(async (tabId) => {
  const { chatgptPending } = await chrome.storage.session.get({ chatgptPending: null });
  if (chatgptPending?.tabId !== tabId) return;
  await chrome.storage.session.remove('chatgptPending');
  await setLoginStatus('cancelled', 'Anmeldung abgebrochen.');
});

let callbackInFlight = false;

async function handleChatGPTCallback(tabId, url) {
  if (callbackInFlight) return;
  callbackInFlight = true;
  try {
    await processChatGPTCallback(tabId, url);
  } finally {
    callbackInFlight = false;
  }
}

async function processChatGPTCallback(tabId, url) {
  const { chatgptPending: pending } = await chrome.storage.session.get({ chatgptPending: null });
  if (!pending || (pending.tabId !== null && pending.tabId !== tabId)) return;
  await chrome.storage.session.remove('chatgptPending');
  chrome.tabs.remove(tabId).catch(() => {});

  const query = new URL(url).searchParams;
  if (query.get('state') !== pending.state) throw new Error('Ungültige Antwort der Anmeldung (state). Bitte erneut versuchen.');
  if (query.get('error')) {
    throw new Error(query.get('error') === 'access_denied'
      ? 'Die Anmeldung wurde abgelehnt.'
      : `Anmeldung fehlgeschlagen: ${query.get('error_description') || query.get('error')}`);
  }
  const returnedClientId = query.get('client_id') || '';
  if (pending.clientId && returnedClientId && returnedClientId !== pending.clientId) {
    throw new Error('Die Anmeldung lieferte eine andere App-Registrierung. Bitte abmelden und neu anmelden.');
  }
  const clientId = returnedClientId || pending.clientId;
  const code = query.get('code');
  if (!clientId || !code) throw new Error('Die Anmeldung lieferte keinen gültigen Code.');

  const tokens = await postForm(SIWC.token, {
    grant_type: 'authorization_code',
    client_id: clientId,
    code,
    code_verifier: pending.verifier,
    redirect_uri: SIWC.redirect,
    resource: SIWC.resource
  });

  const claims = await validateIdToken(tokens.id_token, clientId, pending.nonce);
  if (pending.previousSub && claims.sub !== pending.previousSub) {
    throw new Error('Es wurde ein anderes ChatGPT-Konto gewählt. Bitte zuerst abmelden.');
  }
  const scopes = String(tokens.scope || query.get('scope') || '').split(/\s+/).filter(Boolean);
  if (!scopes.includes(SIWC.usageScope)) {
    await revokeRefreshToken(tokens.refresh_token, clientId).catch(() => {});
    throw new Error('Die Freigabe zur Nutzung deines ChatGPT-Abos wurde nicht erteilt.');
  }

  await chrome.storage.local.set({
    openaiAuth: 'chatgpt',
    chatgptAuth: {
      clientId,
      sub: claims.sub,
      email: claims.email || '',
      name: claims.name || '',
      idToken: tokens.id_token,
      accessToken: tokens.access_token,
      refreshToken: tokens.refresh_token,
      expiresAt: Date.now() + (Number(tokens.expires_in) || 3600) * 1000,
      scopes
    }
  });
  await refreshChatGPTModels(tokens.access_token).catch(() => {});
  await setLoginStatus('done');
}

async function validateIdToken(idToken, clientId, nonce) {
  if (!idToken) throw new Error('Die Anmeldung lieferte kein ID-Token.');
  const parts = idToken.split('.');
  if (parts.length !== 3) throw new Error('Das ID-Token hat ein ungültiges Format.');
  const [headerPart, payloadPart, signaturePart] = parts;
  const decoder = new TextDecoder();
  const header = JSON.parse(decoder.decode(base64UrlToBytes(headerPart)));
  const claims = JSON.parse(decoder.decode(base64UrlToBytes(payloadPart)));

  const config = await discovery();
  const { keys = [] } = await fetchJson(config.jwks_uri);
  const jwk = keys.find((key) => key.kid === header.kid);
  if (!jwk) throw new Error('Der Signaturschlüssel des ID-Tokens ist unbekannt.');
  const algorithms = {
    RS256: { importParams: { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, verifyParams: { name: 'RSASSA-PKCS1-v1_5' } },
    ES256: { importParams: { name: 'ECDSA', namedCurve: 'P-256' }, verifyParams: { name: 'ECDSA', hash: 'SHA-256' } }
  };
  const algorithm = algorithms[header.alg];
  if (!algorithm) throw new Error(`Nicht unterstützter Signaturalgorithmus: ${header.alg}`);
  const key = await crypto.subtle.importKey('jwk', jwk, algorithm.importParams, false, ['verify']);
  const valid = await crypto.subtle.verify(
    algorithm.verifyParams, key, base64UrlToBytes(signaturePart), new TextEncoder().encode(`${headerPart}.${payloadPart}`)
  );
  if (!valid) throw new Error('Die Signatur des ID-Tokens ist ungültig.');

  const audiences = Array.isArray(claims.aud) ? claims.aud : [claims.aud];
  if (claims.iss !== config.issuer) throw new Error('Das ID-Token stammt nicht von OpenAI.');
  if (!audiences.includes(clientId)) throw new Error('Das ID-Token gehört nicht zu dieser App.');
  if (!claims.exp || claims.exp * 1000 < Date.now() - 60000) throw new Error('Das ID-Token ist abgelaufen.');
  if (claims.nonce !== nonce) throw new Error('Ungültige Antwort der Anmeldung (nonce).');
  return claims;
}

// ---------- Token verwenden, erneuern, abmelden ----------

let refreshInFlight = null;

async function getChatGPTAccessToken() {
  const { chatgptAuth: auth } = await chrome.storage.local.get({ chatgptAuth: null });
  if (!auth?.refreshToken) throw new Error('Nicht mit ChatGPT angemeldet. Öffne die Einstellungen.');
  if (auth.accessToken && auth.expiresAt - 60000 > Date.now()) return auth.accessToken;
  // Erneuerungen serialisieren, weil das Refresh-Token bei jeder Erneuerung rotiert.
  refreshInFlight = refreshInFlight || refreshChatGPTToken(auth).finally(() => { refreshInFlight = null; });
  return refreshInFlight;
}

async function refreshChatGPTToken(auth) {
  let tokens;
  try {
    tokens = await postForm(SIWC.token, {
      grant_type: 'refresh_token',
      client_id: auth.clientId,
      refresh_token: auth.refreshToken,
      resource: SIWC.resource
    });
  } catch (error) {
    if (error.status === 400 || error.status === 401) {
      await clearChatGPTTokens(auth);
      throw new Error('Die ChatGPT-Anmeldung ist abgelaufen. Bitte in den Einstellungen erneut anmelden.');
    }
    throw error;
  }
  const scopes = tokens.scope ? String(tokens.scope).split(/\s+/).filter(Boolean) : auth.scopes;
  if (scopes && !scopes.includes(SIWC.usageScope)) {
    await clearChatGPTTokens(auth);
    throw new Error('Die Freigabe zur Nutzung deines ChatGPT-Abos wurde entzogen. Bitte erneut anmelden.');
  }
  await chrome.storage.local.set({
    chatgptAuth: {
      ...auth,
      scopes,
      accessToken: tokens.access_token,
      refreshToken: tokens.refresh_token || auth.refreshToken,
      idToken: tokens.id_token || auth.idToken,
      expiresAt: Date.now() + (Number(tokens.expires_in) || 3600) * 1000
    }
  });
  return tokens.access_token;
}

// Behält Registrierung und Kontohinweis für die nächste Anmeldung, löscht aber alle Token.
function clearChatGPTTokens(auth) {
  return chrome.storage.local.set({
    chatgptAuth: auth?.clientId
      ? { clientId: auth.clientId, sub: auth.sub, email: auth.email, name: auth.name }
      : null
  });
}

async function revokeRefreshToken(refreshToken, clientId) {
  for (let attempt = 0; attempt < 3; attempt += 1) {
    try {
      const config = await discovery();
      if (!config?.revocation_endpoint) return false;
      const response = await fetch(config.revocation_endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({ token: refreshToken, token_type_hint: 'refresh_token', client_id: clientId }).toString()
      });
      if (response.ok) return true;
      if (response.status < 500) return false;
    } catch {
      // Netzwerkfehler: kurz warten und erneut versuchen.
    }
    await new Promise((resolve) => setTimeout(resolve, 600 * (attempt + 1)));
  }
  return false;
}

async function chatgptLogout() {
  const { chatgptAuth: auth } = await chrome.storage.local.get({ chatgptAuth: null });
  const revoked = auth?.refreshToken ? await revokeRefreshToken(auth.refreshToken, auth.clientId) : true;
  await clearChatGPTTokens(auth);
  await chrome.storage.local.set({ openaiAuth: 'apikey', chatgptModels: [] });
  return { revoked };
}
async function refreshChatGPTModels(accessToken) {
  const payload = await fetchJson(`${SIWC.resource}/models`, { headers: { Authorization: `Bearer ${accessToken}` } });
  const list = payload?.data || payload?.models || [];
  const models = list
    .filter((item) => item.visibility === 'list')
    .map((item) => ({ slug: item.slug || item.id, name: item.display_name || item.slug || item.id }))
    .filter((item) => item.slug);
  await chrome.storage.local.set({ chatgptModels: models });
  return models;
}

// ---------- Inferenz über das ChatGPT-Abo ----------

async function callOpenAIWithChatGPT(settings, instruction, input, retried = false) {
  const accessToken = await getChatGPTAccessToken();
  const response = await fetch(`${SIWC.resource}/responses`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${accessToken}` },
    body: JSON.stringify({
      model: settings.model.id,
      instructions: instruction,
      input: [{ role: 'user', content: input }],
      reasoning: { effort: settings.effort },
      text: { verbosity: 'low' },
      store: false,
      stream: true
    })
  });

  if (!response.ok) {
    const payload = await response.json().catch(() => null);
    const requestId = response.headers.get('x-request-id');
    if (response.status === 401 && !retried) {
      // Zugriffstoken abgelehnt: einmal erneuern; erst ein endgültiger Refresh-Fehler meldet ab.
      const { chatgptAuth } = await chrome.storage.local.get({ chatgptAuth: null });
      if (chatgptAuth?.refreshToken) {
        await chrome.storage.local.set({ chatgptAuth: { ...chatgptAuth, expiresAt: 0 } });
      }
      return callOpenAIWithChatGPT(settings, instruction, input, true);
    }
    const code = payload?.error?.code;
    const message = CHATGPT_ERRORS[code] || payload?.error?.message || `OpenAI-Fehler (${response.status})`;
    console.error('ChatGPT-Anfrage fehlgeschlagen', { status: response.status, code, requestId, error: payload?.error });
    throw new Error(requestId ? `${message} (Request-ID ${requestId})` : message);
  }
  return readResponseStream(response);
}
// Liest den Server-Sent-Events-Stream der Responses API und setzt den Text zusammen.
async function readResponseStream(response) {
  if (!response.body) throw new Error('Die Antwort enthielt keinen Datenstrom.');
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  let text = '';
  let completed = false;

  const handle = (block) => {
    const data = block.split(/\r?\n/)
      .filter((line) => line.startsWith('data:'))
      .map((line) => line.slice(5).trimStart())
      .join('\n');
    if (!data || data === '[DONE]') return;
    const event = JSON.parse(data);
    switch (event.type) {
      case 'response.output_text.delta':
        text += event.delta || '';
        break;
      case 'response.completed':
        completed = true;
        break;
      case 'response.incomplete':
        throw new Error(TRUNCATED_ERROR);
      case 'response.failed': {
        const error = event.response?.error;
        throw new Error(CHATGPT_ERRORS[error?.code] || error?.message || 'Die Anfrage an OpenAI ist fehlgeschlagen.');
      }
      case 'error':
        throw new Error(CHATGPT_ERRORS[event.code || event.error?.code] || event.message || event.error?.message || 'Die Anfrage an OpenAI ist fehlgeschlagen.');
      default:
        break;
    }
  };

  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const blocks = buffer.split(/\r?\n\r?\n/);
      buffer = blocks.pop();
      blocks.forEach(handle);
    }
    buffer += decoder.decode();
    if (buffer.trim()) handle(buffer);
  } finally {
    reader.releaseLock();
  }
  if (!completed) throw new Error('Die Antwort wurde unterbrochen. Der Originaltext wurde nicht verändert.');
  return text;
}

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (sender?.tab) return false;
  if (message?.type === 'RS_CHATGPT_LOGIN') {
    startChatGPTLogin()
      .then(() => sendResponse({ ok: true }))
      .catch((error) => sendResponse({ ok: false, error: error.message }));
    return true;
  }
  if (message?.type === 'RS_CHATGPT_LOGOUT') {
    chatgptLogout()
      .then((result) => sendResponse({ ok: true, ...result }))
      .catch((error) => sendResponse({ ok: false, error: error.message }));
    return true;
  }
  return false;
});
