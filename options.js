const form = document.querySelector('#settings-form');
const modelChoices = document.querySelector('#model-choices');
const effortField = document.querySelector('#effort-field');
const keyInputs = {
  openai: document.querySelector('#key-openai'),
  anthropic: document.querySelector('#key-anthropic'),
  opencode: document.querySelector('#key-opencode')
};
const testButton = document.querySelector('#test-button');
const showDiffInput = document.querySelector('#show-diff');
const status = document.querySelector('#form-status');
const updateUI = {
  version: document.querySelector('#version-label'),
  status: document.querySelector('#update-status'),
  download: document.querySelector('#update-download'),
  check: document.querySelector('#update-check')
};
const chatgpt = {
  panel: document.querySelector('#chatgpt-panel'),
  keyPanel: document.querySelector('#openai-key-panel'),
  account: document.querySelector('#chatgpt-account'),
  avatar: document.querySelector('#chatgpt-avatar'),
  name: document.querySelector('#chatgpt-name'),
  email: document.querySelector('#chatgpt-email'),
  login: document.querySelector('#chatgpt-login'),
  loginText: document.querySelector('#chatgpt-login-text'),
  logout: document.querySelector('#chatgpt-logout'),
  hint: document.querySelector('#chatgpt-hint')
};
const DEFAULT_CHATGPT_HINT = chatgpt.hint.textContent;
let loginStatus = null;
let chatgptModels = [];

const state = { ...RS.STORAGE_DEFAULTS, efforts: {} };
const effortSlider = RS.mountEffortSlider(document.querySelector('#effort-slider'), {
  onChange: (effort) => {
    state.efforts = { ...state.efforts, [RS.resolve(state).model.id]: effort };
    render();
  }
});

modelChoices.replaceChildren(...RS.MODELS.map((model) => {
  const label = document.createElement('label');
  label.className = 'choice';
  const input = radio('model', model.id, false);
  input.addEventListener('change', () => { state.model = model.id; render(); });
  const text = document.createElement('span');
  text.className = 'choice-text';
  const title = document.createElement('strong');
  title.textContent = model.label;
  const blurb = document.createElement('span');
  blurb.textContent = model.blurb;
  text.append(title, blurb);
  const badge = document.createElement('span');
  badge.className = 'choice-badge';
  badge.textContent = model.price ? `${model.providerLabel} · ${model.price}` : model.providerLabel;
  label.append(input, text, badge);
  return label;
}));

chrome.storage.local.get({ ...RS.STORAGE_DEFAULTS, chatgptModels: [], updateInfo: null }).then((stored) => {
  chatgptModels = stored.chatgptModels || [];
  const updateInfo = stored.updateInfo || null;
  delete stored.chatgptModels;
  delete stored.updateInfo;
  Object.assign(state, stored, { efforts: { ...(stored.efforts || {}) } });
  state.model = RS.resolve(state).model.id;
  keyInputs.openai.value = state.apiKey;
  keyInputs.anthropic.value = state.anthropicKey;
  keyInputs.opencode.value = state.opencodeKey;
  showDiffInput.checked = state.showDiff !== false;
  render();
  renderUpdate(updateInfo);
});

showDiffInput.addEventListener('change', () => {
  state.showDiff = showDiffInput.checked;
  chrome.storage.local.set({ showDiff: state.showDiff });
});

function renderUpdate(info, errorMessage = '') {
  const current = chrome.runtime.getManifest?.().version || info?.currentVersion || '–';
  updateUI.version.textContent = `Version ${current}`;
  if (errorMessage) {
    updateUI.status.textContent = errorMessage;
    updateUI.status.dataset.tone = 'error';
    updateUI.download.hidden = true;
    return;
  }
  updateUI.status.dataset.tone = '';
  if (info?.updateAvailable) {
    updateUI.status.textContent = `Version ${info.latestVersion} verfügbar. ZIP entpacken und Erweiterung im Browser neu laden.`;
    updateUI.download.href = info.downloadUrl;
    updateUI.download.textContent = `v${info.latestVersion} laden`;
    updateUI.download.hidden = false;
  } else if (info?.checkedAt) {
    updateUI.status.textContent = `Aktuell (v${info.latestVersion}).`;
    updateUI.download.hidden = true;
  } else {
    updateUI.status.textContent = 'Prüft automatisch alle 12 Stunden über GitHub.';
    updateUI.download.hidden = true;
  }
}

updateUI.check.addEventListener('click', async () => {
  updateUI.check.disabled = true;
  updateUI.check.textContent = 'Prüfe …';
  try {
    const response = await chrome.runtime.sendMessage({ type: 'RS_CHECK_UPDATES', force: true });
    if (!response?.ok) throw new Error(response?.error || 'Update-Prüfung fehlgeschlagen.');
    renderUpdate(response.updateInfo);
  } catch (error) {
    renderUpdate(null, error.message);
  } finally {
    updateUI.check.disabled = false;
    updateUI.check.textContent = 'Prüfen';
  }
});

