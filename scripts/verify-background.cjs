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
      onConnect: { addListener: (listener) => { connectListener = listener; } },
      onMessage: { addListener: () => {} }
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
    storage: { local: { get: async () => stored } }
  };

  const source = fs.readFileSync(path.resolve(__dirname, '..', 'background.js'), 'utf8');
  const fakeFetch = async (url, options) => {
    fetchCalls.push({ url, body: JSON.parse(options.body), headers: options.headers });
    const body = url.includes('anthropic')
      ? { stop_reason: 'end_turn', content: [{ type: 'thinking', thinking: '' }, { type: 'text', text: 'Das ist ein Test.' }] }
      : { status: 'completed', output_text: 'Das ist ein Test.' };
    return new Response(JSON.stringify(body), { status: 200 });
  };
  const sandbox = { chrome, fetch: fakeFetch, console, setTimeout, Response };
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
  const ask = async (text) => {
    const before = replies.length;
    requestListener({ type: 'RS_REQUEST', requestId: `req-${before}`, text, mode: 'correct' });
    await new Promise((resolve) => setTimeout(resolve, 20));
    return replies[before];
  };

  stored = { apiKey: 'sk-openai', model: 'gpt-5.6-luna', efforts: { 'gpt-5.6-luna': 'medium' } };
  const openai = await ask('Tesst');
  const openaiCall = fetchCalls.at(-1);
  if (!openai?.ok || openaiCall.url !== 'https://api.openai.com/v1/responses'
    || openaiCall.body.model !== 'gpt-5.6-luna' || openaiCall.body.reasoning.effort !== 'medium') {
    throw new Error(`OpenAI request is wrong: ${JSON.stringify({ openai, openaiCall })}`);
  }

  stored = { anthropicKey: 'sk-ant-test', model: 'claude-haiku-5-5', efforts: { 'claude-haiku-5-5': 'high' } };
  const claude = await ask('Tesst');
  const claudeCall = fetchCalls.at(-1);
  if (!claude?.ok || claude.text !== 'Das ist ein Test.' || claudeCall.url !== 'https://api.anthropic.com/v1/messages'
    || claudeCall.body.model !== 'claude-haiku-5-5' || claudeCall.body.output_config.effort !== 'high'
    || claudeCall.headers['x-api-key'] !== 'sk-ant-test') {
    throw new Error(`Anthropic request is wrong: ${JSON.stringify({ claude, claudeCall })}`);
  }

  stored = { apiKey: 'sk-openai', model: 'claude-haiku-5-5' };
  const missing = await ask('Tesst');
  if (missing?.ok || !missing.error.includes('Anthropic')) throw new Error('Missing Anthropic key was not reported.');

  console.log('Background frame delivery, reinjection and correction-port verification passed.');
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
