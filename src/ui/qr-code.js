/**
 * Small, dependency-free QR Code generator (byte mode, error correction L).
 *
 * It emits a boolean matrix and an inline SVG. The SVG keeps a white quiet
 * zone and uses square modules with crispEdges so phone cameras can scan it
 * reliably. No network calls and no payment SDKs are involved.
 */

const MAX_VERSION = 20;
const ECC_LEVEL_FORMAT_BITS = 1; // L

// Error-correction codewords per block and block counts for level L.
const ECC_CODEWORDS_PER_BLOCK = [
  7, 10, 15, 20, 26, 18, 20, 24, 30, 18,
  20, 24, 26, 30, 22, 24, 28, 30, 28, 28,
];

const NUM_ERROR_CORRECTION_BLOCKS = [
  1, 1, 1, 1, 1, 2, 2, 2, 2, 4,
  4, 4, 4, 4, 6, 6, 6, 6, 7, 8,
];

function getBit(value, index) {
  return ((value >>> index) & 1) !== 0;
}

function appendBits(bits, value, length) {
  for (let i = length - 1; i >= 0; i--) bits.push(getBit(value, i));
}

function getNumRawDataModules(version) {
  let result = (16 * version + 128) * version + 64;
  if (version >= 2) {
    const numAlign = Math.floor(version / 7) + 2;
    result -= (25 * numAlign - 10) * numAlign - 55;
    if (version >= 7) result -= 36;
  }
  return result;
}

function getNumDataCodewords(version) {
  const rawCodewords = Math.floor(getNumRawDataModules(version) / 8);
  return rawCodewords
    - ECC_CODEWORDS_PER_BLOCK[version - 1] * NUM_ERROR_CORRECTION_BLOCKS[version - 1];
}

function gfMultiply(x, y) {
  let z = 0;
  for (let i = 7; i >= 0; i--) {
    z = (z << 1) ^ ((z >>> 7) * 0x11d);
    z ^= ((y >>> i) & 1) * x;
  }
  return z & 0xff;
}

function reedSolomonDivisor(degree) {
  const result = new Array(degree).fill(0);
  result[degree - 1] = 1;
  let root = 1;
  for (let i = 0; i < degree; i++) {
    for (let j = 0; j < result.length; j++) {
      result[j] = gfMultiply(result[j], root);
      if (j + 1 < result.length) result[j] ^= result[j + 1];
    }
    root = gfMultiply(root, 2);
  }
  return result;
}

function reedSolomonRemainder(data, divisor) {
  const result = new Array(divisor.length).fill(0);
  for (const byte of data) {
    const factor = byte ^ result.shift();
    result.push(0);
    for (let i = 0; i < divisor.length; i++) {
      result[i] ^= gfMultiply(divisor[i], factor);
    }
  }
  return result;
}

function chooseVersion(byteLength) {
  for (let version = 1; version <= MAX_VERSION; version++) {
    const countBits = version <= 9 ? 8 : 16;
    if (byteLength >= (1 << countBits)) continue;
    const neededBits = 4 + countBits + byteLength * 8;
    if (neededBits <= getNumDataCodewords(version) * 8) return version;
  }
  throw new Error('QR payload is too long for the supported QR versions');
}

function encodeDataCodewords(bytes, version) {
  const countBits = version <= 9 ? 8 : 16;
  const capacity = getNumDataCodewords(version) * 8;
  const bits = [];

  appendBits(bits, 4, 4); // Byte mode.
  appendBits(bits, bytes.length, countBits);
  for (const byte of bytes) appendBits(bits, byte, 8);
  appendBits(bits, 0, Math.min(4, capacity - bits.length));

  while (bits.length % 8 !== 0) bits.push(false);

  let padByte = 0xec;
  while (bits.length < capacity) {
    appendBits(bits, padByte, 8);
    padByte ^= 0xec ^ 0x11;
  }

  const result = [];
  for (let i = 0; i < bits.length; i += 8) {
    let byte = 0;
    for (let j = 0; j < 8; j++) byte = (byte << 1) | (bits[i + j] ? 1 : 0);
    result.push(byte);
  }
  return result;
}