function render() {
  const current = RS.resolve(state);

  modelChoices.querySelectorAll('input[name="model"]').forEach((input) => {
    input.checked = input.value === current.model.id;
  });

  const hasEfforts = current.model.efforts.length > 0;
  effortField.hidden = !hasEfforts;
  if (hasEfforts) {
    effortSlider.set({ efforts: current.model.efforts, value: current.effort, defaultValue: current.model.defaultEffort });
  }

  renderChatGPT();

  document.querySelectorAll('[data-provider]').forEach((field) => {
    field.classList.toggle('active', field.dataset.provider === current.model.provider);
  });
}

function renderChatGPT() {
  const useChatGPT = state.openaiAuth === 'chatgpt';
  document.querySelectorAll('input[name="openai-auth"]').forEach((input) => { input.checked = input.value === state.openaiAuth; });
  chatgpt.panel.hidden = !useChatGPT;
  chatgpt.keyPanel.hidden = useChatGPT;

  const auth = state.chatgptAuth;
  const signedIn = Boolean(auth?.refreshToken);
  const pending = loginStatus?.state === 'pending';
  chatgpt.account.hidden = !signedIn;
  chatgpt.logout.hidden = !signedIn;
  chatgpt.login.hidden = signedIn;
  chatgpt.login.disabled = pending;
  chatgpt.loginText.textContent = pending ? 'Warte auf Anmeldung …' : auth?.clientId ? 'Erneut mit ChatGPT anmelden' : 'Mit ChatGPT anmelden';
  if (signedIn) {
    const label = auth.name || auth.email || 'ChatGPT-Konto';
    chatgpt.avatar.textContent = label.trim().charAt(0).toUpperCase();
    chatgpt.name.textContent = label;
    chatgpt.email.textContent = auth.name && auth.email ? auth.email : 'ChatGPT-Abo verbunden';
  }

  let hint = DEFAULT_CHATGPT_HINT;
  let tone = '';
  if (pending) hint = 'Schliesse die Anmeldung im geöffneten Tab ab. Der Tab schliesst sich danach automatisch.';
  if (loginStatus?.state === 'error' || loginStatus?.state === 'cancelled') { hint = loginStatus.message; tone = 'error'; }
  if (signedIn) {
    const current = RS.resolve(state);
    const openaiModel = current.model.provider === 'openai'
      ? current.model
      : RS.MODELS.find((item) => item.provider === 'openai');
    const slugs = chatgptModels.map((model) => model.slug);
    hint = `Anfragen an ${openaiModel.label} laufen über dein ChatGPT-Abo und dessen Kontingent.`;
    if (slugs.length && !slugs.includes(openaiModel.id)) {
      hint = `${openaiModel.label} ist für dein Konto über ChatGPT nicht freigegeben. Verfügbar: ${slugs.slice(0, 6).join(', ')}.`;
      tone = 'error';
    }
  }
  chatgpt.hint.textContent = hint;
  chatgpt.hint.dataset.tone = tone;
}

document.querySelectorAll('input[name="openai-auth"]').forEach((input) => {
  input.addEventListener('change', () => {
    state.openaiAuth = input.value;
    chrome.storage.local.set({ openaiAuth: state.openaiAuth });
    render();
  });
});

chatgpt.login.addEventListener('click', async () => {
  loginStatus = { state: 'pending' };
  renderChatGPT();
  const response = await chrome.runtime.sendMessage({ type: 'RS_CHATGPT_LOGIN' }).catch((error) => ({ ok: false, error: error.message }));
  if (!response?.ok) {
    loginStatus = { state: 'error', message: response?.error || 'Die Anmeldung konnte nicht gestartet werden.' };
    renderChatGPT();
  }
});

chatgpt.logout.addEventListener('click', async () => {
  chatgpt.logout.disabled = true;
  const response = await chrome.runtime.sendMessage({ type: 'RS_CHATGPT_LOGOUT' }).catch(() => null);
  chatgpt.logout.disabled = false;
  setStatus(response?.revoked
    ? 'Von ChatGPT abgemeldet.'
    : 'Lokal abgemeldet. Die Sitzung konnte bei OpenAI nicht bestätigt widerrufen werden; trenne die App bei Bedarf in den ChatGPT-Einstellungen.', response?.revoked ? 'success' : 'error');
});

