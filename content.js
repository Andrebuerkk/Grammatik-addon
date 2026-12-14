(() => {
  if (globalThis.__rechtschreibungContentLoaded) return;
  globalThis.__rechtschreibungContentLoaded = true;

  const state = {
    target: null,
    lastTarget: null,
    highlightNodes: [],
    toastNode: null,
    toastTimer: 0,
    clockTimer: 0,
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
    start(message.mode, message.selectedText || '', message.modelLabel || '', message.showDiff !== false).catch(() => {});
  });

  document.addEventListener('keydown', (event) => {
    if (!(event.ctrlKey || event.metaKey) || event.shiftKey || event.altKey || event.key.toLowerCase() !== 'z') return;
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

  async function start(mode, selectedText, modelLabel, showDiff = true) {
    const liveTarget = captureTarget(selectedText);
    const cachedTarget = selectionMatches(state.lastTarget, selectedText) ? state.lastTarget : null;
    const target = selectionMatches(liveTarget, selectedText)
      ? liveTarget
      : cachedTarget || recoverTarget(selectedText, state.contextHint);

    if (!target || !target.text.trim()) {
      showToast('Die Auswahl konnte nicht erfasst werden. Markiere den Text erneut und öffne direkt das Kontextmenü.', 'error');
      return;
    }

    const mediaSegments = target.kind === 'editable' ? splitRangeAroundMedia(target.range) : null;
    if (mediaSegments && !mediaSegments.length) {
      showToast('Nur Bilder oder Medien markiert – kein Text zum Korrigieren gefunden.', 'error');
      return;
    }

    state.busy = true;
    state.target = target;
    state.lastTarget = null;
    const startedAt = performance.now();
    const requestText = mediaSegments
      ? mediaSegments.map((segment) => segment.text).join('\n')
      : (selectedText || target.text);
    const workingLabel = mode === 'rewrite' ? 'Wird überarbeitet …' : 'Wird geprüft …';

    try {
      try {
        fadeEphemeral(true);
        state.highlightNodes = drawHighlights(target);
        showToast(workingLabel, 'info', { meta: modelLabel, clockFrom: startedAt });
      } catch {
        clearHighlights(true);
      }

      let replacementText = '';
      let segmentReplacements = null;
      if (mediaSegments) {
        const results = await Promise.all(mediaSegments.map((segment) => requestThroughPort(segment.text, mode)));
        const failed = results.find((item) => !item?.ok);
        if (failed) throw new Error(failed?.error || 'Unbekannter Fehler');
        segmentReplacements = results.map((item) => item.text);
        replacementText = segmentReplacements.join('\n');
      } else {
        const result = await requestThroughPort(requestText, mode);
        if (!result?.ok) throw new Error(result?.error || 'Unbekannter Fehler');
        replacementText = result.text;
      }

      const elapsed = formatSeconds(performance.now() - startedAt);
      const diff = safely(() => diffWords(requestText, replacementText));
      const pill = countLabel(diff?.count, mode);
      const diffItems = showDiff ? diff?.items : null;
      if (target.kind === 'readonly') {
        await copyText(replacementText);
        safely(() => finishHighlights(target, replacementText, null));
        showToast('Korrigierter Text kopiert', 'success', { meta: modelLabel, clock: elapsed, pill, diffItems });
      } else {
        if (mediaSegments) {
          replaceMediaSegments(target, mediaSegments, segmentReplacements);
          safely(() => finishHighlights(target, segmentReplacements[0] || replacementText, null));
        } else {
          replaceTarget(target, replacementText);
          safely(() => finishHighlights(target, replacementText, showDiff ? diff : null));
        }
        const title = mode === 'rewrite'
          ? 'Text überarbeitet'
          : diff && diff.count === 0 ? 'Keine Fehler gefunden' : 'Rechtschreibung korrigiert';
        showToast(title, 'success', { meta: modelLabel, clock: elapsed, pill, undo: target.element, diffItems });
      }
    } catch (error) {
      clearHighlights();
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
    let editable = null;
    while (element) {
      if (element.getAttribute?.('contenteditable') === 'false') {
        if (editable) return editable;
      } else if (element.isContentEditable || element.hasAttribute?.('contenteditable')) {
        editable = element;
      } else if (editable) {
        return editable;
      }
      element = element.parentElement || element.getRootNode?.().host || null;
    }
    return editable;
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
  // Feedback-Effekte: Markierung, Reveal, Änderungen
  // =========================================================

  function prefersReducedMotion() {
    return matchMedia('(prefers-reduced-motion: reduce)').matches;
  }

  function rectsFor(target, allowFallback = true) {
    const rects = target.kind === 'input'
      ? getInputSelectionRects(target, allowFallback)
      : Array.from(target.range.getClientRects());
    return rects.filter((rect) => rect.width > 0 && rect.height > 0).slice(0, 80);
  }

  function paintRects(rects, className, pad = 2) {
    return rects.map((rect) => {
      const node = document.createElement('span');
      node.className = className;
      node.style.left = `${rect.left - pad}px`;
      node.style.top = `${rect.top - pad}px`;
      node.style.width = `${rect.width + pad * 2}px`;
      node.style.height = `${rect.height + pad * 2}px`;
      layer.appendChild(node);
      return node;
    });
  }

  function drawHighlights(target, instant = false) {
    const nodes = paintRects(rectsFor(target), 'rs-highlight');
    if (instant) nodes.forEach((node) => node.classList.add('rs-no-intro'));
    return nodes;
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
        return getInputRangesRects(
          target.element,
          list.map((range) => ({ start: target.start + range.start, end: target.start + range.end })),
          false
        ).slice(0, 80);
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

  // Wort-Diff (LCS) zwischen Original und Ergebnis: zählt Änderungen, liefert Bereiche und Paare.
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
        current = current || { start: null, end: null, removed: [], added: [] };
        if (current.start === null) current.start = b[j].start;
        current.end = b[j].end;
        current.added.push(b[j].word);
        j += 1;
      } else {
        current = current || { start: null, end: null, removed: [], added: [] };
        current.removed.push(a[i].word);
        i += 1;
      }
    }
    if (current) changes.push(current);
    const items = changes.map((change) => ({
      before: truncateSnippet(change.removed.join(' ')),
      after: truncateSnippet(change.added.join(' '))
    })).filter((item) => item.before || item.after);
    return {
      count: changes.length,
      ranges: changes.filter((change) => change.start !== null),
      items
    };
  }

  function truncateSnippet(text, max = 40) {
    if (!text || text.length <= max) return text;
    return `${text.slice(0, max - 1).trimEnd()}…`;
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
    const markRects = diff?.ranges?.length ? changeRectsFor(target, replacement, diff.ranges) : [];
    const marks = paintRects(markRects, 'rs-mark', 1);

    const batch = [...nodes, ...marks];
    state.ephemeral = batch;
    state.ephemeralSince = performance.now();
    setTimeout(() => nodes.forEach((node) => node.remove()), 600);
    setTimeout(() => marks.forEach((node) => node.classList.add('rs-leaving')), 2400);
    setTimeout(() => {
      marks.forEach((node) => node.remove());
      if (state.ephemeral === batch) state.ephemeral = [];
    }, 2700);
  }

  // Nach dem Scrollen stimmen die festen Positionen nicht mehr; Effekte dann sanft ausblenden.
  function fadeEphemeral(force = false) {
    if (!state.ephemeral.length) return;
    if (!force && performance.now() - state.ephemeralSince < 300) return;
    const nodes = state.ephemeral;
    state.ephemeral = [];
    nodes.forEach((node) => node.classList.add('rs-leaving'));
    setTimeout(() => nodes.forEach((node) => node.remove()), 240);
  }
  function getInputSelectionRects(target, allowFallback = true) {
    return getInputRangesRects(target.element, [{ start: target.start, end: target.end }], allowFallback);
  }

  function getInputRangesRects(element, ranges, allowFallback = true) {
    if (!ranges.length) return [];
    const elementRect = element.getBoundingClientRect();
    const style = getComputedStyle(element);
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
      whiteSpace: element instanceof HTMLInputElement ? 'pre' : 'pre-wrap',
      overflowWrap: 'break-word'
    });
    const value = element.value;
    const spans = [];
    let cursor = 0;
    for (const range of ranges) {
      if (range.start > cursor) mirror.append(document.createTextNode(value.slice(cursor, range.start)));
      const span = document.createElement('span');
      span.textContent = value.slice(range.start, range.end) || ' ';
      mirror.append(span);
      spans.push(span);
      cursor = range.end;
    }
    if (cursor < value.length) mirror.append(document.createTextNode(value.slice(cursor)));
    (document.body || document.documentElement).appendChild(mirror);
    mirror.scrollTop = element.scrollTop;
    mirror.scrollLeft = element.scrollLeft;
    const rects = spans.flatMap((span) => Array.from(span.getClientRects())).filter((rect) =>
      rect.width > 0 && rect.height > 0
      && rect.bottom >= elementRect.top && rect.top <= elementRect.bottom
      && rect.right >= elementRect.left && rect.left <= elementRect.right
    );
    mirror.remove();
    return rects.length || !allowFallback ? rects : [elementRect];
  }

  const MEDIA_SELECTOR = 'img, picture, video, audio, canvas, svg, iframe, object, embed';

  function findMediaInRange(range) {
    const root = range.commonAncestorContainer;
    const container = root.nodeType === Node.ELEMENT_NODE ? root : root.parentElement;
    if (!container) return [];
    const all = Array.from(container.querySelectorAll(MEDIA_SELECTOR));
    return all.filter((el) => {
      if (!range.intersectsNode(el)) return false;
      let parent = el.parentElement;
      while (parent && parent !== container) {
        if (parent.matches(MEDIA_SELECTOR) && range.intersectsNode(parent)) return false;
        parent = parent.parentElement;
      }
      return true;
    });
  }

  function tightenRangeToText(range) {
    const root = range.commonAncestorContainer;
    if (root.nodeType === Node.TEXT_NODE) return range.toString().trim() ? range : null;
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    let first = null;
    let last = null;
    let node;
    while ((node = walker.nextNode())) {
      if (!node.data.trim() || !range.intersectsNode(node)) continue;
      if (!first) first = node;
      last = node;
    }
    if (!first || !last) return null;
    const tight = document.createRange();
    const startOffset = first === range.startContainer ? range.startOffset : 0;
    const endOffset = last === range.endContainer ? range.endOffset : last.data.length;
    tight.setStart(first, startOffset);
    tight.setEnd(last, endOffset);
    return tight.toString().trim() ? tight : null;
  }

  // Teilt eine Auswahl um eingebettete Bilder/Medien in reine Textabschnitte, damit Fotos nie gelöscht werden.
  function splitRangeAroundMedia(range) {
    const media = findMediaInRange(range);
    if (!media.length) return null;

    const segments = [];
    let cursorNode = range.startContainer;
    let cursorOffset = range.startOffset;

    const pushSegment = (rawRange) => {
      const tight = tightenRangeToText(rawRange);
      if (tight) segments.push({ range: tight, text: tight.toString() });
    };

    for (const el of media) {
      const seg = document.createRange();
      try {
        seg.setStart(cursorNode, cursorOffset);
        seg.setEndBefore(el);
        pushSegment(seg);
      } catch {
        // Medium lag vor dem aktuellen Cursor.
      }
      const after = document.createRange();
      after.setStartAfter(el);
      cursorNode = after.startContainer;
      cursorOffset = after.startOffset;
    }

    const tail = document.createRange();
    try {
      tail.setStart(cursorNode, cursorOffset);
      tail.setEnd(range.endContainer, range.endOffset);
      pushSegment(tail);
    } catch {
      // Auswahl endete vor dem letzten Medium.
    }
    return segments;
  }

  function replaceRangeInEditable(element, range, replacement) {
    const selection = window.getSelection();
    selection.removeAllRanges();
    selection.addRange(range);
    element.focus();
    const hasLineBreaks = /\r\n|\r|\n/.test(replacement);
    const inserted = hasLineBreaks
      ? document.execCommand('insertHTML', false, textToSafeHtml(replacement))
      : document.execCommand('insertText', false, replacement);
    if (!inserted) {
      range.deleteContents();
      range.insertNode(createTextFragment(replacement));
      dispatchInput(element, replacement, 'insertText');
    }
  }

  function replaceMediaSegments(target, segments, replacements) {
    if (!target.element.isConnected) throw new Error('Der Editor ist nicht mehr verfügbar.');
    const before = target.element.innerHTML;
    for (let index = segments.length - 1; index >= 0; index -= 1) {
      const segment = segments[index];
      if (!segment.range.startContainer.isConnected) continue;
      replaceRangeInEditable(target.element, segment.range, replacements[index]);
    }
    state.undo.set(target.element, { before, after: target.element.innerText });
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

    replaceRangeInEditable(target.element, range, replacement);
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
    const start = prefix.toString().length;
    return { start, end: start + range.toString().length };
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
    return findTextControl(active) || closestEditable(active) || closestRoleEditor(active);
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
      (document.body || document.documentElement).appendChild(helper);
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
      const timeout = setTimeout(() => finish(new Error('Die Anfrage hat zu lange gedauert.')), 60000);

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
    if (immediate) {
      nodes.forEach((node) => node.remove());
      return;
    }
    nodes.forEach((node) => node.classList.add('rs-leaving'));
    setTimeout(() => nodes.forEach((node) => node.remove()), 180);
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

  const SVG_NS = 'http://www.w3.org/2000/svg';

  function svgNode(name, attributes = {}) {
    const node = document.createElementNS(SVG_NS, name);
    Object.entries(attributes).forEach(([key, value]) => node.setAttribute(key, value));
    return node;
  }

  function buildSpinner() {
    const svg = svgNode('svg', { viewBox: '0 0 20 20', class: 'rs-spinner', 'aria-hidden': 'true' });
    svg.appendChild(svgNode('circle', { class: 'rs-spinner-track', cx: 10, cy: 10, r: 7 }));
    svg.appendChild(svgNode('path', { d: 'M10 3a7 7 0 0 1 7 7' }));
    return svg;
  }

  function buildStatusIcon(tone) {
    const svg = svgNode('svg', { viewBox: '0 0 20 20', class: tone === 'error' ? 'rs-icon-error' : 'rs-icon-success', 'aria-hidden': 'true' });
    if (tone === 'error') {
      svg.appendChild(svgNode('circle', { cx: 10, cy: 10, r: 8 }));
      svg.appendChild(svgNode('path', { d: 'M10 6.5v4.5' }));
      svg.appendChild(svgNode('path', { d: 'M10 13.8v.1' }));
    } else {
      svg.appendChild(svgNode('path', { d: 'M4.5 10.5l3.5 3.5 7.5-8' }));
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
    const main = element('div', 'rs-toast-main');
    const icon = element('span', 'rs-icon');
    const body = element('div', 'rs-body');
    const message = element('div', 'rs-msg');
    const metaRow = element('div', 'rs-meta-row');
    metaRow.append(element('span', 'rs-meta'), element('span', 'rs-clock'));
    const titleRow = element('div', 'rs-title-row');
    titleRow.append(message, element('span', 'rs-pill'));
    body.append(titleRow, metaRow);
    main.append(icon, body, element('div', 'rs-actions'));
    const diffList = element('div', 'rs-diff');
    const progress = element('div', 'rs-progress');
    progress.append(element('span', 'rs-progress-bar'));
    toast.append(main, diffList, progress);
    return toast;
  }

  function renderDiffList(container, items) {
    container.replaceChildren();
    if (!items?.length) return false;
    const maxVisible = 4;
    items.slice(0, maxVisible).forEach((item, index) => {
      const row = element('div', 'rs-diff-item');
      row.style.setProperty('--rs-di', index);
      if (item.before) {
        const del = element('span', 'rs-diff-del');
        del.textContent = item.before;
        row.append(del);
      }
      if (item.before && item.after) {
        const arrow = element('span', 'rs-diff-arrow');
        arrow.setAttribute('aria-hidden', 'true');
        arrow.textContent = '→';
        row.append(arrow);
      }
      if (item.after) {
        const ins = element('span', 'rs-diff-ins');
        ins.textContent = item.after;
        row.append(ins);
      }
      container.append(row);
    });
    if (items.length > maxVisible) {
      const more = element('div', 'rs-diff-more');
      more.textContent = `+${items.length - maxVisible} weitere`;
      container.append(more);
    }
    return true;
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
      clearInterval(state.clockTimer);
      clearTimeout(state.toastTimer);
    }
    setTimeout(() => toast.remove(), 170);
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

  function showToast(message, tone, options = {}) {
    clearInterval(state.clockTimer);
    clearTimeout(state.toastTimer);
    let toast = state.toastNode;
    const reuse = Boolean(toast?.isConnected) && !toast.classList.contains('rs-out');
    if (!reuse) {
      toast = buildToast();
      layer.appendChild(toast);
      state.toastNode = toast;
    }

    const previousTone = toast.dataset.tone;
    toast.dataset.tone = tone;
    toast.setAttribute('role', tone === 'error' ? 'alert' : 'status');
    if (!reuse || previousTone !== tone) {
      toast.querySelector('.rs-icon').replaceChildren(tone === 'info' ? buildSpinner() : buildStatusIcon(tone));
    }
    toast.querySelector('.rs-msg').textContent = message;
    if (options.meta !== undefined) toast.querySelector('.rs-meta').textContent = options.meta;

    const clock = toast.querySelector('.rs-clock');
    if (options.clockFrom) {
      const tick = () => { clock.textContent = formatSeconds(performance.now() - options.clockFrom); };
      tick();
      state.clockTimer = setInterval(tick, 100);
    } else {
      clock.textContent = options.clock || '';
    }

    toast.querySelector('.rs-pill').textContent = options.pill || '';

    const actions = toast.querySelector('.rs-actions');
    actions.replaceChildren();
    if (options.undo) actions.append(actionButton('Rückgängig', () => undoElement(options.undo)));
    if (tone === 'error') actions.append(actionButton('Schliessen', () => dismissToast(toast)));

    const hasDiff = renderDiffList(toast.querySelector('.rs-diff'), options.diffItems);
    const ttl = hasDiff ? 6200 : 4000;
    toast.style.setProperty('--rs-ttl', `${ttl}ms`);

    const progress = toast.querySelector('.rs-progress');
    const bar = progress.firstElementChild;
    progress.className = 'rs-progress';
    bar.onanimationend = null;
    if (tone === 'info') progress.classList.add('rs-indeterminate');
    if (tone === 'success') {
      void bar.offsetWidth;
      progress.classList.add('rs-countdown');
      if (!prefersReducedMotion()) {
        bar.onanimationend = (event) => { if (event.animationName === 'rs-countdown') dismissToast(toast); };
      } else {
        state.toastTimer = setTimeout(() => dismissToast(toast), ttl);
      }
    }
  }
})();