function interleaveCodewords(data, version) {
  const rawCodewords = Math.floor(getNumRawDataModules(version) / 8);
  const eccLength = ECC_CODEWORDS_PER_BLOCK[version - 1];
  const numBlocks = NUM_ERROR_CORRECTION_BLOCKS[version - 1];
  const numShortBlocks = numBlocks - (rawCodewords % numBlocks);
  const shortBlockLength = Math.floor(rawCodewords / numBlocks);
  const shortDataLength = shortBlockLength - eccLength;
  const divisor = reedSolomonDivisor(eccLength);
  const blocks = [];
  let cursor = 0;

  for (let i = 0; i < numBlocks; i++) {
    const isShort = i < numShortBlocks;
    const length = shortDataLength + (isShort ? 0 : 1);
    const dataPart = data.slice(cursor, cursor + length);
    cursor += dataPart.length;
    const eccPart = reedSolomonRemainder(dataPart, divisor);
    // Short blocks get a placeholder so every block has the same final length;
    // the placeholder is skipped when interleaving.
    blocks.push([...dataPart, ...(isShort ? [0] : []), ...eccPart]);
  }

  const result = [];
  for (let i = 0; i < blocks[0].length; i++) {
    for (let j = 0; j < blocks.length; j++) {
      if (i !== shortDataLength || j >= numShortBlocks) result.push(blocks[j][i]);
    }
  }
  return result;
}

function getAlignmentPatternPositions(version, numAlign) {
  if (version === 1) return [];
  const size = version * 4 + 17;
  const step = version === 32
    ? 26
    : Math.ceil((version * 4 + 4) / (numAlign * 2 - 2)) * 2;
  const result = [6];
  for (let pos = size - 7; result.length < numAlign; pos -= step) {
    result.splice(1, 0, pos);
  }
  return result;
}

function applyMask(mask, modules, isFunction, size) {
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      if (isFunction[y][x]) continue;
      let invert = false;
      switch (mask) {
        case 0: invert = (x + y) % 2 === 0; break;
        case 1: invert = y % 2 === 0; break;
        case 2: invert = x % 3 === 0; break;
        case 3: invert = (x + y) % 3 === 0; break;
        case 4: invert = (Math.floor(x / 3) + Math.floor(y / 2)) % 2 === 0; break;
        case 5: invert = (x * y) % 2 + (x * y) % 3 === 0; break;
        case 6: invert = ((x * y) % 2 + (x * y) % 3) % 2 === 0; break;
        default: invert = ((x + y) % 2 + (x * y) % 3) % 2 === 0; break;
      }
      if (invert) modules[y][x] = !modules[y][x];
    }
  }
}

// Counts the 1:1:3:1:1 finder-like patterns in a line's run history.
function finderPenaltyCountPatterns(runHistory, size) {
  const n = runHistory[1];
  const core = n > 0
    && runHistory[2] === n
    && runHistory[3] === n * 3
    && runHistory[4] === n
    && runHistory[5] === n;
  return (core && runHistory[0] >= n * 4 && runHistory[6] >= n ? 1 : 0)
    + (core && runHistory[6] >= n * 4 && runHistory[0] >= n ? 1 : 0);
}

function finderPenaltyAddHistory(currentRunLength, runHistory, size) {
  if (runHistory[0] === 0) currentRunLength += size; // Implicit light border.
  runHistory.pop();
  runHistory.unshift(currentRunLength);
}

function finderPenaltyTerminateAndCount(currentRunColor, currentRunLength, runHistory, size) {
  if (currentRunColor) {
    finderPenaltyAddHistory(currentRunLength, runHistory, size);
    currentRunLength = 0;
  }
  currentRunLength += size; // Implicit light border at the end.
  finderPenaltyAddHistory(currentRunLength, runHistory, size);
  return finderPenaltyCountPatterns(runHistory, size);
}

