/**
 * Builds a static Pix BR Code (EMV TLV payload) from a public Pix key.
 *
 * The QR code must carry the BR Code, not the raw key: payment apps only
 * recognise the EMV structure and validate its CRC. No amount is included,
 * so the payer is asked to enter one. Merchants can change the display name
 * and city, but the beneficiary is always the Pix key itself.
 */

const PIX_GUI = 'br.gov.bcb.pix';
const DEFAULT_MERCHANT_NAME = 'ZEE ONE';
const DEFAULT_MERCHANT_CITY = 'SAO PAULO';

function tlv(id, value) {
  const text = String(value);
  const length = new TextEncoder().encode(text).length;
  if (length > 99) throw new Error(`BR Code field ${id} exceeds 99 bytes`);
  return `${id}${String(length).padStart(2, '0')}${text}`;
}

/** CRC-16/CCITT-FALSE: poly 0x1021, init 0xFFFF, no reflection, no final XOR. */
export function crc16CcittFalse(text) {
  let crc = 0xffff;
  for (const byte of new TextEncoder().encode(text)) {
    crc ^= byte << 8;
    for (let bit = 0; bit < 8; bit++) {
      crc = (crc & 0x8000) ? ((crc << 1) ^ 0x1021) & 0xffff : (crc << 1) & 0xffff;
    }
  }
  return crc.toString(16).toUpperCase().padStart(4, '0');
}

export function buildPixBrCode(pixKey, options = {}) {
  const key = String(pixKey ?? '').trim();
  if (!key) throw new Error('A Pix key is required to build a BR Code');
  if (new TextEncoder().encode(key).length > 77) {
    throw new Error('Pix key exceeds the 77-byte BR Code limit');
  }

  const name = String(options.merchantName ?? DEFAULT_MERCHANT_NAME).trim().slice(0, 25);
  const city = String(options.merchantCity ?? DEFAULT_MERCHANT_CITY).trim().slice(0, 15);
  if (!name || !city) throw new Error('BR Code needs a merchant name and city');

  const merchantAccount = tlv('00', PIX_GUI) + tlv('01', key);
  const payload = [
    tlv('00', '01'),
    tlv('26', merchantAccount),
    tlv('52', '0000'),
    tlv('53', '986'),
    tlv('58', 'BR'),
    tlv('59', name),
    tlv('60', city),
    tlv('62', tlv('05', '***')),
  ].join('') + '6304';

  return payload + crc16CcittFalse(payload);
}
