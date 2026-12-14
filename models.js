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
      id: 'gpt-6-luna',
      provider: 'openai',
      providerLabel: 'OpenAI',
      label: 'GPT-6 Luna',
      price: '$0.10 / $0.50',
      blurb: 'Neuestes günstiges OpenAI-Modell für schnelle Korrekturen.',
      efforts: pick('none', 'low', 'medium', 'high', 'xhigh'),
      defaultEffort: 'none'
    },
    {
      id: 'gpt-5-nano',
      provider: 'openai',
      providerLabel: 'OpenAI',
      label: 'GPT-5 Nano',
      price: '$0.05 / $0.40',
      blurb: 'Günstigstes OpenAI-Modell mit sehr niedriger Latenz.',
      efforts: pick('none', 'low', 'medium', 'high'),
      defaultEffort: 'none'
    },
    {
      id: 'claude-haiku-5-5',
      provider: 'anthropic',
      providerLabel: 'Anthropic',
      label: 'Claude Haiku 5.5',
      price: '$0.10 / $0.50',
      blurb: 'Neuestes und günstigstes Claude-Modell mit feinem Sprachgefühl.',
      efforts: pick('low', 'medium', 'high', 'xhigh', 'max'),
      defaultEffort: 'low'
    },
    {
      id: 'deepseek-v4.1-flash-free',
      provider: 'opencode',
      providerLabel: 'OpenCode',
      label: 'DeepSeek V4.1 Flash',
      price: 'Gratis',
      blurb: 'Kostenloses Modell über OpenCode Zen (opencode.ai/zen).',
      efforts: [],
      defaultEffort: null
    }
  ];

  const STORAGE_DEFAULTS = {
    apiKey: '',
    anthropicKey: '',
    opencodeKey: '',
    model: MODELS[0].id,
    efforts: {},
    openaiAuth: 'apikey',
    chatgptAuth: null,
    showDiff: true
  };

  const KEY_FIELDS = { openai: 'apiKey', anthropic: 'anthropicKey', opencode: 'opencodeKey' };

  // Wandelt gespeicherte Werte in eine gültige Modell-, Aufwand- und Zugangsauswahl um.
  // auth: 'chatgpt' (Anmeldung mit ChatGPT-Abo, nur OpenAI) oder 'apikey'.
  function resolve(stored = {}) {
    const model = MODELS.find((item) => item.id === stored.model) || MODELS[0];
    const hasEfforts = model.efforts.length > 0;
    const chosen = stored.efforts?.[model.id];
    const effort = hasEfforts
      ? (model.efforts.find((item) => item.value === chosen)
        || model.efforts.find((item) => item.value === model.defaultEffort))
      : null;
    const auth = model.provider === 'openai' && stored.openaiAuth === 'chatgpt' ? 'chatgpt' : 'apikey';
    const apiKey = auth === 'apikey' ? stored[KEY_FIELDS[model.provider]] || '' : '';
    const ready = auth === 'chatgpt' ? Boolean(stored.chatgptAuth?.refreshToken) : Boolean(apiKey);
    const via = auth === 'chatgpt' ? ' · ChatGPT-Abo' : '';
    const effortPart = effort ? ` · Aufwand ${effort.label}` : '';
    return {
      model,
      effort: effort?.value || null,
      apiKey,
      auth,
      ready,
      label: `${model.label}${effortPart}${via}`
    };
  }

  globalThis.RS = { MODELS, EFFORTS, STORAGE_DEFAULTS, resolve };
})();
