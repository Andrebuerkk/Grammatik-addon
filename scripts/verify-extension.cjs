const { chromium } = require(process.env.PLAYWRIGHT_MODULE);
const http = require('node:http');
const path = require('node:path');
const os = require('node:os');
const fs = require('node:fs');

async function main() {
  const root = path.resolve(__dirname, '..');
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'rechtschreibung-extension-'));
  const server = http.createServer((_request, response) => {
    response.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    response.end('<textarea id="editor" style="width:560px;height:180px;font:16px/1.5 sans-serif;padding:16px">Dise Zeile ist falsch.\nDise auch.</textarea><div id="freshdesk" contenteditable="true" role="textbox" aria-multiline="true"><div>Hallo Team</div><div><br></div><div>Dise Nachricht ist noch falsch.</div><div><br></div><div>Freundliche Grüsse</div><div>Alex</div></div>');
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = server.address().port;

  const context = await chromium.launchPersistentContext(profile, {
    channel: 'chromium',
    headless: true,
    args: [`--disable-extensions-except=${root}`, `--load-extension=${root}`]
  });

  try {
    let workers = context.serviceWorkers();
    if (!workers.length) workers = [await context.waitForEvent('serviceworker', { timeout: 10000 })];
    const worker = workers[0];
    await worker.evaluate(async () => {
      await chrome.storage.local.set({ apiKey: 'sk-test', model: 'gpt-6-luna' });
      globalThis.fetch = async (_url, options) => {
        const input = JSON.parse(options.body).input;
        const outputText = input.includes('Hallo Team')
          ? 'Hallo Team[[RS_BREAK_0]][[RS_BREAK_1]]Diese Nachricht ist jetzt korrekt.[[RS_BREAK_2]][[RS_BREAK_3]]Freundliche Grüsse[[RS_BREAK_4]]Alex'
          : 'Diese Zeile ist korrekt.[[RS_BREAK_0]]Diese ebenfalls.';
        return new Response(JSON.stringify({ output_text: outputText }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' }
        });
      };
    });

    const page = await context.newPage();
    await page.goto(`http://127.0.0.1:${port}`);
    await page.waitForSelector('#rs-feedback-layer', { state: 'attached' });
    await page.locator('#editor').selectText();
    await page.locator('#editor').dispatchEvent('contextmenu');
    const tabId = await worker.evaluate(async () => {
      const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
      return tab.id;
    });
    await worker.evaluate(({ tabId }) => chrome.tabs.sendMessage(tabId, {
      type: 'RS_START', mode: 'correct', selectedText: 'Dise Zeile ist falsch.\nDise auch.'
    }), { tabId });

    await page.waitForTimeout(100);
    const started = await page.evaluate(() => ({
      highlights: document.querySelectorAll('.rs-highlight').length,
      toast: document.querySelector('.rs-toast')?.textContent || '',
      value: document.querySelector('#editor').value
    }));
    if (!started.highlights) throw new Error(`Real extension animation did not start: ${JSON.stringify(started)}`);
    await page.waitForFunction(() => document.querySelector('#editor').value.startsWith('Diese Zeile'));
    const corrected = await page.locator('#editor').inputValue();
    if (corrected !== 'Diese Zeile ist korrekt.\nDiese ebenfalls.') throw new Error('Real extension replacement failed.');
    await page.locator('#editor').press('Control+z');
    const restored = await page.locator('#editor').inputValue();
    if (restored !== 'Dise Zeile ist falsch.\nDise auch.') throw new Error('Real extension undo failed.');

    await page.locator('#freshdesk').focus();
    await page.evaluate(() => getSelection().removeAllRanges());
    await worker.evaluate(({ tabId }) => chrome.tabs.sendMessage(tabId, {
      type: 'RS_START',
      mode: 'correct',
      selectedText: 'Hallo Team\n\nDise Nachricht ist noch falsch.\n\nFreundliche Grüsse\nAlex'
    }), { tabId });
    await page.waitForFunction(() => document.querySelector('#freshdesk').innerText.includes('jetzt korrekt'));
    const freshdeskText = (await page.locator('#freshdesk').innerText()).replace(/\r\n?/g, '\n');
    if (freshdeskText !== 'Hallo Team\n\nDiese Nachricht ist jetzt korrekt.\n\nFreundliche Grüsse\nAlex') {
      throw new Error(`Real Freshdesk-style recovery failed: ${JSON.stringify(freshdeskText)}`);
    }
    console.log('Real unpacked-extension verification passed.');
  } finally {
    await context.close();
    await new Promise((resolve) => server.close(resolve));
    fs.rmSync(profile, { recursive: true, force: true });
  }
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
