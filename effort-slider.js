// Slider für den Denkaufwand, gemeinsam genutzt von Popup und Einstellungen.
// Nutzt ein echtes <input type="range">, damit Tastatur, Touch und Screenreader funktionieren.
(() => {
  const RESET_ICON = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3.5 12a8.5 8.5 0 1 0 2.6-6.1"/><path d="M3.5 4.5v4h4"/></svg>';

  function element(tag, className, text) {
    const node = document.createElement(tag);
    node.className = className;
    if (text) node.textContent = text;
    return node;
  }

  function mountEffortSlider(container, { onChange }) {
    container.classList.add('es');

    const head = element('div', 'es-head');
    const value = element('div', 'es-value');
    const sub = element('div', 'es-sub');
    const reset = element('button', 'es-reset');
    reset.type = 'button';
    reset.innerHTML = RESET_ICON;
    reset.title = 'Auf Standard zurücksetzen';
    reset.setAttribute('aria-label', 'Denkaufwand auf Standard zurücksetzen');
    head.append(value, sub, reset);

    const track = element('div', 'es-track');
    const rail = element('div', 'es-rail');
    const fill = element('div', 'es-fill');
    const dots = element('div', 'es-dots');
    const input = element('input', 'es-input');
    input.type = 'range';
    input.min = '0';
    input.step = '1';
    input.setAttribute('aria-label', 'Denkaufwand');
    rail.append(fill, dots);
    track.append(rail, input);

    const labels = element('div', 'es-labels');
    container.replaceChildren(head, track, labels);

    let efforts = [];
    let defaultValue = '';
    let signature = '';

    function paint(index) {
      const last = Math.max(1, efforts.length - 1);
      const effort = efforts[index];
      container.style.setProperty('--es-pos', index / last);
      dots.childNodes.forEach((dot, dotIndex) => dot.classList.toggle('es-covered', dotIndex <= index));
      labels.childNodes.forEach((label, labelIndex) => label.classList.toggle('es-current', labelIndex === index));
      input.setAttribute('aria-valuetext', effort.label);
      reset.classList.toggle('es-hidden', effort.value === defaultValue);
      reset.tabIndex = effort.value === defaultValue ? -1 : 0;
      sub.textContent = effort.hint;
      if (value.textContent !== effort.label) {
        value.textContent = effort.label;
        value.classList.remove('es-pop');
        void value.offsetWidth;
        value.classList.add('es-pop');
      }
    }

    function set(next) {
      efforts = next.efforts;
      defaultValue = next.defaultValue;
      const nextSignature = efforts.map((effort) => effort.value).join('|');
      if (nextSignature !== signature) {
        signature = nextSignature;
        const last = Math.max(1, efforts.length - 1);
        input.max = String(efforts.length - 1);
        dots.replaceChildren(...efforts.map((_, index) => {
          const dot = element('span', 'es-dot');
          dot.style.setProperty('--es-i', index / last);
          return dot;
        }));
        labels.replaceChildren(...efforts.map((effort, index) => {
          const label = element('span', 'es-label', effort.label);
          label.style.setProperty('--es-i', index / last);
          return label;
        }));
      }
      const index = Math.max(0, efforts.findIndex((effort) => effort.value === next.value));
      input.value = String(index);
      paint(index);
    }

    // Beim Ziehen nur die Anzeige aktualisieren; gespeichert wird beim Loslassen.
    input.addEventListener('input', () => paint(Number(input.value)));
    input.addEventListener('change', () => onChange(efforts[Number(input.value)].value));
    reset.addEventListener('click', () => {
      const index = Math.max(0, efforts.findIndex((effort) => effort.value === defaultValue));
      input.value = String(index);
      paint(index);
      onChange(efforts[index].value);
    });

    return { set };
  }

  globalThis.RS.mountEffortSlider = mountEffortSlider;
})();
