import assert from 'node:assert/strict';
import test from 'node:test';
import { readFile } from 'node:fs/promises';

import { DONATION_CONFIG, DONATION_FEATURES } from '../src/config/donation.js';
import { buildQrMatrix, buildQrSvgMarkup } from '../src/ui/qr-code.js';
import { copyText } from '../src/utils/clipboard.js';
import { buildPixBrCode, crc16CcittFalse } from '../src/utils/pix-br-code.js';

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

test('Ko-fi is disabled by feature flag until the account is ready', () => {
  assert.deepEqual(Object.keys(DONATION_FEATURES), ['kofiEnabled']);
  assert.equal(DONATION_FEATURES.kofiEnabled, false);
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

test('Pix BR Code reproduces the official Banco Central static example', () => {
  const official = '00020126580014br.gov.bcb.pix0136123e4567-e12b-12d1-a456-426655440000'
    + '5204000053039865802BR5913Fulano de Tal6008BRASILIA62070503***63041D3D';

  assert.equal(crc16CcittFalse('123456789'), '29B1');
  assert.equal(buildPixBrCode('123e4567-e12b-12d1-a456-426655440000', {
    merchantName: 'Fulano de Tal',
    merchantCity: 'BRASILIA',
  }), official);
});

test('Pix BR Code carries the real key with a valid CRC and no amount', () => {
  const brCode = buildPixBrCode(DONATION_CONFIG.pixKey);

  assert.match(brCode, /^00020126580014br\.gov\.bcb\.pix0136ccac96ea-136e-40b5-8fa1-7b50e9c03af2/);
  assert.match(brCode, /5204000053039865802BR5907ZEE ONE6009SAO PAULO62070503\*\*\*6304[0-9A-F]{4}$/);
  assert.equal(crc16CcittFalse(brCode.slice(0, -4)), brCode.slice(-4));
  assert.doesNotMatch(brCode, /54\d{2}/);
  assert.throws(() => buildPixBrCode(''), /Pix key is required/);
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
  assert.match(toolbar, /<svg class="donation-icon" viewBox="0 0 24 24" aria-hidden="true" focusable="false">[\s\S]*?<\/svg>/);
  assert.match(toolbar, /stroke="currentColor"/);
  assert.doesNotMatch(toolbar, /🍺/);
  assert.match(toolbar, /<span>Pay me a beer<\/span>/);
  assert.doesNotMatch(topBar, /btnDonation/);
  assert.match(html, /id="donationModal"[^>]*role="dialog"[^>]*aria-modal="true"/);
  assert.match(html, /id="donationTabKofi"/);
  assert.match(html, /id="donationTabPix"/);
  assert.match(html, /id="donationTabBitcoin"/);
  assert.ok(html.includes('<span class="donation-tab-icon donation-tab-icon--globe" data-icon="globe" aria-hidden="true">'));
  assert.match(html, /<svg viewBox="0 0 28 28"[\s\S]*?fill="#1b78d7"[\s\S]*?<\/svg>/);
  assert.doesNotMatch(html, /🌐/);
  assert.ok(html.includes('<span class="donation-tab-icon donation-tab-icon--flag" data-icon="brazil-flag" aria-hidden="true">'));
  assert.match(html, /<svg viewBox="0 0 28 20"[\s\S]*?fill="#009c3b"[\s\S]*?<\/svg>/);
  assert.doesNotMatch(html, /🇧🇷/);
  assert.ok(html.includes('<span class="donation-tab-icon donation-tab-icon--btc" data-icon="bitcoin" aria-hidden="true">₿</span>'));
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

test('donation beer icon clinks every 10s with a reduced-motion opt-out', async () => {
  const css = await readFile(new URL('../styles/donation.css', import.meta.url), 'utf8');

  assert.match(css, /@keyframes donation-beer-toast/);
  assert.match(css, /animation:\s*donation-beer-toast\s+10s\s+ease-in-out\s+infinite/);
  assert.match(css, /@media\s*\(prefers-reduced-motion:\s*reduce\)[\s\S]*?animation:\s*none/);
});

test('support button uses a self-contained brushed warm gold style with the icon above the label', async () => {
  const css = await readFile(new URL('../styles/donation.css', import.meta.url), 'utf8');
  const buttonBlock = css.match(/\.tb-btn--donation\s*\{([\s\S]*?)\n\s*\}/)?.[1] ?? '';
  const iconBlock = css.match(/\.tb-btn--donation \.donation-icon\s*\{([\s\S]*?)\n\s*\}/)?.[1] ?? '';
  const hoverBlock = css.match(
    /\.tb-btn--donation:hover,\s*\.tb-btn--donation:focus-visible,\s*\.tb-btn--donation:active\s*\{([\s\S]*?)\n\s*\}/
  )?.[1] ?? '';
  const shadowValues = buttonBlock.match(/box-shadow:\s*([\s\S]*?);/)?.[1] ?? '';

  assert.match(buttonBlock, /flex-direction:\s*column/);
  assert.match(buttonBlock, /gap:\s*2px/);
  assert.match(buttonBlock, /padding:\s*8px 12px/);
  assert.match(buttonBlock, /border-radius:\s*6px/);
  assert.match(buttonBlock, /color:\s*#ffe0a0/);
  assert.match(buttonBlock, /background-color:\s*#3a2a12/);
  assert.match(buttonBlock, /linear-gradient\(105deg,\s*rgba\(255, 236, 190, 0\.18\)/);
  assert.match(buttonBlock, /repeating-linear-gradient\(90deg,\s*rgba\(255, 235, 190, 0\.055\) 0 1px/);
  assert.match(buttonBlock, /linear-gradient\(180deg,\s*rgba\(255, 214, 140, 0\.38\)/);
  assert.match(buttonBlock, /border:\s*1px solid #e6a93b/);
  assert.match(buttonBlock, /transition:\s*all 0\.18s ease-in-out/);
  assert.ok(shadowValues.length > 0);
  const shadowParts = shadowValues.replace(/rgba?\([^)]*\)/g, 'COLOR').split(',');
  assert.equal(shadowParts.length, 3);
  assert.ok(shadowParts.every(part => part.trim().startsWith('inset')));

  assert.match(iconBlock, /display:\s*block/);
  assert.match(iconBlock, /width:\s*18px/);
  assert.match(iconBlock, /height:\s*18px/);
  assert.match(iconBlock, /color:\s*#ffe0a0/);

  assert.match(hoverBlock, /color:\s*#1a1004/);
  assert.match(hoverBlock, /background-color:\s*#d99a2b/);
  assert.match(hoverBlock, /background-image:\s*none/);
  assert.match(hoverBlock, /border-color:\s*#ffe0a0/);
  assert.match(hoverBlock, /box-shadow:\s*none/);
  assert.match(hoverBlock, /transform:\s*translateY\(-1px\) scale\(1\.01\)/);
});

test('QR codes keep extra vertical breathing room outside the white square', async () => {
  const css = await readFile(new URL('../styles/donation.css', import.meta.url), 'utf8');

  assert.match(css, /\.donation-qr\s*\{[\s\S]*?margin-top:\s*40px[\s\S]*?margin-bottom:\s*40px/);
});

test('Ko-fi tab embeds the widget URL built from DONATION_CONFIG', async () => {
  const dialog = await readFile(new URL('../src/ui/donation-dialog.js', import.meta.url), 'utf8');

  assert.match(dialog, /new URL\(this\.config\.kofiUrl\)/);
  assert.match(dialog, /searchParams\.set\(key, value\)/);
  for (const param of ['hidefeed', 'widget', 'embed', 'preview']) {
    assert.ok(dialog.includes(`${param}: 'true'`));
  }
});

test('dialog encodes a Pix BR Code in the QR while Copy keeps the raw key', async () => {
  const dialog = await readFile(new URL('../src/ui/donation-dialog.js', import.meta.url), 'utf8');

  assert.match(dialog, /import \{ buildPixBrCode \} from '\.\.\/utils\/pix-br-code\.js'/);
  assert.match(dialog, /buildPixBrCode\(this\.config\.pixKey\)/);
  assert.match(dialog, /this\.renderQr\(this\.pixQr, buildPixBrCode/);
  assert.match(dialog, /this\.pixKey\.value = this\.config\.pixKey/);
});

test('dialog hides the Ko-fi tab when its feature flag is off', async () => {
  const dialog = await readFile(new URL('../src/ui/donation-dialog.js', import.meta.url), 'utf8');

  assert.match(dialog, /DONATION_FEATURES/);
  assert.match(dialog, /features\.kofiEnabled/);
  assert.match(dialog, /this\.enabledTabs/);
  assert.match(dialog, /tabElement\.hidden = !enabled/);
  assert.match(dialog, /setActiveTab\(this\.defaultTabId\)/);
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
