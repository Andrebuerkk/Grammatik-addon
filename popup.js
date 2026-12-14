const status = document.querySelector('.status');
const title = document.querySelector('#status-title');
const copy = document.querySelector('#status-copy');
const modelChoices = document.querySelector('#model-choices');
const effortGroup = document.querySelector('#effort-group');
const updateBar = document.querySelector('#update-bar');
const updateText = document.querySelector('#update-text');
const effortSlider = RS.mountEffortSlider(document.querySelector('#effort-slider'), {
  onChange: (effort) => update({ efforts: { ...stored.efforts, [RS.resolve(stored).model.id]: effort } })
});

let stored = { ...RS.STORAGE_DEFAULTS, efforts: {} };

modelChoices.replaceChildren(...RS.MODELS.map((model) =>
  choice('model', model.id, model.label, false, () => update({ model: model.id }))));

chrome.storage.local.get({ ...RS.STORAGE_DEFAULTS, updateInfo: null }).then((values) => {
  const { updateInfo, ...rest } = values;
  stored = { ...rest, efforts: { ...(rest.efforts || {}) } };
  render();
  renderUpdate(updateInfo);
});

function renderUpdate(info) {
  const show = Boolean(info?.updateAvailable && info.downloadUrl);
  updateBar.hidden = !show;
  if (!show) return;
  updateBar.href = info.downloadUrl;
  updateText.textContent = `Update v${info.latestVersion} verfügbar`;
}

function render() {
  const current = RS.resolve(stored);

  if (current.ready) {
    status.dataset.state = 'ready';
    title.textContent = 'Bereit';
    copy.textContent = current.label;
  } else if (current.auth === 'chatgpt') {
    status.dataset.state = 'missing';
    title.textContent = 'Nicht angemeldet';
    copy.textContent = 'In den Einstellungen mit ChatGPT anmelden.';
  } else {
    status.dataset.state = 'missing';
    title.textContent = 'API-Key fehlt';
    copy.textContent = `${current.model.providerLabel}-Key in den Einstellungen hinterlegen.`;
  }

  modelChoices.querySelectorAll('input[name="model"]').forEach((input) => {
    input.checked = input.value === current.model.id;
  });
  const hasEfforts = current.model.efforts.length > 0;
  effortGroup.hidden = !hasEfforts;
  if (hasEfforts) {
    effortSlider.set({ efforts: current.model.efforts, value: current.effort, defaultValue: current.model.defaultEffort });
  }
}

function choice(name, value, text, checked, onChange) {
  const label = document.createElement('label');
  const input = document.createElement('input');
  input.type = 'radio';
  input.name = name;
  input.value = value;
  input.checked = checked;
  input.addEventListener('change', onChange);
  const span = document.createElement('span');
  span.textContent = text;
  label.append(input, span);
  return label;
}

function update(changes) {
  Object.assign(stored, changes);
  render();
  chrome.storage.local.set(changes);
}

document.querySelector('#open-options').addEventListener('click', () => chrome.runtime.openOptionsPage());