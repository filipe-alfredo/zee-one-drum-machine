import assert from 'node:assert/strict';
import test from 'node:test';
import { readFile } from 'node:fs/promises';

import { DONATION_CONFIG } from '../src/config/donation.js';
import { buildQrMatrix, buildQrSvgMarkup } from '../src/ui/qr-code.js';
import { copyText } from '../src/utils/clipboard.js';

function fakeDocument({ copyResult = true } = {}) {
  const state = { appended: [], selects: 0, commands: [] };
  const documentRef = {
    body: {
      appendChild(node) {
        state.appended.push(node);
      },
    },
    createElement(tagName) {
      return {
        tagName,
        style: {},
        value: '',
        attributes: {},
        setAttribute(name, value) {
          this.attributes[name] = value;
        },
        select() {
          state.selects++;
        },
        remove() {
          this.removed = true;
        },
      };
    },
    execCommand(command) {
      state.commands.push(command);
      return copyResult;
    },
  };
  return { documentRef, state };
}

test('DONATION_CONFIG exposes only the three editable endpoints and keys', () => {
  assert.deepEqual(Object.keys(DONATION_CONFIG).sort(), [
    'bitcoinAddress',
    'kofiUrl',
    'pixKey',
  ]);
  for (const value of Object.values(DONATION_CONFIG)) {
    assert.equal(typeof value, 'string');
    assert.ok(value.length > 0);
  }
  assert.match(DONATION_CONFIG.bitcoinAddress, /^bc1/);
  assert.equal(DONATION_CONFIG.kofiUrl, 'https://ko-fi.com/zeeone');
  assert.equal(DONATION_CONFIG.pixKey, 'ccac96ea-136e-40b5-8fa1-7b50e9c03af2');
  assert.equal(DONATION_CONFIG.bitcoinAddress, 'bc1qp59ulpsjz73tv05sg09lw34m4rvkg9fkpfv8mt');
});

test('QR matrix is deterministic, square and includes finder patterns', () => {
  const matrix = buildQrMatrix('HELLO WORLD');
  assert.equal(matrix.length, 21);
  assert.ok(matrix.every(row => row.length === 21));
  assert.ok(matrix[0].slice(0, 7).every(Boolean));
  assert.ok(matrix[6].slice(0, 7).every(Boolean));
  assert.deepEqual(buildQrMatrix('HELLO WORLD'), matrix);

  const larger = buildQrMatrix('a'.repeat(200));
  assert.ok(larger.length > matrix.length);
  assert.ok(larger.every(row => row.length === larger.length));
});

test('QR SVG keeps a white quiet zone and uses crisp square modules', () => {
  const svg = buildQrSvgMarkup('bc1qtestaddress', { label: 'Bitcoin QR code' });
  assert.match(svg, /^<svg xmlns="http:\/\/www\.w3\.org\/2000\/svg"/);
  assert.match(svg, /viewBox="0 0 29 29"/);
  assert.match(svg, /shape-rendering="crispEdges"/);
  assert.match(svg, /<rect[^>]*fill="#ffffff"\/>/);
  assert.match(svg, /<path[^>]*fill="#161618"\/>/);
  assert.match(svg, /aria-label="Bitcoin QR code"/);
  assert.doesNotMatch(svg, /<script|href=/);
});

test('copyText prefers navigator.clipboard.writeText', async () => {
  let received = null;
  const { documentRef, state } = fakeDocument();
  const ok = await copyText('pix-copy-value', {
    navigator: { clipboard: { writeText: async value => { received = value; } } },
    document: documentRef,
  });

  assert.equal(ok, true);
  assert.equal(received, 'pix-copy-value');
  assert.equal(state.appended.length, 0);
  assert.equal(state.commands.length, 0);
});

test('copyText falls back to execCommand when the Clipboard API rejects', async () => {
  const { documentRef, state } = fakeDocument();
  const ok = await copyText('bc1address', {
    navigator: { clipboard: { writeText: async () => { throw new Error('blocked'); } } },
    document: documentRef,
  });

  assert.equal(ok, true);
  assert.equal(state.appended.length, 1);
  assert.equal(state.appended[0].value, 'bc1address');
  assert.equal(state.appended[0].removed, true);
  assert.equal(state.selects, 1);
  assert.deepEqual(state.commands, ['copy']);
});