function getPenaltyScore(modules, size) {
  let penalty = 0;

  for (let y = 0; y < size; y++) {
    let runColor = false;
    let runLength = 0;
    const runHistory = [0, 0, 0, 0, 0, 0, 0];
    for (let x = 0; x < size; x++) {
      if (modules[y][x] === runColor) {
        runLength++;
        if (runLength === 5) penalty += 3;
        else if (runLength > 5) penalty++;
      } else {
        finderPenaltyAddHistory(runLength, runHistory, size);
        if (!runColor) penalty += finderPenaltyCountPatterns(runHistory, size) * 40;
        runColor = modules[y][x];
        runLength = 1;
      }
    }
    penalty += finderPenaltyTerminateAndCount(runColor, runLength, runHistory, size) * 40;
  }

  for (let x = 0; x < size; x++) {
    let runColor = false;
    let runLength = 0;
    const runHistory = [0, 0, 0, 0, 0, 0, 0];
    for (let y = 0; y < size; y++) {
      if (modules[y][x] === runColor) {
        runLength++;
        if (runLength === 5) penalty += 3;
        else if (runLength > 5) penalty++;
      } else {
        finderPenaltyAddHistory(runLength, runHistory, size);
        if (!runColor) penalty += finderPenaltyCountPatterns(runHistory, size) * 40;
        runColor = modules[y][x];
        runLength = 1;
      }
    }
    penalty += finderPenaltyTerminateAndCount(runColor, runLength, runHistory, size) * 40;
  }

  for (let y = 0; y < size - 1; y++) {
    for (let x = 0; x < size - 1; x++) {
      const color = modules[y][x];
      if (modules[y][x + 1] === color
        && modules[y + 1][x] === color
        && modules[y + 1][x + 1] === color) {
        penalty += 3;
      }
    }
  }

  let darkCount = 0;
  for (const row of modules) {
    for (const module of row) if (module) darkCount++;
  }
  const total = size * size;
  penalty += (Math.ceil(Math.abs(darkCount * 20 - total * 10) / total) - 1) * 10;
  return penalty;
}

