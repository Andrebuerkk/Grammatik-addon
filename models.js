// Gemeinsamer Modellkatalog für Hintergrundskript, Popup und Einstellungen.
(() => {
  const EFFORTS = {
    none: { value: 'none', label: 'Aus', hint: 'Direkte Antwort ohne Denkphase. Am schnellsten und günstigsten.' },
    low: { value: 'low', label: 'Niedrig', hint: 'Kurzes Nachdenken. Guter Standard für Korrekturen.' },
    medium: { value: 'medium', label: 'Mittel', hint: 'Ausgewogen zwischen Tempo und Sorgfalt.' },
    high: { value: 'high', label: 'Hoch', hint: 'Gründlich, etwas langsamer. Sinnvoll beim Umschreiben.' },
    xhigh: { value: 'xhigh', label: 'Sehr hoch', hint: 'Sehr gründlich. Spürbar langsamer und teurer.' },
    max: { value: 'max', label: 'Maximal', hint: 'Höchster Aufwand. Für Korrekturen meist übertrieben.' }
  };

  const pick = (...keys) => keys.map((key) => EFFORTS[key]);

  const MODELS = [
    {
      id: 'gpt-5.6-luna',
      provider: 'openai',
      providerLabel: 'OpenAI',
      label: 'GPT-5.6 Luna',
      blurb: 'Effizient und schnell für kurze, klar definierte Aufgaben.',
      efforts: pick('none', 'low', 'medium', 'high', 'xhigh'),
      defaultEffort: 'none'
    },
    {
      id: 'claude-haiku-5-5',
      provider: 'anthropic',
      providerLabel: 'Anthropic',
      label: 'Claude Haiku 5.5',
      blurb: 'Schnelles Claude-Modell mit feinem Gespür für Sprache.',
      efforts: pick('low', 'medium', 'high', 'xhigh', 'max'),
      defaultEffort: 'low'
    }
  ];

  const STORAGE_DEFAULTS = { apiKey: '', anthropicKey: '', model: MODELS[0].id, efforts: {}, openaiAuth: 'apikey', chatgptAuth: null };

  // Wandelt gespeicherte Werte in eine gültige Modell-, Aufwand- und Zugangsauswahl um.
  // auth: 'chatgpt' (Anmeldung mit ChatGPT-Abo, nur OpenAI) oder 'apikey'.
  function resolve(stored = {}) {
    const model = MODELS.find((item) => item.id === stored.model) || MODELS[0];
    const chosen = stored.efforts?.[model.id];
    const effort = model.efforts.find((item) => item.value === chosen)
      || model.efforts.find((item) => item.value === model.defaultEffort);
    const auth = model.provider === 'openai' && stored.openaiAuth === 'chatgpt' ? 'chatgpt' : 'apikey';
    const apiKey = auth === 'apikey' ? (model.provider === 'anthropic' ? stored.anthropicKey : stored.apiKey) || '' : '';
    const ready = auth === 'chatgpt' ? Boolean(stored.chatgptAuth?.refreshToken) : Boolean(apiKey);
    const via = auth === 'chatgpt' ? ' · ChatGPT-Abo' : '';
    return {
      model, effort: effort.value, apiKey, auth, ready,
      label: `${model.label} · Aufwand ${effort.label}${via}`
    };
  }

  globalThis.RS = { MODELS, EFFORTS, STORAGE_DEFAULTS, resolve };
})();
