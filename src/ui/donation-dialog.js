import { DONATION_CONFIG, DONATION_FEATURES } from '../config/donation.js';
import { copyText } from '../utils/clipboard.js';
import { buildPixBrCode } from '../utils/pix-br-code.js';
import { buildQrSvgMarkup } from './qr-code.js';

const TABS = [
  { id: 'kofi', tabId: 'donationTabKofi', panelId: 'donationPanelKofi' },
  { id: 'pix', tabId: 'donationTabPix', panelId: 'donationPanelPix' },
  { id: 'bitcoin', tabId: 'donationTabBitcoin', panelId: 'donationPanelBitcoin' },
];

export class DonationDialog {
  constructor({ config = DONATION_CONFIG, features = DONATION_FEATURES } = {}) {
    this.config = { ...DONATION_CONFIG, ...config };
    this.features = { ...DONATION_FEATURES, ...features };
    this.enabledTabs = TABS.filter(tab => tab.id !== 'kofi' || this.features.kofiEnabled);
    this.modal = document.getElementById('donationModal');
    this.closeButton = document.getElementById('closeDonationModalBtn');
    this.doneButton = document.getElementById('doneDonationModalBtn');
    this.kofiFrame = document.getElementById('donationKofiFrame');

    this.pixQr = document.getElementById('donationPixQr');
    this.pixKey = document.getElementById('donationPixKey');
    this.pixCopy = document.getElementById('donationPixCopy');
    this.pixFeedback = document.getElementById('donationPixFeedback');

    this.bitcoinQr = document.getElementById('donationBitcoinQr');
    this.bitcoinAddress = document.getElementById('donationBitcoinAddress');
    this.bitcoinCopy = document.getElementById('donationBitcoinCopy');
    this.bitcoinFeedback = document.getElementById('donationBitcoinFeedback');

    this.tabElements = new Map();
    this.panelElements = new Map();
    this.copyTimers = new Map();
    this.previousFocus = null;

    this.applyConfig();
    this.bindEvents();
    this.setActiveTab(this.defaultTabId);
    this.modal.setAttribute('aria-hidden', 'true');
  }

  get defaultTabId() {
    return this.enabledTabs[0]?.id ?? 'pix';
  }

  applyConfig() {
    if (this.features.kofiEnabled) {
      const kofiEmbedUrl = new URL(this.config.kofiUrl);
      if (!kofiEmbedUrl.pathname.endsWith('/')) kofiEmbedUrl.pathname += '/';
      // Keep the widget aligned with the app's dark/orange theme.
      for (const [key, value] of Object.entries({
        hidefeed: 'true',
        widget: 'true',
        embed: 'true',
        preview: 'true',
        'primary-color': '#ff6b00',
        'primary-text-color': '#1a1206',
        'background-color': '#161618',
        'text-color': '#f6f6f6',
      })) {
        kofiEmbedUrl.searchParams.set(key, value);
      }
      this.kofiFrame.src = kofiEmbedUrl.href;
    }

    this.pixKey.value = this.config.pixKey;
    this.bitcoinAddress.value = this.config.bitcoinAddress;
    this.renderQr(this.pixQr, buildPixBrCode(this.config.pixKey), 'Pix QR code');
    this.renderQr(this.bitcoinQr, this.config.bitcoinAddress, 'Bitcoin address QR code');
  }

  renderQr(container, value, label) {
    const text = String(value ?? '').trim();
    container.innerHTML = text
      ? buildQrSvgMarkup(text, { label, size: 176, quietZone: 4 })
      : '<span class="donation-qr-empty">Not configured</span>';
  }

  bindEvents() {
    for (const tab of TABS) {
      const tabElement = document.getElementById(tab.tabId);
      const panelElement = document.getElementById(tab.panelId);
      this.tabElements.set(tab.id, tabElement);
      this.panelElements.set(tab.id, panelElement);

      if (!this.enabledTabs.includes(tab)) continue;

      tabElement.addEventListener('click', () => this.setActiveTab(tab.id));
      tabElement.addEventListener('keydown', event => {
        if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
        event.preventDefault();
        const index = this.enabledTabs.findIndex(item => item.id === tab.id);
        const delta = event.key === 'ArrowRight' ? 1 : -1;
        const next = this.enabledTabs[
          (index + delta + this.enabledTabs.length) % this.enabledTabs.length
        ];
        this.setActiveTab(next.id, true);
      });
    }

    this.closeButton.addEventListener('click', () => this.close());
    this.doneButton.addEventListener('click', () => this.close());
    this.modal.addEventListener('click', event => {
      if (event.target === this.modal) this.close();
    });
    document.addEventListener('keydown', event => {
      if (this.isOpen() && event.key === 'Escape') {
        event.preventDefault();
        this.close();
      }
    });

    this.bindCopy(this.pixCopy, this.pixFeedback, () => this.pixKey.value);
    this.bindCopy(this.bitcoinCopy, this.bitcoinFeedback, () => this.bitcoinAddress.value);
  }

  bindCopy(button, feedback, getValue) {
    button.addEventListener('click', async () => {
      clearTimeout(this.copyTimers.get(button));
      button.textContent = 'Copied!';
      feedback.textContent = 'Copied!';

      const copied = await copyText(getValue());
      if (!copied) {
        button.textContent = 'Copy failed';
        feedback.textContent = 'Copy failed';
      }

      this.copyTimers.set(button, setTimeout(() => {
        button.textContent = 'Copy';
        feedback.textContent = '';
        this.copyTimers.delete(button);
      }, 1600));
    });
  }

  setActiveTab(id, focusTab = false) {
    for (const tab of TABS) {
      const enabled = this.enabledTabs.includes(tab);
      const selected = enabled && tab.id === id;
      const tabElement = this.tabElements.get(tab.id);
      const panelElement = this.panelElements.get(tab.id);
      tabElement.hidden = !enabled;
      tabElement.classList.toggle('active', selected);
      tabElement.setAttribute('aria-selected', String(selected));
      tabElement.tabIndex = selected ? 0 : -1;
      panelElement.hidden = !selected;
      if (selected && focusTab) tabElement.focus();
    }
  }

  isOpen() {
    return this.modal.classList.contains('open');
  }

  open() {
    const active = document.activeElement;
    this.previousFocus = active && active !== document.body && active !== document.documentElement
      ? active
      : document.getElementById('btnDonation');
    this.resetCopyButtons();
    this.setActiveTab(this.defaultTabId);
    this.modal.classList.add('open');
    this.modal.setAttribute('aria-hidden', 'false');
    this.closeButton.focus();
  }

  close() {
    this.modal.classList.remove('open');
    this.modal.setAttribute('aria-hidden', 'true');
    if (this.previousFocus && typeof this.previousFocus.focus === 'function') {
      this.previousFocus.focus();
    }
    this.previousFocus = null;
  }

  resetCopyButtons() {
    for (const button of [this.pixCopy, this.bitcoinCopy]) {
      clearTimeout(this.copyTimers.get(button));
      this.copyTimers.delete(button);
      button.textContent = 'Copy';
    }
    this.pixFeedback.textContent = '';
    this.bitcoinFeedback.textContent = '';
  }
}
