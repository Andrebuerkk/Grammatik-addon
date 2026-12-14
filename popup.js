const status = document.querySelector('.status');
const title = document.querySelector('#status-title');
const copy = document.querySelector('#status-copy');
const modelChoices = document.querySelector('#model-choices');
const effortSlider = RS.mountEffortSlider(document.querySelector('#effort-slider'), {
  onChange: (effort) => update({ efforts: { ...stored.efforts, [RS.resolve(stored).model.id]: effort } })
});

let stored = { ...RS.STORAGE_DEFAULTS };

chrome.storage.local.get(RS.STORAGE_DEFAULTS).then((values) => {
  stored = { ...values, efforts: { ...(values.efforts || {}) } };
  render();
});

function render() {
  const current = RS.resolve(stored);

  if (current.ready) {
    status.dataset.state = 'ready';
    title.textContent = 'Bereit';
    copy.textContent = current.label;
  } else if (current.auth === 'chatgpt') {
    status.dataset.state = 'missing';
    title.textContent = 'Nicht angemeldet';
    copy.textContent = 'Melde dich in den Einstellungen mit ChatGPT an.';
  } else {
    status.dataset.state = 'missing';
    title.textContent = 'API-Key fehlt';
    copy.textContent = `Hinterlege deinen ${current.model.providerLabel} API-Key.`;
  }

  modelChoices.replaceChildren(...RS.MODELS.map((model) =>
    choice('model', model.id, model.label, model.id === current.model.id, () => update({ model: model.id }))));
  effortSlider.set({ efforts: current.model.efforts, value: current.effort, defaultValue: current.model.defaultEffort });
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