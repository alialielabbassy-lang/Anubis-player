const zlib = require('zlib');
const { nativeImage } = require('electron');

function buildRgbaPng(width, height, drawPixel) {
  const raw = Buffer.alloc((width * 4 + 1) * height);
  for (let y = 0; y < height; y += 1) {
    const rowStart = y * (width * 4 + 1);
    raw[rowStart] = 0;
    for (let x = 0; x < width; x += 1) {
      const on = drawPixel(x, y);
      const px = rowStart + 1 + x * 4;
      raw[px] = 255;
      raw[px + 1] = 255;
      raw[px + 2] = 255;
      raw[px + 3] = on ? 235 : 0;
    }
  }
  const crcTable = new Uint32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    crcTable[n] = c >>> 0;
  }
  const crc32 = (buf) => {
    let c = 0xffffffff;
    for (let i = 0; i < buf.length; i += 1) c = crcTable[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  };
  const chunk = (type, data) => {
    const len = Buffer.alloc(4);
    len.writeUInt32BE(data.length, 0);
    const t = Buffer.from(type, 'ascii');
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(crc32(Buffer.concat([t, data])), 0);
    return Buffer.concat([len, t, data, crc]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;
  ihdr[9] = 6;
  return nativeImage.createFromBuffer(
    Buffer.concat([
      Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
      chunk('IHDR', ihdr),
      chunk('IDAT', zlib.deflateSync(raw)),
      chunk('IEND', Buffer.alloc(0))
    ])
  );
}

let cachedIcons = null;
function getTaskbarIcons() {
  if (cachedIcons) return cachedIcons;
  const play = buildRgbaPng(24, 24, (x, y) => {
    if (x < 6 || x > 19) return false;
    return Math.abs(y - 12) <= ((19 - x) * 7) / 13;
  });
  const pause = buildRgbaPng(24, 24, (x, y) => y >= 5 && y <= 18 && ((x >= 6 && x <= 9) || (x >= 14 && x <= 17)));
  const prev = buildRgbaPng(24, 24, (x, y) => {
    if (y < 5 || y > 18) return false;
    if (x >= 5 && x <= 7) return true;
    return x >= 9 && x <= 18 && Math.abs(y - 12) <= ((x - 9) * 6.5) / 9;
  });
  const next = buildRgbaPng(24, 24, (x, y) => {
    if (y < 5 || y > 18) return false;
    if (x >= 16 && x <= 18) return true;
    return x >= 5 && x <= 14 && Math.abs(y - 12) <= ((14 - x) * 6.5) / 9;
  });
  cachedIcons = { play, pause, prev, next };
  return cachedIcons;
}

module.exports = { getTaskbarIcons };