export function buildQrMatrix(text) {
  const bytes = new TextEncoder().encode(String(text));
  const version = chooseVersion(bytes.length);
  const size = version * 4 + 17;
  const modules = Array.from({ length: size }, () => new Array(size).fill(false));
  const isFunction = Array.from({ length: size }, () => new Array(size).fill(false));

  const setFunctionModule = (x, y, isDark) => {
    if (x < 0 || x >= size || y < 0 || y >= size) return;
    modules[y][x] = isDark;
    isFunction[y][x] = true;
  };

  const drawFinderPattern = (centerX, centerY) => {
    for (let dy = -4; dy <= 4; dy++) {
      for (let dx = -4; dx <= 4; dx++) {
        const distance = Math.max(Math.abs(dx), Math.abs(dy));
        setFunctionModule(centerX + dx, centerY + dy, distance !== 2 && distance !== 4);
      }
    }
  };

  const drawAlignmentPattern = (centerX, centerY) => {
    for (let dy = -2; dy <= 2; dy++) {
      for (let dx = -2; dx <= 2; dx++) {
        const distance = Math.max(Math.abs(dx), Math.abs(dy));
        setFunctionModule(centerX + dx, centerY + dy, distance !== 1);
      }
    }
  };

  const drawFormatBits = mask => {
    const data = (ECC_LEVEL_FORMAT_BITS << 3) | mask;
    let remainder = data;
    for (let i = 0; i < 10; i++) {
      remainder = (remainder << 1) ^ ((remainder >>> 9) * 0x537);
    }
    const bits = ((data << 10) | remainder) ^ 0x5412;

    for (let i = 0; i <= 5; i++) setFunctionModule(8, i, getBit(bits, i));
    setFunctionModule(8, 7, getBit(bits, 6));
    setFunctionModule(8, 8, getBit(bits, 7));
    setFunctionModule(7, 8, getBit(bits, 8));
    for (let i = 9; i < 15; i++) setFunctionModule(14 - i, 8, getBit(bits, i));

    for (let i = 0; i < 8; i++) setFunctionModule(size - 1 - i, 8, getBit(bits, i));
    for (let i = 8; i < 15; i++) setFunctionModule(8, size - 15 + i, getBit(bits, i));
    setFunctionModule(8, size - 8, true);
  };

  const drawVersionBits = () => {
    let remainder = version;
    for (let i = 0; i < 12; i++) {
      remainder = (remainder << 1) ^ ((remainder >>> 11) * 0x1f25);
    }
    const bits = (version << 12) | remainder;
    for (let i = 0; i < 18; i++) {
      const bit = getBit(bits, i);
      const a = size - 11 + (i % 3);
      const b = Math.floor(i / 3);
      setFunctionModule(a, b, bit);
      setFunctionModule(b, a, bit);
    }
  };

  for (let i = 0; i < size; i++) {
    setFunctionModule(6, i, i % 2 === 0);
    setFunctionModule(i, 6, i % 2 === 0);
  }
  drawFinderPattern(3, 3);
  drawFinderPattern(size - 4, 3);
  drawFinderPattern(3, size - 4);

  const alignCount = Math.floor(version / 7) + 2;
  const alignPositions = getAlignmentPatternPositions(version, alignCount);
  for (let i = 0; i < alignPositions.length; i++) {
    for (let j = 0; j < alignPositions.length; j++) {
      const isFinderCorner = (i === 0 && j === 0)
        || (i === 0 && j === alignPositions.length - 1)
        || (i === alignPositions.length - 1 && j === 0);
      if (!isFinderCorner) drawAlignmentPattern(alignPositions[i], alignPositions[j]);
    }
  }

  drawFormatBits(0);
  if (version >= 7) drawVersionBits();

  const codewords = interleaveCodewords(encodeDataCodewords(bytes, version), version);
  let bitIndex = 0;
  for (let right = size - 1; right >= 1; right -= 2) {
    if (right === 6) right = 5;
    for (let vert = 0; vert < size; vert++) {
      const upward = ((right + 1) & 2) === 0;
      const y = upward ? size - 1 - vert : vert;
      for (let column = 0; column < 2; column++) {
        const x = right - column;
        if (isFunction[y][x]) continue;
        const isDark = bitIndex < codewords.length * 8
          ? getBit(codewords[bitIndex >>> 3], 7 - (bitIndex & 7))
          : false;
        modules[y][x] = isDark;
        bitIndex++;
      }
    }
  }

  let bestMask = 0;
  let bestPenalty = Infinity;
  for (let mask = 0; mask < 8; mask++) {
    applyMask(mask, modules, isFunction, size);
    drawFormatBits(mask);
    const penalty = getPenaltyScore(modules, size);
    if (penalty < bestPenalty) {
      bestPenalty = penalty;
      bestMask = mask;
    }
    applyMask(mask, modules, isFunction, size);
  }
  applyMask(bestMask, modules, isFunction, size);
  drawFormatBits(bestMask);

  return modules;
}

function escapeAttribute(value) {
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

export function buildQrSvgMarkup(text, options = {}) {
  const matrix = buildQrMatrix(text);
  const quietZone = Math.max(0, Math.floor(options.quietZone ?? 4));
  const dimension = matrix.length + quietZone * 2;
  const pixelSize = Number(options.size) > 0 ? Number(options.size) : 180;
  const background = options.backgroundColor || '#ffffff';
  const foreground = options.foregroundColor || '#161618';
  const label = options.label || 'QR code';

  let path = '';
  for (let y = 0; y < matrix.length; y++) {
    for (let x = 0; x < matrix.length; x++) {
      if (matrix[y][x]) path += `M${x + quietZone} ${y + quietZone}h1v1h-1z`;
    }
  }

  return `<svg xmlns="http://www.w3.org/2000/svg" ` +
    `width="${pixelSize}" height="${pixelSize}" viewBox="0 0 ${dimension} ${dimension}" ` +
    `shape-rendering="crispEdges" focusable="false" role="img" ` +
    `aria-label="${escapeAttribute(label)}">` +
    `<rect width="${dimension}" height="${dimension}" fill="${escapeAttribute(background)}"/>` +
    `<path d="${path}" fill="${escapeAttribute(foreground)}"/></svg>`;
}