test('copyText returns false instead of throwing when every path fails', async () => {
  const { documentRef } = fakeDocument({ copyResult: false });
  const ok = await copyText('value', {
    navigator: { clipboard: { writeText: async () => { throw new Error('blocked'); } } },
    document: documentRef,
  });

  assert.equal(ok, false);
  const withoutDocument = await copyText('value', {
    navigator: {},
    document: null,
  });
  assert.equal(withoutDocument, false);
});

test('donation markup exposes one accessible dialog with exactly three tabs', async () => {
  const html = await readFile(new URL('../index.html', import.meta.url), 'utf8');

  const toolbar = html.match(/<section class="main-toolbar">([\s\S]*?)<\/section>/)?.[1] || '';
  const topBar = html.match(/<div class="top-right-group">([\s\S]*?)<\/header>/)?.[1] || '';
  assert.match(toolbar, /class="tb-btn tb-btn--donation" id="btnDonation"/);
  assert.match(toolbar, /<span class="donation-icon" aria-hidden="true">🍺<\/span>/);
  assert.match(toolbar, /<span>Pay me a beer<\/span>/);
  assert.doesNotMatch(topBar, /btnDonation/);
  assert.match(html, /id="donationModal"[^>]*role="dialog"[^>]*aria-modal="true"/);
  assert.match(html, /id="donationTabKofi"/);
  assert.match(html, /id="donationTabPix"/);
  assert.match(html, /id="donationTabBitcoin"/);
  assert.ok(html.includes('<span class="donation-tab-icon" aria-hidden="true">🌐</span>'));
  assert.ok(html.includes('<span class="donation-tab-icon" aria-hidden="true">🇧🇷</span>'));
  assert.ok(html.includes('<span class="donation-tab-icon donation-tab-icon--btc" aria-hidden="true">₿</span>'));
  for (const label of ['Ko-fi', 'Pix', 'Bitcoin']) {
    assert.ok(html.includes(`<span class="donation-tab-label">${label}</span>`));
  }
  assert.match(html, /<iframe[^>]*id="donationKofiFrame"[^>]*title="Apoio via Ko-fi"/);
  assert.doesNotMatch(html, /donationKofiLink/);
  assert.match(html, /id="donationPixQr"/);
  assert.match(html, /id="donationBitcoinQr"/);
  assert.doesNotMatch(html, /Lightning/i);

  const tabCount = (html.match(/id="donationTab[A-Za-z]+"/g) || []).length;
  assert.equal(tabCount, 3);
});

test('donation beer emoji clinks every 10s with a reduced-motion opt-out', async () => {
  const css = await readFile(new URL('../styles/donation.css', import.meta.url), 'utf8');

  assert.match(css, /@keyframes donation-beer-toast/);
  assert.match(css, /animation:\s*donation-beer-toast\s+10s\s+ease-in-out\s+infinite/);
  assert.match(css, /@media\s*\(prefers-reduced-motion:\s*reduce\)[\s\S]*?animation:\s*none/);
});

test('Ko-fi tab embeds the widget URL built from DONATION_CONFIG', async () => {
  const dialog = await readFile(new URL('../src/ui/donation-dialog.js', import.meta.url), 'utf8');

  assert.match(dialog, /new URL\(this\.config\.kofiUrl\)/);
  assert.match(dialog, /searchParams\.set\(key, value\)/);
  for (const param of ['hidefeed', 'widget', 'embed', 'preview']) {
    assert.ok(dialog.includes(`${param}: 'true'`));
  }
});

test('app wires the top-bar support button to the donation dialog only', async () => {
  const app = await readFile(new URL('../src/app.js', import.meta.url), 'utf8');
  const controls = await readFile(new URL('../src/ui/controls.js', import.meta.url), 'utf8');

  assert.match(app, /import \{ DonationDialog \} from '\.\/ui\/donation-dialog\.js'/);
  assert.match(app, /new DonationDialog\(\)/);
  assert.match(app, /onOpenDonation: \(\) => this\.donationDialog\.open\(\)/);
  assert.match(controls, /getElementById\('btnDonation'\)/);
  assert.match(controls, /this\.onOpenDonation\(\)/);
});
