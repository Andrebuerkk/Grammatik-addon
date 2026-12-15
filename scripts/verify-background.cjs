const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

async function main() {
  const calls = { sends: [], css: [], scripts: [] };
  let clickListener;
  let connectListener;
  let sendAttempt = 0;
  let stored = { apiKey: '' };
  const fetchCalls = [];
  const chrome = {
    runtime: {
      onInstalled: { addListener: () => {} },
      onStartup: { addListener: () => {} },
      onConnect: { addListener: (listener) => { connectListener = listener; } },
      onMessage: { addListener: () => {} },
      getManifest: () => ({ version: '1.5.0' })
    },
    alarms: {
      create: () => {},
      onAlarm: { addListener: () => {} }
    },
    contextMenus: {
      removeAll: async () => {},
      create: () => {},
      onClicked: { addListener: (listener) => { clickListener = listener; } }
    },
    tabs: {
      onUpdated: { addListener: () => {} },
      onRemoved: { addListener: () => {} },
      sendMessage: async (tabId, message, options) => {
        calls.sends.push({ tabId, message, options });
        sendAttempt += 1;
        if (sendAttempt === 1) throw new Error('Receiving end does not exist');
      }
    },
    scripting: {
      insertCSS: async (details) => calls.css.push(details),
      executeScript: async (details) => calls.scripts.push(details)
    },
    action: {
      setBadgeBackgroundColor: async () => {},
      setBadgeText: async () => {}
    },
    storage: {
      local: {
        get: async (defaults) => ({ ...defaults, ...stored }),
        set: async (changes) => { stored = { ...stored, ...changes }; }
      }
    }
  };

  const source = fs.readFileSync(path.resolve(__dirname, '..', 'background.js'), 'utf8');
  let releaseStatus = 200;
  const fakeFetch = async (url, options) => {
    if (url.includes('api.github.com/repos/')) {
      if (releaseStatus !== 200) return new Response('{}', { status: releaseStatus });
      return new Response(JSON.stringify({
        tag_name: 'v1.6.0',
        html_url: 'https://github.com/Andrebuerkk/Grammatik-addon/releases/tag/v1.6.0',
        assets: []
      }), { status: 200 });
    }
    if (url.includes('raw.githubusercontent.com/')) {
      return new Response(JSON.stringify({ version: '1.5.2' }), { status: 200 });
    }
    if (url.includes('/oauth/token')) {
      fetchCalls.push({ url, body: options.body, headers: options.headers });
      return new Response(JSON.stringify({
        access_token: 'fresh-token',
        refresh_token: 'fresh-refresh',
        expires_in: 3600,
        scope: 'openid chatgpt.tokens.use.direct'
      }), { status: 200 });
    }
    const parsed = JSON.parse(options.body);
    fetchCalls.push({ url, body: parsed, headers: options.headers });
    if (options.headers?.Authorization === 'Bearer stale-token') {
      return new Response(JSON.stringify({ error: { message: 'Expired token' } }), { status: 401 });
    }
    if (parsed.stream) {
      const sse = [
        'data: {"type":"response.output_text.delta","delta":"Das ist "}\n\n',
        'data: {"type":"response.output_text.delta","delta":"ein Test."}\n\n',
        'data: {"type":"response.completed"}\n\n'
      ].join('');
      return new Response(sse, { status: 200, headers: { 'Content-Type': 'text/event-stream' } });
    }
    const body = url.includes('anthropic')
      ? { stop_reason: 'end_turn', content: [{ type: 'thinking', thinking: '' }, { type: 'text', text: 'Das ist ein Test.' }] }
      : url.includes('opencode.ai')
        ? { choices: [{ finish_reason: 'stop', message: { content: 'Das ist ein Test.' } }] }
        : { status: 'completed', output_text: 'Das ist ein Test.' };
    return new Response(JSON.stringify(body), { status: 200 });
  };
  const sandbox = { chrome, fetch: fakeFetch, console, setTimeout, Response, TextDecoder, URLSearchParams };
  sandbox.importScripts = (...files) => files.forEach((file) => vm.runInContext(fs.readFileSync(path.resolve(__dirname, '..', file), 'utf8'), sandbox));
  vm.createContext(sandbox);
  vm.runInContext(source, sandbox);
  clickListener({ selectionText: 'Tesst', menuItemId: 'rs-correct', frameId: 7 }, { id: 42 });
  await new Promise((resolve) => setTimeout(resolve, 20));

  if (calls.sends.length !== 2) throw new Error(`Expected two delivery attempts, got ${calls.sends.length}.`);
  if (calls.sends.some((call) => call.options.frameId !== 7)) throw new Error('Message was not delivered to the selected frame.');
  if (calls.css[0]?.target?.frameIds?.[0] !== 7) throw new Error('CSS was not injected into the selected frame.');
  if (calls.scripts[0]?.target?.frameIds?.[0] !== 7) throw new Error('Content script was not injected into the selected frame.');

  const breaks = sandbox.protectLineBreaks('Zeile 1\nZeile 2').breaks;
  if (sandbox.restoreLineBreaks('Zeile 1[[ RS_BREAK_0 ]]Zeile 2', breaks) !== 'Zeile 1\nZeile 2') {
    throw new Error('Tolerant placeholder restoration failed.');
  }
  if (sandbox.restoreLineBreaks('Zeile 1\nZeile 2', breaks) !== 'Zeile 1\nZeile 2') {
    throw new Error('Raw line-break fallback failed.');
  }

  let requestListener;
  const replies = [];
  connectListener({
    name: 'rs-correction',
    onDisconnect: { addListener: () => {} },
    onMessage: { addListener: (listener) => { requestListener = listener; } },
    postMessage: (message) => replies.push(message)
  });
  requestListener({ type: 'RS_REQUEST', requestId: 'test-1', text: 'Tesst', mode: 'correct' });
  await new Promise((resolve) => setTimeout(resolve, 20));
  if (replies[0]?.requestId !== 'test-1' || replies[0]?.ok !== false || !replies[0]?.error) {
    throw new Error('Long-lived correction port did not return the API error.');
  }
  const ask = async (text, mode = 'correct') => {
    const before = replies.length;
    requestListener({ type: 'RS_REQUEST', requestId: `req-${before}`, text, mode });
    await new Promise((resolve) => setTimeout(resolve, 20));
    return replies[before];
  };

  stored = { apiKey: 'sk-openai', model: 'gpt-6-luna', efforts: { 'gpt-6-luna': 'medium' } };
  const openai = await ask('Tesst');
  const openaiCall = fetchCalls.at(-1);
  if (!openai?.ok || openaiCall.url !== 'https://api.openai.com/v1/responses'
    || openaiCall.body.model !== 'gpt-6-luna' || openaiCall.body.reasoning.effort !== 'medium') {
    throw new Error(`OpenAI request is wrong: ${JSON.stringify({ openai, openaiCall })}`);
  }

  const rewrite = await ask('Do you ship to Switzerland?', 'rewrite');
  const rewriteCall = fetchCalls.at(-1);
  if (!rewrite?.ok || !rewriteCall.body.instructions.includes('Humanizer')
    || !rewriteCall.body.instructions.includes('NEVER answer questions')
    || !rewriteCall.body.input.startsWith('<text>\nDo you ship to Switzerland?')) {
    throw new Error(`Humanizer rewrite prompt or wrapper failed: ${JSON.stringify(rewriteCall)}`);
  }
  if (sandbox.unwrapModelOutput('<text>\nHello world.\n</text>') !== 'Hello world.') {
    throw new Error('unwrapModelOutput failed to strip <text> tags.');
  }

  stored = { apiKey: 'sk-openai', model: 'gpt-5-nano' };
  const nano = await ask('Tesst');
  const nanoCall = fetchCalls.at(-1);
  if (!nano?.ok || nanoCall.body.model !== 'gpt-5-nano' || nanoCall.body.reasoning.effort !== 'none') {
    throw new Error(`OpenAI nano request is wrong: ${JSON.stringify({ nano, nanoCall })}`);
  }

  stored = { anthropicKey: 'sk-ant-test', model: 'claude-haiku-5-5', efforts: { 'claude-haiku-5-5': 'high' } };
  const claude = await ask('Tesst');
  const claudeCall = fetchCalls.at(-1);
  if (!claude?.ok || claude.text !== 'Das ist ein Test.' || claudeCall.url !== 'https://api.anthropic.com/v1/messages'
    || claudeCall.body.model !== 'claude-haiku-5-5' || claudeCall.body.output_config.effort !== 'high'
    || claudeCall.headers['x-api-key'] !== 'sk-ant-test') {
    throw new Error(`Anthropic request is wrong: ${JSON.stringify({ claude, claudeCall })}`);
  }

  stored = { opencodeKey: 'oc-test-key', model: 'deepseek-v4.1-flash-free' };
  const opencode = await ask('Tesst');
  const opencodeCall = fetchCalls.at(-1);
  if (!opencode?.ok || opencode.text !== 'Das ist ein Test.'
    || opencodeCall.url !== 'https://opencode.ai/zen/v1/chat/completions'
    || opencodeCall.body.model !== 'deepseek-v4.1-flash-free'
    || opencodeCall.headers.Authorization !== 'Bearer oc-test-key') {
    throw new Error(`OpenCode request is wrong: ${JSON.stringify({ opencode, opencodeCall })}`);
  }

  stored = { apiKey: 'sk-openai', model: 'claude-haiku-5-5' };
  const missing = await ask('Tesst');
  if (missing?.ok || !missing.error.includes('Anthropic')) throw new Error('Missing Anthropic key was not reported.');

  stored = {
    model: 'gpt-6-luna',
    openaiAuth: 'chatgpt',
    chatgptAuth: {
      clientId: 'client-1',
      accessToken: 'stale-token',
      refreshToken: 'old-refresh',
      expiresAt: Date.now() + 300000,
      scopes: ['chatgpt.tokens.use.direct']
    }
  };
  const chatgpt = await ask('Tesst');
  if (!chatgpt?.ok || chatgpt.text !== 'Das ist ein Test.') {
    throw new Error(`ChatGPT 401 refresh-and-retry failed: ${JSON.stringify(chatgpt)}`);
  }
  if (stored.chatgptAuth.accessToken !== 'fresh-token') {
    throw new Error('ChatGPT access token was not refreshed after 401.');
  }

  const { compareSemver, checkForUpdates } = sandbox.RS.updater;
  if (!(compareSemver('1.10.0', '1.9.0') > 0) || compareSemver('v1.5.0', '1.5.0') !== 0) {
    throw new Error('SemVer comparison failed.');
  }
  const relUpdate = await checkForUpdates({ force: true });
  if (!relUpdate.updateAvailable || relUpdate.latestVersion !== '1.6.0' || relUpdate.source !== 'release') {
    throw new Error(`Release update check failed: ${JSON.stringify(relUpdate)}`);
  }
  releaseStatus = 404;
  const branchUpdate = await checkForUpdates({ force: true });
  if (!branchUpdate.updateAvailable || branchUpdate.latestVersion !== '1.5.2' || branchUpdate.source !== 'branch') {
    throw new Error(`Branch fallback update check failed: ${JSON.stringify(branchUpdate)}`);
  }

  releaseStatus = 403;
  const rateLimitedUpdate = await checkForUpdates({ force: true });
  if (!rateLimitedUpdate.updateAvailable || rateLimitedUpdate.latestVersion !== '1.5.2' || rateLimitedUpdate.source !== 'branch') {
    throw new Error(`403 fallback update check failed: ${JSON.stringify(rateLimitedUpdate)}`);
  }

  console.log('Background frame delivery, reinjection, updater and correction-port verification passed.');
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
