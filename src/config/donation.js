/**
 * Donation endpoints and keys.
 *
 * These are public destinations only: the modal opens the Ko-fi link and
 * copies the Pix key / Bitcoin address. Ko-fi has no public read API, so no
 * token or backend is needed for a static site.
 */
export const DONATION_CONFIG = {
  kofiUrl: 'https://ko-fi.com/zeeone',
  pixKey: 'ccac96ea-136e-40b5-8fa1-7b50e9c03af2',
  bitcoinAddress: 'bc1qp59ulpsjz73tv05sg09lw34m4rvkg9fkpfv8mt',
};

/** Ko-fi tab visibility. The embedded widget URL is built in donation-dialog. */
export const DONATION_FEATURES = Object.freeze({
  kofiEnabled: true,
});