// Login läuft im Hintergrund-Worker; Ergebnis kommt über Speicheränderungen zurück.
chrome.storage.onChanged?.addListener((changes, area) => {
  if (area === 'local') {
    if (changes.model) state.model = changes.model.newValue || RS.STORAGE_DEFAULTS.model;
    if (changes.efforts) state.efforts = { ...(changes.efforts.newValue || {}) };
    if (changes.chatgptAuth) state.chatgptAuth = changes.chatgptAuth.newValue || null;
    if (changes.openaiAuth) state.openaiAuth = changes.openaiAuth.newValue || 'apikey';
    if (changes.chatgptModels) chatgptModels = changes.chatgptModels.newValue || [];
    if (changes.updateInfo) renderUpdate(changes.updateInfo.newValue || null);
    if (changes.showDiff) {
      state.showDiff = changes.showDiff.newValue !== false;
      showDiffInput.checked = state.showDiff;
    }
    if (changes.model || changes.efforts || changes.chatgptAuth || changes.openaiAuth || changes.chatgptModels) render();
  }
  if (area === 'session' && changes.chatgptLoginStatus) {
    loginStatus = changes.chatgptLoginStatus.newValue || null;
    if (loginStatus?.state === 'done') setStatus('Mit ChatGPT angemeldet.', 'success');
    renderChatGPT();
  }
});

chrome.storage.session?.get({ chatgptLoginStatus: null }).then(({ chatgptLoginStatus }) => {
  loginStatus = chatgptLoginStatus?.state === 'done' ? null : chatgptLoginStatus;
  renderChatGPT();
}).catch(() => {});

function radio(name, value, checked) {
  const input = document.createElement('input');
  input.type = 'radio';
  input.name = name;
  input.value = value;
  input.checked = checked;
  return input;
}

document.querySelectorAll('[data-toggle]').forEach((button) => {
  button.addEventListener('click', () => {
    const input = document.getElementById(button.dataset.toggle);
    const visible = input.type === 'text';
    input.type = visible ? 'password' : 'text';
    button.setAttribute('aria-label', visible ? 'API-Key anzeigen' : 'API-Key ausblenden');
    button.title = visible ? 'API-Key anzeigen' : 'API-Key ausblenden';
  });
});

form.addEventListener('submit', async (event) => {
  event.preventDefault();
  await save();
  const current = RS.resolve(state);
  if (current.ready) {
    setStatus('Einstellungen gespeichert.', 'success');
  } else {
    setStatus(`Einstellungen gespeichert (Zugang für ${current.model.label} noch nicht eingerichtet).`, 'success');
  }
});

testButton.addEventListener('click', async () => {
  if (!validate()) return;
  testButton.disabled = true;
  testButton.textContent = 'Wird getestet ...';
  try {
    await save();
    const response = await requestThroughPort('Das ist ein Tesst.', 'correct');
    if (!response?.ok) throw new Error(response?.error || 'Verbindung fehlgeschlagen.');
    setStatus(`Verbindung erfolgreich (${RS.resolve(state).model.label}).`, 'success');
  } catch (error) {
    setStatus(error.message, 'error');
  } finally {
    testButton.disabled = false;
    testButton.textContent = 'Verbindung testen';
  }
});

function validate() {
  const { model, auth } = RS.resolve(state);
  if (auth === 'chatgpt') {
    if (state.chatgptAuth?.refreshToken) return true;
    chatgpt.login.focus();
    setStatus('Bitte zuerst mit ChatGPT anmelden.', 'error');
    return false;
  }
  const input = keyInputs[model.provider];
  if (!input.value.trim()) {
    input.focus();
    setStatus(`Bitte einen ${model.providerLabel} API-Key eingeben.`, 'error');
    return false;
  }
  return true;
}

function save() {
  state.apiKey = keyInputs.openai.value.trim();
  state.anthropicKey = keyInputs.anthropic.value.trim();
  state.opencodeKey = keyInputs.opencode.value.trim();
  state.showDiff = showDiffInput.checked;
  return chrome.storage.local.set({
    apiKey: state.apiKey,
    anthropicKey: state.anthropicKey,
    opencodeKey: state.opencodeKey,
    model: state.model,
    efforts: state.efforts,
    openaiAuth: state.openaiAuth,
    showDiff: state.showDiff
  });
}

function setStatus(message, tone) {
  status.textContent = message;
  status.dataset.tone = tone;
}

function requestThroughPort(text, mode) {
  return new Promise((resolve, reject) => {
    const requestId = `${Date.now()}-${Math.random().toString(36).slice(2)}`;
    const port = chrome.runtime.connect({ name: 'rs-correction' });
    let settled = false;
    const timeout = setTimeout(() => finish(new Error('Die Anfrage hat zu lange gedauert.')), 60000);
    const finish = (error, result) => {
      if (settled) return;
      settled = true;
      clearTimeout(timeout);
      try { port.disconnect(); } catch { /* Port is already closed. */ }
      if (error) reject(error);
      else resolve(result);
    };
    port.onMessage.addListener((message) => {
      if (message?.type !== 'RS_RESULT' || message.requestId !== requestId) return;
      if (message.ok) finish(null, message);
      else finish(new Error(message.error || 'Verbindung fehlgeschlagen.'));
    });
    port.onDisconnect.addListener(() => {
      if (!settled) finish(new Error(chrome.runtime.lastError?.message || 'Die Verbindung zur Erweiterung wurde unterbrochen.'));
    });
    port.postMessage({ type: 'RS_REQUEST', requestId, text, mode });
  });
}
