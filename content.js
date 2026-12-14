(() => {
  if (globalThis.__rechtschreibungContentLoaded) return;
  globalThis.__rechtschreibungContentLoaded = true;

  const state = {
    target: null,
    lastTarget: null,
    highlightNodes: [],
    toastNode: null,
    toastTimer: 0,
    phraseTimer: 0,
    clockTimer: 0,
    particleTimer: 0,
    highlightRects: [],
    edge: null,
    ephemeral: [],
    ephemeralSince: 0,
    busy: false,
    refreshFrame: 0,
    contextHint: null,
    undo: new WeakMap()
  };

  const layer = document.getElementById('rs-feedback-layer') || document.createElement('div');
  layer.id = 'rs-feedback-layer';
  if (!layer.isConnected) document.documentElement.appendChild(layer);

  document.addEventListener('contextmenu', (event) => {
    const hint = event.composedPath?.().find((item) => item instanceof Element) || event.target;
    state.contextHint = hint;
    const candidate = captureTarget('', hint);
    if (candidate?.text) state.lastTarget = candidate;
  }, true);

  document.addEventListener('selectionchange', () => {
    const candidate = captureTarget('');
    if (candidate?.text) state.lastTarget = candidate;
  }, true);

  chrome.runtime.onMessage.addListener((message) => {
    if (message?.type !== 'RS_START') return;
    if (state.busy) {
      nudgeToast();
      return;
    }
    start(message.mode, message.selectedText || '', message.modelLabel || '').catch(() => {});
  });

  document.addEventListener('keydown', (event) => {
    if (!(event.ctrlKey || event.metaKey) || event.key.toLowerCase() !== 'z') return;
    const element = getUndoOwner();
    const entry = element && state.undo.get(element);
    if (!entry || getElementText(element) !== entry.after) return;
    event.preventDefault();
    undoElement(element);
  }, true);

  addEventListener('scroll', () => {
    scheduleHighlightRefresh();
    fadeEphemeral();
  }, true);
  addEventListener('resize', scheduleHighlightRefresh);

  async function start(mode, selectedText, modelLabel) {
    const liveTarget = captureTarget(selectedText);
    const cachedTarget = selectionMatches(state.lastTarget, selectedText) ? state.lastTarget : null;
    const target = selectionMatches(liveTarget, selectedText)
      ? liveTarget
      : cachedTarget || recoverTarget(selectedText, state.contextHint);

    if (!target || !target.text.trim()) {
      showToast('Die Auswahl konnte nicht erfasst werden. Markiere den Text erneut und öffne direkt das Kontextmenü.', 'error');
      return;
    }

    state.busy = true;
    state.target = target;
    state.lastTarget = null;
    const startedAt = performance.now();
    const requestText = selectedText || target.text;
    const phrases = mode === 'rewrite' ? REWRITE_PHRASES : CORRECT_PHRASES;

    try {
      // Effekte sind Zierde: ein Fehler darin darf die Korrektur nie blockieren.
      try {
        fadeEphemeral(true);
        state.highlightNodes = drawHighlights(target);
        startAmbient();
        showToast(phrases[0], 'info', { meta: modelLabel, phrases, clockFrom: startedAt });
      } catch {
        stopAmbient(null, true);
      }
      const result = await requestThroughPort(requestText, mode);
      if (!result?.ok) throw new Error(result?.error || 'Unbekannter Fehler');
      await wait(Math.max(0, 520 - (performance.now() - startedAt)));

      const elapsed = formatSeconds(performance.now() - startedAt);
      const diff = safely(() => diffWords(requestText, result.text));
      const pill = countLabel(diff?.count, mode);
      if (target.kind === 'readonly') {
        await copyText(result.text);
        safely(() => finishHighlights(target, result.text, null));
        showToast('Korrigierter Text kopiert', 'success', { meta: modelLabel, clock: elapsed, pill });
      } else {
        replaceTarget(target, result.text);
        safely(() => finishHighlights(target, result.text, diff));
        const title = mode === 'rewrite'
          ? 'Text überarbeitet'
          : diff && diff.count === 0 ? 'Keine Fehler gefunden' : 'Rechtschreibung korrigiert';
        showToast(title, 'success', { meta: modelLabel, clock: elapsed, pill, undo: target.element });
      }
      stopAmbient('success');
    } catch (error) {
      clearHighlights();
      stopAmbient('error');
      showToast(error.message || 'Korrektur fehlgeschlagen.', 'error');
    } finally {
      state.busy = false;
      state.target = null;
    }
  }

  function captureTarget(selectedText, hint) {
    const control = findTextControl(hint) || findTextControl(deepActiveElement());
    if (control) {
      const start = control.selectionStart ?? 0;
      const end = control.selectionEnd ?? 0;
      if (end <= start) return null;
      const text = control.value.slice(start, end);
      return { kind: 'input', element: control, start, end, text };
    }

    const selection = window.getSelection();
    if (!selection || !selection.rangeCount || selection.isCollapsed) return null;
    const range = selection.getRangeAt(0).cloneRange();
    const text = range.toString() || selectedText;
    if (!text) return null;
    const editable = closestEditable(range.commonAncestorContainer) || closestEditable(hint) || closestRoleEditor(hint);
    if (editable) {
      const bookmark = getTextOffsets(editable, range);
      return { kind: 'editable', element: editable, range, text, bookmark };
    }
    return { kind: 'readonly', range, text };
  }

  function findTextControl(node) {
    let element = node instanceof Element ? node : node?.parentElement;
    while (element) {
      if (element instanceof HTMLTextAreaElement) return element;
      if (element instanceof HTMLInputElement && /^(text|search|url|email|tel)$/i.test(element.type)) return element;
      element = element.parentElement || element.getRootNode?.().host || null;
    }
    return null;
  }

  function deepActiveElement() {
    let active = document.activeElement;
    while (active?.shadowRoot?.activeElement) active = active.shadowRoot.activeElement;
    return active;
  }

  function closestEditable(node) {
    if (document.designMode === 'on') return document.body;
    let element = node?.nodeType === Node.ELEMENT_NODE ? node : node?.parentElement;
    while (element) {
      if (element.isContentEditable && element.getAttribute?.('contenteditable') !== 'false') return element;
      if (element.hasAttribute?.('contenteditable') && element.getAttribute('contenteditable') !== 'false') return element;
      element = element.parentElement || element.getRootNode?.().host || null;
    }
    return null;
  }

  function closestRoleEditor(node) {
    let element = node?.nodeType === Node.ELEMENT_NODE ? node : node?.parentElement;
    while (element) {
      if (element.getAttribute?.('role') === 'textbox' && element.getAttribute('aria-multiline') !== 'false') return element;
      element = element.parentElement || element.getRootNode?.().host || null;
    }
    return null;
  }

  function recoverTarget(selectedText, hint) {
    if (!selectedText) return null;

    const controls = uniqueElements([
      findTextControl(hint),
      findTextControl(deepActiveElement()),
      ...document.querySelectorAll('textarea, input[type="text"], input[type="search"], input[type="url"], input[type="email"], input[type="tel"]')
    ]);
    for (const control of controls) {
      const offsets = findTextOffsetsByValue(control.value, selectedText);
      if (offsets) {
        return {
          kind: 'input', element: control, start: offsets.start, end: offsets.end,
          text: control.value.slice(offsets.start, offsets.end)
        };
      }
    }

    const editors = uniqueElements([
      closestEditable(hint),
      closestRoleEditor(hint),
      closestEditable(deepActiveElement()),
      closestRoleEditor(deepActiveElement()),
      ...document.querySelectorAll('[contenteditable]:not([contenteditable="false"]), [role="textbox"]')
    ]);
    for (const editor of editors) {
      const found = findRangeByRenderedText(editor, selectedText);
      if (found) {
        return {
          kind: 'editable', element: editor, range: found.range,
          text: found.range.toString(), bookmark: found.bookmark
        };
      }
    }
    return null;
  }

  function uniqueElements(elements) {
    return [...new Set(elements.filter((element) => element instanceof Element && element.isConnected))];
  }

  function findTextOffsetsByValue(value, selectedText) {
    const mapped = buildWhitespaceIndex(value);
    const needle = normalise(selectedText);
    const index = mapped.text.indexOf(needle);
    if (!needle || index < 0) return null;
    return { start: mapped.starts[index], end: mapped.ends[index + needle.length - 1] };
  }

  function findRangeByRenderedText(root, selectedText) {
    const rendered = buildRenderedTextMap(root);
    const mapped = buildWhitespaceIndex(rendered.text);
    const needle = normalise(selectedText);
    const index = mapped.text.indexOf(needle);
    if (!needle || index < 0) return null;

    const rawStart = mapped.starts[index];
    const rawEnd = mapped.ends[index + needle.length - 1];
    const start = rendered.points[rawStart];
    const end = rendered.points[rawEnd];
    if (!start || !end) return null;

    const range = document.createRange();
    try {
      range.setStart(start.node, start.offset);
      range.setEnd(end.node, end.offset);
    } catch {
      return null;
    }
    return { range, bookmark: { selectedText } };
  }

  function buildWhitespaceIndex(value) {
    let text = '';
    const starts = [];
    const ends = [];
    for (let index = 0; index < value.length;) {
      if (/\s|\u00a0/.test(value[index])) {
        let end = index + 1;
        while (end < value.length && /\s|\u00a0/.test(value[end])) end += 1;
        if (text && !text.endsWith(' ')) {
          text += ' ';
          starts.push(index);
          ends.push(end);
        } else if (text.endsWith(' ')) {
          ends[ends.length - 1] = end;
        }
        index = end;
      } else {
        text += value[index];
        starts.push(index);
        ends.push(index + 1);
        index += 1;
      }
    }
    if (text.endsWith(' ')) {
      text = text.slice(0, -1);
      starts.pop();
      ends.pop();
    }
    return { text, starts, ends };
  }

  function buildRenderedTextMap(root) {
    const blockTags = new Set([
      'ADDRESS', 'ARTICLE', 'ASIDE', 'BLOCKQUOTE', 'DIV', 'DL', 'FIELDSET', 'FIGCAPTION',
      'FIGURE', 'FOOTER', 'FORM', 'H1', 'H2', 'H3', 'H4', 'H5', 'H6', 'HEADER',
      'HR', 'LI', 'MAIN', 'NAV', 'OL', 'P', 'PRE', 'SECTION', 'TABLE', 'TR', 'UL'
    ]);
    let text = '';
    const points = [];

    const append = (character, before, after) => {
      if (!points[text.length]) points[text.length] = before;
      text += character;
      points[text.length] = after;
    };
    const pointAround = (node, after) => {
      const parent = node.parentNode;
      if (!parent) return { node: root, offset: 0 };
      const index = Array.prototype.indexOf.call(parent.childNodes, node);
      return { node: parent, offset: index + (after ? 1 : 0) };
    };
    const visit = (node) => {
      if (node.nodeType === Node.TEXT_NODE) {
        for (let index = 0; index < node.data.length; index += 1) {
          append(node.data[index], { node, offset: index }, { node, offset: index + 1 });
        }
        return;
      }
      if (!(node instanceof Element)) return;
      if (node.tagName === 'BR') {
        append('\n', pointAround(node, false), pointAround(node, true));
        return;
      }
      for (const child of node.childNodes) visit(child);
      if (node !== root && blockTags.has(node.tagName) && text && !text.endsWith('\n')) {
        const after = pointAround(node, true);
        append('\n', after, after);
      }
    };

    for (const child of root.childNodes) visit(child);
    if (!points[0]) points[0] = { node: root, offset: 0 };
    return { text, points };
  }

  function selectionMatches(target, selectedText) {
    if (!target?.text) return false;
    if (!selectedText) return true;
    return normalise(target.text) === normalise(selectedText);
  }

  function normalise(value) {
    return value.replace(/\r\n?/g, '\n').replace(/\u00a0/g, ' ').replace(/\s+/g, ' ').trim();
  }

  // =========================================================
  // Feedback-Effekte: Markierung, Aura, Funken, Reveal, Änderungen
  // =========================================================

  const PARTICLE_COLORS = ['#d97757', '#e8956f', '#f2b48f', '#c15f3c', '#d4728c', '#f0c9a8'];

  function prefersReducedMotion() {
    return matchMedia('(prefers-reduced-motion: reduce)').matches;
  }

  function rectsFor(target, allowFallback = true) {
    const rects = target.kind === 'input'
      ? getInputSelectionRects(target, allowFallback)
      : Array.from(target.range.getClientRects());
    return rects.filter((rect) => rect.width > 0 && rect.height > 0).slice(0, 80);
  }

  function boundsOf(rects) {
    if (!rects.length) return null;
    const left = Math.min(...rects.map((rect) => rect.left));
    const top = Math.min(...rects.map((rect) => rect.top));
    const right = Math.max(...rects.map((rect) => rect.right));
    const bottom = Math.max(...rects.map((rect) => rect.bottom));
    return { left, top, right, bottom, width: right - left, height: bottom - top };
  }

  function paintRects(rects, className, pad = 2) {
    return rects.map((rect, index) => {
      const node = document.createElement('span');
      node.className = className;
      node.style.left = `${rect.left - pad}px`;
      node.style.top = `${rect.top - pad}px`;
      node.style.width = `${rect.width + pad * 2}px`;
      node.style.height = `${rect.height + pad * 2}px`;
      node.style.setProperty('--rs-i', Math.min(index, 14));
      layer.appendChild(node);
      return node;
    });
  }

  function drawHighlights(target, instant = false) {
    const rects = rectsFor(target);
    state.highlightRects = rects;
    const bounds = boundsOf(rects);
    const nodes = bounds ? paintRects([bounds], 'rs-aura', 26) : [];
    nodes.push(...paintRects(rects, 'rs-highlight'));
    if (instant) nodes.forEach((node) => node.classList.add('rs-no-intro'));
    return nodes;
  }

  function spawnParticle(x, y, { dx, dy, duration, size, delay = 0 }) {
    const node = document.createElement('span');
    node.className = 'rs-particle';
    node.style.left = `${x}px`;
    node.style.top = `${y}px`;
    node.style.setProperty('--dx', `${dx}px`);
    node.style.setProperty('--dy', `${dy}px`);
    node.style.setProperty('--s', `${size}px`);
    node.style.setProperty('--d', `${duration}ms`);
    node.style.setProperty('--delay', `${delay}ms`);
    node.style.setProperty('--rot', `${Math.round((Math.random() - 0.5) * 360)}deg`);
    node.style.setProperty('--c', PARTICLE_COLORS[Math.floor(Math.random() * PARTICLE_COLORS.length)]);
    layer.appendChild(node);
    setTimeout(() => node.remove(), duration + delay + 120);
  }

  // Leuchtender Bildschirmrand und aufsteigende Funken, solange die KI arbeitet.
  function startAmbient() {
    stopAmbient(null, true);
    if (prefersReducedMotion()) return;
    const edge = document.createElement('div');
    edge.className = 'rs-edge';
    layer.prepend(edge);
    state.edge = edge;
    state.particleTimer = setInterval(() => {
      const rects = state.highlightRects;
      if (!rects.length || layer.querySelectorAll('.rs-particle').length > 16) return;
      const rect = rects[Math.floor(Math.random() * rects.length)];
      spawnParticle(rect.left + Math.random() * rect.width, rect.top + Math.random() * rect.height * 0.5, {
        dx: (Math.random() - 0.5) * 26,
        dy: -(16 + Math.random() * 24),
        duration: 1100 + Math.random() * 700,
        size: 5 + Math.random() * 5
      });
    }, 200);
  }

  function stopAmbient(outcome, immediate = false) {
    clearInterval(state.particleTimer);
    state.particleTimer = 0;
    const edge = state.edge;
    state.edge = null;
    if (!edge) return;
    if (immediate) {
      edge.remove();
      return;
    }
    edge.classList.add(outcome === 'success' ? 'rs-edge-success' : 'rs-edge-out');
    setTimeout(() => edge.remove(), 1100);
  }

  // Position des neuen Textes nach dem Ersetzen, damit das Aufleuchten genau darauf liegt.
  function revealRectsFor(target, replacement) {
    try {
      if (target.kind === 'readonly') return rectsFor(target);
      if (target.kind === 'input') {
        return rectsFor({ kind: 'input', element: target.element, start: target.start, end: target.start + replacement.length });
      }
      const found = findRangeByRenderedText(target.element, replacement);
      return found ? rectsFor({ kind: 'editable', range: found.range }) : [];
    } catch {
      return [];
    }
  }

  // Rechtecke der tatsächlich geänderten Wörter im neuen Text.
  function changeRectsFor(target, replacement, ranges) {
    try {
      const list = ranges.slice(0, 40);
      if (target.kind === 'input') {
        return list.flatMap((range) => rectsFor({
          kind: 'input', element: target.element, start: target.start + range.start, end: target.start + range.end
        }, false));
      }
      const located = locateRendered(target.element, replacement);
      if (!located) return [];
      return list.flatMap((range) => {
        const domRange = rangeFromLocated(located, range.start, range.end);
        return domRange ? rectsFor({ kind: 'editable', range: domRange }) : [];
      });
    } catch {
      return [];
    }
  }

  function locateRendered(root, text) {
    const rendered = buildRenderedTextMap(root);
    const mapped = buildWhitespaceIndex(rendered.text);
    const own = buildWhitespaceIndex(text);
    const index = mapped.text.indexOf(own.text);
    if (!own.text || index < 0) return null;
    return { rendered, mapped, own, index };
  }

  function rangeFromLocated({ rendered, mapped, own, index }, rawStart, rawEnd) {
    let first = -1;
    let last = -1;
    for (let k = 0; k < own.starts.length; k += 1) {
      if (first < 0 && own.starts[k] >= rawStart) first = k;
      if (own.starts[k] < rawEnd) last = k;
    }
    if (first < 0 || last < first) return null;
    const start = rendered.points[mapped.starts[index + first]];
    const end = rendered.points[mapped.ends[index + last]];
    if (!start || !end) return null;
    const range = document.createRange();
    range.setStart(start.node, start.offset);
    range.setEnd(end.node, end.offset);
    return range;
  }

  // Wort-Diff (LCS) zwischen Original und Ergebnis: zählt Änderungen und liefert neue Bereiche.
  function diffWords(before, after) {
    const tokenize = (text) => [...text.matchAll(/\S+/g)].map((match) => ({
      word: match[0], start: match.index, end: match.index + match[0].length
    }));
    const a = tokenize(before);
    const b = tokenize(after);
    const n = a.length;
    const m = b.length;
    if ((n + 1) * (m + 1) > 1500000) return null;
    const width = m + 1;
    const table = new Uint32Array((n + 1) * width);
    for (let i = n - 1; i >= 0; i -= 1) {
      for (let j = m - 1; j >= 0; j -= 1) {
        table[i * width + j] = a[i].word === b[j].word
          ? table[(i + 1) * width + j + 1] + 1
          : Math.max(table[(i + 1) * width + j], table[i * width + j + 1]);
      }
    }
    const changes = [];
    let current = null;
    let i = 0;
    let j = 0;
    while (i < n || j < m) {
      if (i < n && j < m && a[i].word === b[j].word) {
        if (current) changes.push(current);
        current = null;
        i += 1;
        j += 1;
      } else if (j < m && (i >= n || table[i * width + j + 1] >= table[(i + 1) * width + j])) {
        current = current || { start: null, end: null };
        if (current.start === null) current.start = b[j].start;
        current.end = b[j].end;
        j += 1;
      } else {
        current = current || { start: null, end: null };
        i += 1;
      }
    }
    if (current) changes.push(current);
    return { count: changes.length, ranges: changes.filter((change) => change.start !== null) };
  }

  function safely(callback) {
    try {
      return callback();
    } catch {
      return null;
    }
  }

  function countLabel(count, mode) {
    if (!count) return '';
    if (mode === 'rewrite') return `${count} ${count === 1 ? 'Anpassung' : 'Anpassungen'}`;
    return `${count} ${count === 1 ? 'Korrektur' : 'Korrekturen'}`;
  }

  function finishHighlights(target, replacement, diff) {
    clearHighlights();
    fadeEphemeral(true);
    const revealRects = revealRectsFor(target, replacement);
    const nodes = paintRects(revealRects, 'rs-reveal');

    if (!prefersReducedMotion()) {
      revealRects.slice(0, 14).forEach((rect, index) => {
        for (let k = 0; k < 4; k += 1) {
          const fraction = (k + Math.random()) / 4;
          spawnParticle(rect.left + rect.width * fraction, rect.top + rect.height * Math.random(), {
            dx: (Math.random() - 0.3) * 34,
            dy: -(12 + Math.random() * 30),
            duration: 900 + Math.random() * 600,
            size: 4 + Math.random() * 6,
            delay: index * 60 + fraction * 560
          });
        }
      });
      const bounds = boundsOf(revealRects);
      if (bounds) nodes.push(...paintRects([bounds], 'rs-ring', 7));
    }

    const markRects = diff?.ranges?.length ? changeRectsFor(target, replacement, diff.ranges) : [];
    const marks = paintRects(markRects, 'rs-mark', 1);

    state.ephemeral = [...nodes, ...marks];
    state.ephemeralSince = performance.now();
    setTimeout(() => nodes.forEach((node) => node.remove()), 2700);
    setTimeout(() => marks.forEach((node) => node.classList.add('rs-leaving')), 3800);
    setTimeout(() => marks.forEach((node) => node.remove()), 4400);
  }

  // Nach dem Scrollen stimmen die festen Positionen nicht mehr; Effekte dann sanft ausblenden.
  function fadeEphemeral(force = false) {
    if (!state.ephemeral.length) return;
    if (!force && performance.now() - state.ephemeralSince < 400) return;
    const nodes = state.ephemeral;
    state.ephemeral = [];
    nodes.forEach((node) => node.classList.add('rs-leaving'));
    setTimeout(() => nodes.forEach((node) => node.remove()), 500);
  }
  function getInputSelectionRects(target, allowFallback = true) {
    const elementRect = target.element.getBoundingClientRect();
    const style = getComputedStyle(target.element);
    const mirror = document.createElement('div');
    const properties = [
      'boxSizing', 'width', 'height', 'paddingTop', 'paddingRight', 'paddingBottom', 'paddingLeft',
      'borderTopWidth', 'borderRightWidth', 'borderBottomWidth', 'borderLeftWidth',
      'fontFamily', 'fontSize', 'fontWeight', 'fontStyle', 'lineHeight', 'letterSpacing',
      'textTransform', 'textIndent', 'tabSize', 'wordSpacing'
    ];
    properties.forEach((property) => { mirror.style[property] = style[property]; });
    Object.assign(mirror.style, {
      position: 'fixed', left: `${elementRect.left}px`, top: `${elementRect.top}px`,
      visibility: 'hidden', pointerEvents: 'none', overflow: 'hidden',
      whiteSpace: target.element instanceof HTMLInputElement ? 'pre' : 'pre-wrap',
      overflowWrap: 'break-word'
    });
    mirror.append(document.createTextNode(target.element.value.slice(0, target.start)));
    const selected = document.createElement('span');
    selected.textContent = target.element.value.slice(target.start, target.end) || ' ';
    mirror.append(selected);
    document.body.appendChild(mirror);
    mirror.scrollTop = target.element.scrollTop;
    mirror.scrollLeft = target.element.scrollLeft;
    const rects = Array.from(selected.getClientRects()).filter((rect) =>
      rect.bottom >= elementRect.top && rect.top <= elementRect.bottom && rect.right >= elementRect.left && rect.left <= elementRect.right
    );
    mirror.remove();
    return rects.length || !allowFallback ? rects : [elementRect];
  }

  function replaceTarget(target, replacement) {
    if (target.kind === 'input') {
      if (!target.element.isConnected) throw new Error('Das Eingabefeld ist nicht mehr verfügbar.');
      const before = target.element.value;
      if (before.slice(target.start, target.end) !== target.text) {
        throw new Error('Der Text wurde während der Korrektur verändert. Bitte erneut markieren.');
      }
      const after = before.slice(0, target.start) + replacement + before.slice(target.end);
      target.element.focus();
      setNativeValue(target.element, after);
      const caret = target.start + replacement.length;
      target.element.setSelectionRange(caret, caret);
      dispatchInput(target.element, replacement, 'insertText');
      state.undo.set(target.element, { before, after });
      return;
    }

    if (!target.element.isConnected) throw new Error('Der Editor ist nicht mehr verfügbar.');
    const before = target.element.innerHTML;
    let range = target.range;
    if (!range.startContainer.isConnected || range.toString() !== target.text) {
      if (target.bookmark?.selectedText) {
        range = findRangeByRenderedText(target.element, target.bookmark.selectedText)?.range;
      } else {
        range = rangeFromTextOffsets(target.element, target.bookmark.start, target.bookmark.end);
      }
    }
    if (!range || range.toString() !== target.text) {
      throw new Error('Der Text wurde während der Korrektur verändert. Bitte erneut markieren.');
    }

    const selection = window.getSelection();
    selection.removeAllRanges();
    selection.addRange(range);
    target.element.focus();
    const hasLineBreaks = /\r\n|\r|\n/.test(replacement);
    const inserted = hasLineBreaks
      ? document.execCommand('insertHTML', false, textToSafeHtml(replacement))
      : document.execCommand('insertText', false, replacement);
    if (!inserted) {
      range.deleteContents();
      range.insertNode(createTextFragment(replacement));
    }
    dispatchInput(target.element, replacement, 'insertText');
    state.undo.set(target.element, { before, after: target.element.innerText });
  }

  function setNativeValue(element, value) {
    const prototype = element instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
    const setter = Object.getOwnPropertyDescriptor(prototype, 'value')?.set;
    if (setter) setter.call(element, value);
    else element.value = value;
  }

  function dispatchInput(element, data, inputType) {
    element.dispatchEvent(new InputEvent('input', { bubbles: true, composed: true, inputType, data }));
  }

  function textToSafeHtml(text) {
    return text
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/\r\n|\r|\n/g, '<br>');
  }

  function createTextFragment(text) {
    const fragment = document.createDocumentFragment();
    text.split(/\r\n|\r|\n/).forEach((line, index) => {
      if (index) fragment.appendChild(document.createElement('br'));
      fragment.appendChild(document.createTextNode(line));
    });
    return fragment;
  }

  function getTextOffsets(root, range) {
    const prefix = document.createRange();
    prefix.selectNodeContents(root);
    prefix.setEnd(range.startContainer, range.startOffset);
    return { start: prefix.toString().length, end: prefix.toString().length + range.toString().length };
  }

  function rangeFromTextOffsets(root, start, end) {
    const range = document.createRange();
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    let node;
    let offset = 0;
    let started = false;
    while ((node = walker.nextNode())) {
      const next = offset + node.data.length;
      if (!started && start >= offset && start <= next) {
        range.setStart(node, start - offset);
        started = true;
      }
      if (started && end >= offset && end <= next) {
        range.setEnd(node, end - offset);
        return range;
      }
      offset = next;
    }
    return null;
  }

  function getUndoOwner() {
    const active = deepActiveElement();
    return findTextControl(active) || closestEditable(active);
  }

  function getElementText(element) {
    return element instanceof HTMLInputElement || element instanceof HTMLTextAreaElement ? element.value : element.innerText;
  }

  function restoreElement(element, value) {
    if (element instanceof HTMLInputElement || element instanceof HTMLTextAreaElement) {
      setNativeValue(element, value);
    } else {
      element.innerHTML = value;
    }
    dispatchInput(element, null, 'historyUndo');
  }

  async function copyText(text) {
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      const helper = document.createElement('textarea');
      helper.value = text;
      helper.style.position = 'fixed';
      helper.style.opacity = '0';
      document.body.appendChild(helper);
      helper.select();
      const copied = document.execCommand('copy');
      helper.remove();
      if (!copied) throw new Error('Der Text konnte nicht kopiert werden.');
    }
  }

  function requestThroughPort(text, mode) {
    return new Promise((resolve, reject) => {
      const requestId = `${Date.now()}-${Math.random().toString(36).slice(2)}`;
      let settled = false;
      let port;
      const timeout = setTimeout(() => finish(new Error('Die OpenAI-Anfrage hat zu lange gedauert.')), 60000);

      const finish = (error, result) => {
        if (settled) return;
        settled = true;
        clearTimeout(timeout);
        try { port?.disconnect(); } catch { /* Port is already closed. */ }
        if (error) reject(error);
        else resolve(result);
      };

      try {
        port = chrome.runtime.connect({ name: 'rs-correction' });
        port.onMessage.addListener((message) => {
          if (message?.type !== 'RS_RESULT' || message.requestId !== requestId) return;
          if (message.ok) finish(null, message);
          else finish(new Error(message.error || 'Korrektur fehlgeschlagen.'));
        });
        port.onDisconnect.addListener(() => {
          if (settled) return;
          const detail = chrome.runtime.lastError?.message;
          finish(new Error(detail || 'Die Verbindung zur Erweiterung wurde unterbrochen. Bitte Erweiterung neu laden.'));
        });
        port.postMessage({ type: 'RS_REQUEST', requestId, text, mode });
      } catch (error) {
        finish(error);
      }
    });
  }

  function scheduleHighlightRefresh() {
    if (!state.busy || !state.target || state.refreshFrame) return;
    state.refreshFrame = requestAnimationFrame(() => {
      state.refreshFrame = 0;
      if (!state.busy || !state.target) return;
      clearHighlights(true);
      state.highlightNodes = drawHighlights(state.target, true);
    });
  }

  // Blendet die Markierung weich aus; mit immediate wird sie sofort entfernt (z. B. beim Neuzeichnen).
  function clearHighlights(immediate = false) {
    const nodes = state.highlightNodes;
    state.highlightNodes = [];
    if (!immediate) state.highlightRects = [];
    if (immediate) {
      nodes.forEach((node) => node.remove());
      return;
    }
    nodes.forEach((node) => node.classList.add('rs-leaving'));
    setTimeout(() => nodes.forEach((node) => node.remove()), 340);
  }

  function undoElement(element) {
    const entry = state.undo.get(element);
    if (!entry || !element.isConnected || getElementText(element) !== entry.after) {
      showToast('Der Text wurde inzwischen geändert. Rückgängig ist nicht mehr möglich.', 'error', { meta: '' });
      return;
    }
    restoreElement(element, entry.before);
    state.undo.delete(element);
    fadeEphemeral(true);
    showToast('Originaltext wiederhergestellt', 'success', { meta: '', pill: '' });
  }

  function formatSeconds(ms) {
    return `${(ms / 1000).toFixed(1).replace('.', ',')} s`;
  }

  const CORRECT_PHRASES = [
    'Rechtschreibung wird geprüft …',
    'Kommas werden gesetzt …',
    'Tippfehler werden aufgespürt …',
    'Grammatik wird abgestimmt …',
    'Letzter Feinschliff …'
  ];
  const REWRITE_PHRASES = [
    'Text wird überarbeitet …',
    'Formulierungen werden geglättet …',
    'Am Ton wird gefeilt …',
    'Lesefluss wird verbessert …',
    'Letzter Feinschliff …'
  ];
  const SVG_NS = 'http://www.w3.org/2000/svg';

  function svgNode(name, attributes = {}) {
    const node = document.createElementNS(SVG_NS, name);
    Object.entries(attributes).forEach(([key, value]) => node.setAttribute(key, value));
    return node;
  }

  // Claude-Funke: acht Strahlen, die nacheinander aufleuchten, mit pulsierendem Kern.
  function buildSpark() {
    const svg = svgNode('svg', { viewBox: '0 0 24 24', class: 'rs-spark', 'aria-hidden': 'true' });
    for (let index = 0; index < 8; index += 1) {
      const angle = (index * Math.PI) / 4;
      const inner = index % 2 ? 5 : 3.6;
      const outer = index % 2 ? 8.8 : 10.8;
      const line = svgNode('line', {
        class: 'rs-petal',
        x1: 12 + Math.cos(angle) * inner, y1: 12 + Math.sin(angle) * inner,
        x2: 12 + Math.cos(angle) * outer, y2: 12 + Math.sin(angle) * outer
      });
      line.style.setProperty('--rs-p', index);
      svg.appendChild(line);
    }
    svg.appendChild(svgNode('circle', { class: 'rs-spark-core', cx: 12, cy: 12, r: 1.6 }));
    return svg;
  }

  function buildBadge(tone) {
    const svg = svgNode('svg', { viewBox: '0 0 24 24', 'aria-hidden': 'true' });
    const error = tone === 'error';
    if (!error) {
      svg.appendChild(svgNode('circle', { class: 'rs-badge-pulse', cx: 12, cy: 12, r: 11 }));
      for (let index = 0; index < 8; index += 1) {
        const angle = (index * Math.PI) / 4 + Math.PI / 8;
        svg.appendChild(svgNode('line', {
          class: 'rs-ray',
          x1: 12 + Math.cos(angle) * 13.5, y1: 12 + Math.sin(angle) * 13.5,
          x2: 12 + Math.cos(angle) * 16.5, y2: 12 + Math.sin(angle) * 16.5
        }));
      }
    }
    svg.appendChild(svgNode('circle', { class: `rs-badge-ring${error ? ' rs-error' : ''}`, cx: 12, cy: 12, r: 11 }));
    const strokeClass = `rs-badge-stroke${error ? ' rs-error' : ''}`;
    if (error) {
      svg.appendChild(svgNode('path', { class: strokeClass, d: 'M12 7.2v6' }));
      svg.appendChild(svgNode('path', { class: strokeClass, d: 'M12 16.6v.1' }));
    } else {
      svg.appendChild(svgNode('path', { class: `${strokeClass} rs-check`, d: 'M7.4 12.4l3 3 6.2-6.6' }));
    }
    return svg;
  }

  function element(tag, className) {
    const node = document.createElement(tag);
    node.className = className;
    return node;
  }

  function buildToast() {
    const toast = element('div', 'rs-toast');
    const icon = element('span', 'rs-icon');
    const body = element('div', 'rs-body');
    const message = element('div', 'rs-msg');
    message.append(element('span', 'rs-msg-text'));
    const metaRow = element('div', 'rs-meta-row');
    metaRow.append(element('span', 'rs-meta'), element('span', 'rs-clock'));
    const titleRow = element('div', 'rs-title-row');
    titleRow.append(message, element('span', 'rs-pill'));
    body.append(titleRow, metaRow);
    const progress = element('div', 'rs-progress');
    progress.append(element('span', 'rs-progress-bar'));
    toast.append(icon, body, element('div', 'rs-actions'), progress);
    return toast;
  }

  function setToastText(toast, message, animate) {
    const text = toast.querySelector('.rs-msg-text');
    if (text.textContent === message) return;
    text.textContent = message;
    text.dataset.text = message;
    if (!animate) return;
    const wrapper = toast.querySelector('.rs-msg');
    wrapper.classList.remove('rs-msg-in');
    void wrapper.offsetWidth;
    wrapper.classList.add('rs-msg-in');
  }

  function restartClass(node, className) {
    node.classList.remove(className);
    void node.offsetWidth;
    node.classList.add(className);
  }

  function dismissToast(toast) {
    if (!toast || toast.classList.contains('rs-out')) return;
    toast.classList.add('rs-out');
    if (state.toastNode === toast) {
      state.toastNode = null;
      clearInterval(state.phraseTimer);
      clearInterval(state.clockTimer);
      clearTimeout(state.toastTimer);
    }
    setTimeout(() => toast.remove(), 300);
  }

  function nudgeToast() {
    if (state.toastNode) restartClass(state.toastNode, 'rs-nudge');
  }

  function actionButton(label, onClick) {
    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = label;
    button.addEventListener('click', onClick);
    return button;
  }

  // options: meta (Modellzeile), clockFrom (Live-Stoppuhr), clock (fester Zeitwert),
  // phrases (wechselnde Statustexte), pill (Zähler), undo (Element für „Rückgängig“).
  function showToast(message, tone, options = {}) {
    clearInterval(state.phraseTimer);
    clearInterval(state.clockTimer);
    clearTimeout(state.toastTimer);
    let toast = state.toastNode;
    const reuse = Boolean(toast?.isConnected) && !toast.classList.contains('rs-out');
    if (!reuse) {
      toast = buildToast();
      layer.appendChild(toast);
      state.toastNode = toast;
    }
    const motion = !prefersReducedMotion();
    const fromWidth = reuse ? toast.getBoundingClientRect().width : 0;

    const previousTone = toast.dataset.tone;
    toast.dataset.tone = tone;
    toast.setAttribute('role', tone === 'error' ? 'alert' : 'status');
    if (!reuse || previousTone !== tone) {
      toast.querySelector('.rs-icon').replaceChildren(tone === 'info' ? buildSpark() : buildBadge(tone));
    }
    setToastText(toast, message, reuse);
    if (options.meta !== undefined) toast.querySelector('.rs-meta').textContent = options.meta;

    const clock = toast.querySelector('.rs-clock');
    if (options.clockFrom) {
      const tick = () => { clock.textContent = formatSeconds(performance.now() - options.clockFrom); };
      tick();
      state.clockTimer = setInterval(tick, 100);
    } else {
      clock.textContent = options.clock || '';
    }

    const pill = toast.querySelector('.rs-pill');
    if (pill.textContent !== (options.pill || '')) {
      pill.textContent = options.pill || '';
      restartClass(pill, 'rs-pill');
    }

    const actions = toast.querySelector('.rs-actions');
    actions.replaceChildren();
    if (options.undo) actions.append(actionButton('Rückgängig', () => undoElement(options.undo)));
    if (tone === 'error') actions.append(actionButton('Schliessen', () => dismissToast(toast)));

    const progress = toast.querySelector('.rs-progress');
    const bar = progress.firstElementChild;
    progress.className = 'rs-progress';
    bar.onanimationend = null;
    if (tone === 'info') progress.classList.add('rs-indeterminate');
    if (tone === 'success') {
      void bar.offsetWidth;
      progress.classList.add('rs-countdown');
      if (motion) {
        bar.onanimationend = (event) => { if (event.animationName === 'rs-countdown') dismissToast(toast); };
      } else {
        state.toastTimer = setTimeout(() => dismissToast(toast), 4600);
      }
    }
    if (tone === 'error' && reuse) restartClass(toast, 'rs-shake');

    if (options.phrases?.length > 1) {
      let index = 0;
      state.phraseTimer = setInterval(() => {
        index = (index + 1) % options.phrases.length;
        setToastText(toast, options.phrases[index], true);
      }, 2400);
    }

    // Breite weich morphen, wenn sich der Inhalt ändert.
    if (reuse && motion) {
      const toWidth = toast.getBoundingClientRect().width;
      if (Math.abs(toWidth - fromWidth) > 1) {
        toast.animate([{ width: `${fromWidth}px` }, { width: `${toWidth}px` }], {
          duration: 460, easing: 'cubic-bezier(.16, 1, .3, 1)'
        });
      }
    }
  }
  function wait(ms) { return new Promise((resolve) => setTimeout(resolve, ms)); }
})();
