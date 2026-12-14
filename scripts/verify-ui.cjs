const { chromium } = require(process.env.PLAYWRIGHT_MODULE);
const { pathToFileURL } = require('node:url');
const path = require('node:path');
const fs = require('node:fs');

async function main() {
  const root = path.resolve(__dirname, '..');
  const output = path.join(root, 'output', 'playwright');
  fs.mkdirSync(output, { recursive: true });
  const browser = await chromium.launch({ headless: true });

  const popup = await browser.newPage({ viewport: { width: 360, height: 560 } });
  await installChromeMock(popup);
  await popup.goto(pathToFileURL(path.join(root, 'popup.html')).href);
  await popup.screenshot({ path: path.join(output, 'popup.png'), fullPage: true });
  assertNoOverflow(await popup.evaluate(measurePage), 'Popup');

  for (const width of [375, 900]) {
    const page = await browser.newPage({ viewport: { width, height: 900 } });
    await installChromeMock(page);
    await page.goto(pathToFileURL(path.join(root, 'options.html')).href);
    await page.screenshot({ path: path.join(output, `options-${width}.png`), fullPage: true });
    assertNoOverflow(await page.evaluate(measurePage), `Options ${width}px`);
    await page.close();
  }

  const editor = await browser.newPage({ viewport: { width: 800, height: 560 } });
  await editor.evaluate(() => {
    globalThis.__rsListeners = [];
    globalThis.__rsClipboard = '';
    globalThis.__rsLastRequestText = '';
    const correctionFor = async (text) => {
      globalThis.__rsLastRequestText = text;
      await new Promise((resolve) => setTimeout(resolve, 180));
      if (text.includes('Hallo Team')) return 'Hallo Team\n\nDiese Nachricht ist jetzt korrekt.\n\nFreundliche Grüsse\nAndre';
      if (text.includes('Hoi Lukas')) return 'Hoi Lukas\n\nLieben Dank, die Mailflut ist seit 15.40 Uhr zu Ende.\n\nViele Grüsse\nMatthias';
      if (text.includes('Seitentext')) return 'Korrigierter Seitentext.';
      if (text.includes('Editor')) return 'Dieser Editor ist korrekt.';
      return 'Diese Zeile ist korrekt.\nDiese ebenfalls.';
    };
    globalThis.chrome = {
      runtime: {
        onMessage: { addListener: (listener) => globalThis.__rsListeners.push(listener) },
        connect: () => {
          const messageListeners = [];
          const disconnectListeners = [];
          let disconnected = false;
          return {
            onMessage: { addListener: (listener) => messageListeners.push(listener) },
            onDisconnect: { addListener: (listener) => disconnectListeners.push(listener) },
            postMessage: async ({ requestId, text }) => {
              const corrected = await correctionFor(text);
              if (!disconnected) messageListeners.forEach((listener) => listener({
                type: 'RS_RESULT', requestId, ok: true, text: corrected
              }));
            },
            disconnect: () => {
              disconnected = true;
              disconnectListeners.forEach((listener) => listener());
            }
          };
        }
      }
    };
    Object.defineProperty(navigator, 'clipboard', { value: { writeText: async (text) => { globalThis.__rsClipboard = text; } } });
  });
  await editor.setContent('<textarea id="editor" style="width:520px;height:150px;font:16px/1.5 sans-serif;padding:16px">Dise Zeile ist falsch.\nDise auch.</textarea><div id="rich" contenteditable="true" style="margin-top:20px;font:16px/1.5 sans-serif">Diser Editor ist falsch.</div><div id="mail" contenteditable="true" role="textbox" aria-multiline="true"><div>Hoi Lukas</div><div><br></div><div>Lieben Dank die Mailflut ist seit 15.40 Uhr zu Ende</div><div><br></div><div>Viele Grüsse</div><div>Matthias</div></div><p id="readonly">Diser Seitentext ist falsch.</p>');
  await editor.evaluate(() => document.body.insertAdjacentHTML('beforeend', '<div id="freshdesk" contenteditable="true" role="textbox" aria-multiline="true"><div>Hallo Team</div><div><br></div><div>Dise Nachricht ist noch falsch.</div><div><br></div><div>Freundliche Grüsse</div><div>Andre</div></div>'));
  await editor.addStyleTag({ path: path.join(root, 'content.css') });
  await editor.addScriptTag({ path: path.join(root, 'content.js') });
  await editor.addScriptTag({ path: path.join(root, 'content.js') });
  if (await editor.evaluate(() => globalThis.__rsListeners.length) !== 1) throw new Error('Content script is not idempotent.');
  const originalMailHtml = await editor.locator('#mail').evaluate((element) => element.innerHTML);
  await editor.evaluate(() => {
    const field = document.querySelector('#editor');
    field.focus();
    field.select();
    field.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true }));
    field.setSelectionRange(0, 0);
    globalThis.__rsListeners[0]({ type: 'RS_START', mode: 'correct', selectedText: field.value });
  });
  await editor.waitForTimeout(80);
  const animation = await editor.evaluate(() => ({
    highlights: document.querySelectorAll('.rs-highlight').length,
    scanAnimation: getComputedStyle(document.querySelector('.rs-highlight'), '::after').animationIterationCount,
    toast: document.querySelector('.rs-toast')?.textContent
  }));
  if (!animation.highlights || animation.scanAnimation !== 'infinite' || !animation.toast?.includes('geprüft')) {
    throw new Error(`Correction animation not active: ${JSON.stringify(animation)}`);
  }
  await editor.waitForTimeout(600);
  const corrected = await editor.locator('#editor').inputValue();
  if (corrected !== 'Diese Zeile ist korrekt.\nDiese ebenfalls.') throw new Error('Textarea replacement failed.');
  await editor.locator('#editor').press('Control+z');
  const restored = await editor.locator('#editor').inputValue();
  if (restored !== 'Dise Zeile ist falsch.\nDise auch.') throw new Error('Textarea undo failed.');

  await editor.evaluate(() => {
    const rich = document.querySelector('#rich');
    const range = document.createRange();
    range.selectNodeContents(rich);
    const selection = getSelection();
    selection.removeAllRanges();
    selection.addRange(range);
    rich.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true }));
    selection.removeAllRanges();
    globalThis.__rsListeners[0]({ type: 'RS_START', mode: 'correct', selectedText: 'Diser Editor ist falsch.' });
  });
  await editor.waitForTimeout(750);
  if (await editor.locator('#rich').innerText() !== 'Dieser Editor ist korrekt.') throw new Error('Contenteditable replacement failed.');
  await editor.locator('#rich').press('Control+z');
  if (await editor.locator('#rich').innerText() !== 'Diser Editor ist falsch.') throw new Error('Contenteditable undo failed.');

  await editor.evaluate(() => {
    const mail = document.querySelector('#mail');
    const range = document.createRange();
    range.selectNodeContents(mail);
    const selection = getSelection();
    selection.removeAllRanges();
    selection.addRange(range);
    document.dispatchEvent(new Event('selectionchange'));
    selection.removeAllRanges();
    globalThis.__rsListeners[0]({
      type: 'RS_START',
      mode: 'correct',
      selectedText: 'Hoi Lukas\n\nLieben Dank die Mailflut ist seit 15.40 Uhr zu Ende\n\nViele Grüsse\nMatthias'
    });
  });
  await editor.waitForTimeout(750);
  const mailText = (await editor.locator('#mail').innerText()).replace(/\r\n?/g, '\n');
  if (mailText !== 'Hoi Lukas\n\nLieben Dank, die Mailflut ist seit 15.40 Uhr zu Ende.\n\nViele Grüsse\nMatthias') {
    throw new Error(`Multiline mail replacement failed: ${JSON.stringify(mailText)}`);
  }
  const mailRequest = await editor.evaluate(() => globalThis.__rsLastRequestText);
  if (mailRequest !== 'Hoi Lukas\n\nLieben Dank die Mailflut ist seit 15.40 Uhr zu Ende\n\nViele Grüsse\nMatthias') {
    throw new Error(`Multiline API input lost line breaks: ${JSON.stringify(mailRequest)}`);
  }
  await editor.locator('#mail').press('Control+z');
  const restoredMailHtml = await editor.locator('#mail').evaluate((element) => element.innerHTML);
  if (restoredMailHtml !== originalMailHtml) {
    throw new Error(`Multiline mail undo failed: ${JSON.stringify(restoredMailHtml)}`);
  }

  await editor.evaluate(() => {
    const freshdesk = document.querySelector('#freshdesk');
    freshdesk.focus();
    getSelection().removeAllRanges();
    globalThis.__rsListeners[0]({
      type: 'RS_START',
      mode: 'correct',
      selectedText: 'Hallo Team\n\nDise Nachricht ist noch falsch.\n\nFreundliche Grüsse\nAndre'
    });
  });
  await editor.waitForTimeout(80);
  if (!await editor.locator('.rs-highlight').count()) {
    throw new Error('Recovered Freshdesk selection has no correction animation.');
  }
  await editor.waitForTimeout(670);
  const freshdeskText = (await editor.locator('#freshdesk').innerText()).replace(/\r\n?/g, '\n');
  if (freshdeskText !== 'Hallo Team\n\nDiese Nachricht ist jetzt korrekt.\n\nFreundliche Grüsse\nAndre') {
    throw new Error(`Lost Freshdesk selection was not recovered: ${JSON.stringify(freshdeskText)}`);
  }

  await editor.evaluate(() => {
    const readonly = document.querySelector('#readonly');
    const range = document.createRange();
    range.selectNodeContents(readonly);
    const selection = getSelection();
    selection.removeAllRanges();
    selection.addRange(range);
    readonly.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true }));
    selection.removeAllRanges();
    globalThis.__rsListeners[0]({ type: 'RS_START', mode: 'correct', selectedText: 'Diser Seitentext ist falsch.' });
  });
  await editor.waitForTimeout(750);
  const copied = await editor.evaluate(() => globalThis.__rsClipboard);
  if (copied !== 'Korrigierter Seitentext.') throw new Error('Read-only copy fallback failed.');
  await editor.screenshot({ path: path.join(output, 'correction-flow.png'), fullPage: true });
  await editor.close();

  await browser.close();
  console.log(`UI and correction-flow verification passed. Screenshots: ${output}`);
}

async function installChromeMock(page) {
  await page.addInitScript(() => {
    globalThis.chrome = {
      storage: { local: { get: async (defaults) => ({ ...defaults, apiKey: 'sk-proj-demo' }), set: async () => {} } },
      runtime: { openOptionsPage: () => {}, sendMessage: async () => ({ ok: true, text: 'Das ist ein Test.' }) }
    };
  });
}

function measurePage() {
  return {
    viewport: document.documentElement.clientWidth,
    content: document.documentElement.scrollWidth,
    buttons: [...document.querySelectorAll('button')].map((button) => ({ width: button.offsetWidth, height: button.offsetHeight }))
  };
}

function assertNoOverflow(result, label) {
  if (result.content > result.viewport) throw new Error(`${label} has horizontal overflow: ${result.content}px > ${result.viewport}px`);
  for (const button of result.buttons) {
    if (button.height < 42) throw new Error(`${label} has a button shorter than 42px.`);
  }
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
