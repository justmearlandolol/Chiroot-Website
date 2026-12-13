const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const zlib = require('node:zlib');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

function cut(source, startMarker, endMarker) {
  const start = source.indexOf(startMarker);
  assert.ok(start !== -1, 'missing start marker: ' + startMarker);
  const end = source.indexOf(endMarker, start);
  assert.ok(end !== -1, 'missing end marker: ' + endMarker);
  return source.slice(start, end);
}

/* =========================================================================
   Binary Fixture Builders (PNG with RGBA alpha, JPEG, WebP, Multi-Frame GIF)
   ========================================================================= */

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c ^= buf[i];
    for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (0xedb88320 & -(c & 1));
  }
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type, data) {
  const typeBuf = Buffer.from(type, 'ascii');
  const lenBuf = Buffer.alloc(4);
  lenBuf.writeUInt32BE(data.length, 0);
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
  return Buffer.concat([lenBuf, typeBuf, data, crcBuf]);
}

function makeRgbaPng(width, height, pixelFn) {
  const sig = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;  // 8-bit
  ihdr[9] = 6;  // RGBA (truecolor + alpha)
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  const stride = width * 4 + 1;
  const raw = Buffer.alloc(stride * height);
  for (let y = 0; y < height; y++) {
    const rowOff = y * stride;
    raw[rowOff] = 0; // filter None
    for (let x = 0; x < width; x++) {
      const [r, g, b, a] = pixelFn ? pixelFn(x, y, width, height) : [120, 97, 204, 255];
      const off = rowOff + 1 + x * 4;
      raw[off] = r;
      raw[off + 1] = g;
      raw[off + 2] = b;
      raw[off + 3] = a;
    }
  }
  const idat = zlib.deflateSync(raw, { level: 6 });
  const textChunk = pngChunk('tEXt', Buffer.from('Software\0ChirootTest'));
  return new Uint8Array(Buffer.concat([
    sig,
    pngChunk('IHDR', ihdr),
    textChunk,
    pngChunk('IDAT', idat),
    pngChunk('IEND', Buffer.alloc(0))
  ]));
}

function decodeRgbaPngHeaderAndAlpha(bytes) {
  const buf = Buffer.from(bytes);
  assert.equal(buf.readUInt32BE(0), 0x89504e47);
  let width = 0, height = 0, colorType = 0, hasTrns = false;
  const idatParts = [];
  for (let i = 8; i + 12 <= buf.length;) {
    const len = buf.readUInt32BE(i);
    const name = buf.subarray(i + 4, i + 8).toString('ascii');
    const chunkData = buf.subarray(i + 8, i + 8 + len);
    if (name === 'IHDR') {
      width = chunkData.readUInt32BE(0);
      height = chunkData.readUInt32BE(4);
      colorType = chunkData[9];
    } else if (name === 'tRNS') {
      hasTrns = true;
    } else if (name === 'IDAT') {
      idatParts.push(chunkData);
    } else if (name === 'IEND') {
      break;
    }
    i += 12 + len;
  }
  return { width, height, colorType, hasTrns, compressedBytes: Buffer.concat(idatParts).length };
}

function makeFakeJpegHeader(width, height) {
  const buf = Buffer.alloc(32);
  buf[0] = 0xff; buf[1] = 0xd8; // SOI
  buf[2] = 0xff; buf[3] = 0xc0; // SOF0
  buf.writeUInt16BE(17, 4);
  buf[6] = 8;
  buf.writeUInt16BE(height, 7);
  buf.writeUInt16BE(width, 9);
  buf[11] = 3;
  buf[30] = 0xff; buf[31] = 0xd9;
  return new Uint8Array(buf);
}

// Build a valid uncompressed-LZW multi-frame animated GIF89a with custom delays, loop count, and transparency!
function lzwEncodeClearCodeStream(indices, minCodeSize = 2) {
  // Simple valid LZW encoder for 4-color palette (minCodeSize = 2)
  const clearCode = 1 << minCodeSize;
  const endCode = clearCode + 1;
  let codeSize = minCodeSize + 1;
  let nextCode = endCode + 1;
  const bytes = [];
  let bitBuf = 0, bitCount = 0;

  function emit(code) {
    bitBuf |= code << bitCount;
    bitCount += codeSize;
    while (bitCount >= 8) {
      bytes.push(bitBuf & 0xff);
      bitBuf >>>= 8;
      bitCount -= 8;
    }
  }

  emit(clearCode);
  for (let i = 0; i < indices.length; i++) {
    emit(indices[i] & 0x03);
    nextCode++;
    if (nextCode >= (1 << codeSize) - 1) {
      emit(clearCode);
      codeSize = minCodeSize + 1;
      nextCode = endCode + 1;
    }
  }
  emit(endCode);
  if (bitCount > 0) bytes.push(bitBuf & 0xff);

  const subBlocks = [minCodeSize];
  for (let i = 0; i < bytes.length; i += 255) {
    const slice = bytes.slice(i, i + 255);
    subBlocks.push(slice.length, ...slice);
  }
  subBlocks.push(0);
  return Buffer.from(subBlocks);
}

function makeAnimatedGif(width, height, frames, loops = 0) {
  const header = Buffer.from('GIF89a', 'ascii');
  const lsd = Buffer.alloc(7);
  lsd.writeUInt16LE(width, 0);
  lsd.writeUInt16LE(height, 2);
  lsd[4] = 0x91; // Global color table flag (1), color res (1), size = 1 -> 4 colors
  lsd[5] = 0;    // bg index
  lsd[6] = 0;

  // 4-color palette: [0]=transparent, [1]=cherry #d84a3a, [2]=mint #62cf94, [3]=blue #65b0fe
  const gct = Buffer.from([
    0x00, 0x00, 0x00,
    0xd8, 0x4a, 0x3a,
    0x62, 0xcf, 0x94,
    0x65, 0xb0, 0xfe
  ]);

  const netscape = Buffer.from([
    0x21, 0xff, 0x0b,
    ...Buffer.from('NETSCAPE2.0', 'ascii'),
    0x03, 0x01, loops & 0xff, (loops >>> 8) & 0xff, 0x00
  ]);

  const frameBuffers = frames.map(frame => {
    const gce = Buffer.from([
      0x21, 0xf9, 0x04,
      frame.transparent ? 0x09 : 0x08, // disposal=2 (restore bg) + transparent flag
      frame.delay & 0xff, (frame.delay >>> 8) & 0xff,
      0x00, // transparent color index 0
      0x00
    ]);
    const fw = frame.w || width;
    const fh = frame.h || height;
    const fx = frame.x || 0;
    const fy = frame.y || 0;
    const desc = Buffer.alloc(10);
    desc[0] = 0x2c;
    desc.writeUInt16LE(fx, 1);
    desc.writeUInt16LE(fy, 3);
    desc.writeUInt16LE(fw, 5);
    desc.writeUInt16LE(fh, 7);
    desc[9] = 0x00;

    const pixels = new Uint8Array(fw * fh);
    for (let y = 0; y < fh; y++) {
      for (let x = 0; x < fw; x++) {
        pixels[y * fw + x] = frame.pixelFn ? frame.pixelFn(x, y, fw, fh) : (frame.colorIndex || 1);
      }
    }
    return Buffer.concat([gce, desc, lzwEncodeClearCodeStream(pixels, 2)]);
  });

  return new Uint8Array(Buffer.concat([header, lsd, gct, netscape, ...frameBuffers, Buffer.from([0x3b])]));
}

/* =========================================================================
   Setup Helpers for profile-media.js, profile-image-worker.js & profile-editor.js
   ========================================================================= */

function createMediaEnv() {
  const html = fs.readFileSync('Main.html', 'utf8');
  const profile = {
    id: 'user-1',
    display_name: 'Arlando',
    email: 'arlando@chiroot.dev',
    description: 'Vinyl collector',
    pfp: 'https://supabase.test/storage/v1/object/public/chiroot-crate/user-1/profile/avatar-' + 'a'.repeat(32) + '.jpg',
    banner_path: 'user-1/profile/banner-' + 'b'.repeat(32) + '.gif',
    banner_color: '#d84a3a',
    created_at: '2026-01-15T00:00:00Z'
  };
  const events = [];
  const ctx = {
    crypto: globalThis.crypto,
    AbortController, Blob, File, DOMException, Uint8Array, DataView, ArrayBuffer, URL,
    clearTimeout, setTimeout, Math, Number, String, Object, Array, Promise,
    CHIROOT_CRATE_BUCKET: 'chiroot-crate',
    caBase: () => 'https://supabase.test',
    ChirootAuth: { session: { user: { id: profile.id, email: profile.email } }, profile },
    caStorageUpload: async (p, blob, type, upsert, strict, signal) => {
      events.push({ op: 'upload', path: p, size: blob.size, type, upsert, strict });
    },
    caStorageDelete: async p => {
      events.push({ op: 'delete', path: p });
    },
    caApiCall: async (p, method, fields) => {
      events.push({ op: method, path: p, fields });
      if (p.startsWith('/rest/v1/playlists?')) return [];
      return [{ ...ctx.ChirootAuth.profile, ...fields }];
    }
  };
  ctx.window = ctx;
  vm.createContext(ctx);
  vm.runInContext(
    cut(html, 'const caRefreshPromises', 'async function caRefreshAccountSession(') +
    cut(html, 'function caCratePublicUrl(path)', 'function caLoadImage(url)') +
    fs.readFileSync('js/profile-media.js', 'utf8'),
    ctx
  );
  return { ctx, media: ctx.ChirootProfileMedia, profile, events };
}

async function createWorkerHarness() {
  const createGifsicle = require('../js/vendor/gifsicle/gifsicle.js');
  const wasmBinary = fs.readFileSync(path.resolve(__dirname, '../js/vendor/gifsicle/gifsicle.wasm'));
  const oxipngUrl = pathToFileURL(path.resolve(__dirname, '../js/vendor/oxipng/squoosh_oxipng.js')).href;
  const oxipngWasmBytes = fs.readFileSync(path.resolve(__dirname, '../js/vendor/oxipng/squoosh_oxipng_bg.wasm'));

  // Minimal deterministic RGBA OffscreenCanvas backed by raw pixel buffer + PNG encoder for Node testing
  class FakeOffscreenCanvas {
    constructor(width, height) {
      this.width = width;
      this.height = height;
      this._rgba = new Uint8ClampedArray(width * height * 4);
    }
    getContext(kind) {
      if (kind !== '2d') return null;
      const canvas = this;
      return {
        imageSmoothingQuality: 'high',
        drawImage(bitmap, sx, sy, sw, sh, dx, dy, dw, dh) {
          if (arguments.length === 5) {
            dx = sx; dy = sy; dw = sw; dh = sh;
            sx = 0; sy = 0; sw = bitmap.width; sh = bitmap.height;
          }
          for (let y = 0; y < dh; y++) {
            const srcY = Math.min(bitmap.height - 1, Math.max(0, Math.floor(sy + (y / dh) * sh)));
            for (let x = 0; x < dw; x++) {
              const srcX = Math.min(bitmap.width - 1, Math.max(0, Math.floor(sx + (x / dw) * sw)));
              const sIdx = (srcY * bitmap.width + srcX) * 4;
              const dIdx = ((dy + y) * canvas.width + (dx + x)) * 4;
              canvas._rgba[dIdx] = bitmap._rgba[sIdx];
              canvas._rgba[dIdx + 1] = bitmap._rgba[sIdx + 1];
              canvas._rgba[dIdx + 2] = bitmap._rgba[sIdx + 2];
              canvas._rgba[dIdx + 3] = bitmap._rgba[sIdx + 3];
            }
          }
        },
        getImageData(x, y, w, h) {
          return { data: canvas._rgba, width: w, height: h };
        }
      };
    }
    async convertToBlob({ type }) {
      if (type === 'image/jpeg') {
        return new Blob([makeFakeJpegHeader(this.width, this.height)], { type: 'image/jpeg' });
      }
      const pngBytes = makeRgbaPng(this.width, this.height, (x, y) => {
        const idx = (y * this.width + x) * 4;
        return [this._rgba[idx], this._rgba[idx + 1], this._rgba[idx + 2], this._rgba[idx + 3]];
      });
      return new Blob([pngBytes], { type: 'image/png' });
    }
  }

  async function fakeCreateImageBitmap(blob) {
    const bytes = new Uint8Array(await blob.arrayBuffer());
    const buf = Buffer.from(bytes);
    if (buf.readUInt32BE(0) === 0x89504e47) {
      let width = 0, height = 0, colorType = 6;
      const idats = [];
      for (let i = 8; i + 12 <= buf.length;) {
        const len = buf.readUInt32BE(i);
        const name = buf.subarray(i + 4, i + 8).toString('ascii');
        const chunk = buf.subarray(i + 8, i + 8 + len);
        if (name === 'IHDR') {
          width = chunk.readUInt32BE(0);
          height = chunk.readUInt32BE(4);
          colorType = chunk[9];
        } else if (name === 'IDAT') idats.push(chunk);
        else if (name === 'IEND') break;
        i += 12 + len;
      }
      const inflated = zlib.inflateSync(Buffer.concat(idats));
      const rgba = new Uint8ClampedArray(width * height * 4);
      const channels = colorType === 6 ? 4 : colorType === 2 ? 3 : 4;
      const stride = width * channels + 1;
      for (let y = 0; y < height; y++) {
        for (let x = 0; x < width; x++) {
          const s = y * stride + 1 + x * channels;
          const d = (y * width + x) * 4;
          rgba[d] = inflated[s];
          rgba[d + 1] = inflated[s + 1];
          rgba[d + 2] = inflated[s + 2];
          rgba[d + 3] = channels === 4 ? inflated[s + 3] : 255;
        }
      }
      return { width, height, _rgba: rgba, close() {} };
    }
    // Fake JPEG decode
    const width = buf.readUInt16BE(9);
    const height = buf.readUInt16BE(7);
    const rgba = new Uint8ClampedArray(width * height * 4);
    for (let i = 0; i < rgba.length; i += 4) {
      rgba[i] = 200; rgba[i + 1] = 90; rgba[i + 2] = 70; rgba[i + 3] = 255;
    }
    return { width, height, _rgba: rgba, close() {} };
  }

  let workerSrc = fs.readFileSync(path.resolve(__dirname, '../js/profile-image-worker.js'), 'utf8');
  workerSrc = workerSrc.replace(
    "const codec = await import('./vendor/oxipng/squoosh_oxipng.js');\n  await codec.default();",
    `const codec = await __loadOxipng();`
  );

  let oxipngModulePromise = null;
  async function loadOxipng() {
    if (!oxipngModulePromise) {
      oxipngModulePromise = (async () => {
        const mod = await import(oxipngUrl);
        await mod.default(oxipngWasmBytes);
        return mod;
      })();
    }
    return oxipngModulePromise;
  }

  const messages = [];
  const ctx = {
    self: null,
    Blob, Uint8Array, Uint8ClampedArray, DataView, ArrayBuffer, Error, Math, Number, String, Object, Array, Promise,
    OffscreenCanvas: FakeOffscreenCanvas,
    createImageBitmap: fakeCreateImageBitmap,
    createGifsicle,
    __loadOxipng: loadOxipng,
    importScripts() {},
    fetch: async url => {
      if (String(url).includes('gifsicle.wasm')) {
        return { ok: true, arrayBuffer: async () => wasmBinary.buffer.slice(wasmBinary.byteOffset, wasmBinary.byteOffset + wasmBinary.byteLength) };
      }
      return { ok: false };
    }
  };
  ctx.self = ctx;
  ctx.postMessage = msg => messages.push(msg);

  vm.createContext(ctx);
  vm.runInContext(workerSrc, ctx);

  async function runJob(job) {
    messages.length = 0;
    await ctx.onmessage({ data: job });
    const final = messages[messages.length - 1];
    if (final && final.error) throw new Error(final.error);
    return { result: final.result, progress: messages.slice(0, -1), gifInfo: bytes => ctx.gifInfo(bytes) };
  }

  return { runJob, gifInfo: bytes => ctx.gifInfo(bytes) };
}

/* =========================================================================
   1. Crop Math, Aspect Ratio, Resolution Rules & Low-Res Upscale Protection
   ========================================================================= */

test('PFP 1:1 crop math enforces 1:1 aspect, zoom/pan bounds, min 512 / rec 1024 warnings, and prevents upscaling low-res images', () => {
  const { media } = createMediaEnv();

  // High-res 1600x1200 image -> default center crop is 1200x1200 -> scaled down to 1024x1024 with zero warnings
  const hiRes = media.computeCrop('avatar', 1600, 1200, { zoom: 1, panX: 0, panY: 0 });
  assert.equal(hiRes.width, 1200);
  assert.equal(hiRes.height, 1200);
  assert.equal(hiRes.x, 200);
  assert.equal(hiRes.y, 0);
  assert.equal(hiRes.outWidth, 1024);
  assert.equal(hiRes.outHeight, 1024);
  assert.equal(hiRes.belowRecommended, false);
  assert.equal(hiRes.belowMin, false);
  assert.deepEqual([...hiRes.warnings], []);

  // Panning right to panX = +1 moves x to 400
  const panned = media.computeCrop('avatar', 1600, 1200, { zoom: 1, panX: 1, panY: 0 });
  assert.equal(panned.x, 400);
  assert.equal(panned.y, 0);

  // Below recommended (800x800): warns < 1024x1024 and keeps output at 800x800 (does NOT upscale to 1024)
  const midRes = media.computeCrop('avatar', 800, 800, { zoom: 1, panX: 0, panY: 0 });
  assert.equal(midRes.outWidth, 800);
  assert.equal(midRes.outHeight, 800);
  assert.equal(midRes.belowRecommended, true);
  assert.equal(midRes.belowMin, false);
  assert.equal(midRes.upscalePrevented, true);
  assert.match(midRes.warnings[0], /1024 × 1024/);

  // Below minimum (400x400): flags belowMin, warns < 512x512, prevents forced upscaling (keeps 400x400)
  const lowRes = media.computeCrop('avatar', 400, 400, { zoom: 1, panX: 0, panY: 0 });
  assert.equal(lowRes.outWidth, 400);
  assert.equal(lowRes.outHeight, 400);
  assert.equal(lowRes.belowMin, true);
  assert.equal(lowRes.upscalePrevented, true);
  assert.match(lowRes.warnings[0], /512 × 512/);
});

test('Banner 3:1 crop math enforces 3:1 aspect, horizontal + vertical pan, min 1024x341 AFTER CROPPING / rec 1800x600 rules, and no silent upscale', () => {
  const { media } = createMediaEnv();
  assert.equal(media.specs.banner.minWidth, 1024);
  assert.equal(media.specs.banner.minHeight, 341);
  assert.equal(media.specs.banner.recWidth, 1800);
  assert.equal(media.specs.banner.recHeight, 600);

  // 2400x1200 image -> 3:1 crop at zoom=1 is 2400x800 centered vertically (y=200), output 1800x600
  const bannerHi = media.computeCrop('banner', 2400, 1200, { zoom: 1, panX: 0, panY: 0 });
  assert.equal(bannerHi.width, 2400);
  assert.equal(bannerHi.height, 800);
  assert.equal(bannerHi.x, 0);
  assert.equal(bannerHi.y, 200);
  assert.equal(bannerHi.outWidth, 1800);
  assert.equal(bannerHi.outHeight, 600);
  assert.deepEqual([...bannerHi.warnings], []);

  // 1024x576 (16:9) image -> 3:1 crop at zoom=1 is 1024x341 centered vertically (y=118): ACCEPTED (belowMin === false), output 1024x341 without upscale
  const gif16x9 = media.computeCrop('banner', 1024, 576, { zoom: 1, panX: 0, panY: 0 });
  assert.equal(gif16x9.width, 1024);
  assert.equal(gif16x9.height, 341);
  assert.equal(gif16x9.x, 0);
  assert.equal(gif16x9.y, 118);
  assert.equal(gif16x9.outWidth, 1024);
  assert.equal(gif16x9.outHeight, 341);
  assert.equal(gif16x9.belowMin, false, '1024x576 cropped to 1024x341 meets the 1024x341 after-crop minimum');
  assert.equal(gif16x9.belowRecommended, true); // 1024x341 < 1800x600 recommended

  // Zooming in on 1024x576 (e.g. zoom=1.2 -> 853x284) drops final crop below 1024x341 -> belowMin === true
  const overZoomed16x9 = media.computeCrop('banner', 1024, 576, { zoom: 1.2, panX: 0, panY: 0 });
  assert.equal(overZoomed16x9.belowMin, true);
  assert.match(overZoomed16x9.warnings[0], /1024 × 341/);

  // 1200x360 image (source height 360 < old 400, but 3:1 crop at zoom=1 is 1080x360 >= 1024x341) -> ACCEPTED!
  const wideShort = media.computeCrop('banner', 1200, 360, { zoom: 1, panX: 0, panY: 0 });
  assert.equal(wideShort.width, 1080);
  assert.equal(wideShort.height, 360);
  assert.equal(wideShort.belowMin, false, 'not rejected on raw source height when final 3:1 crop meets 1024x341');

  // Zoom 2x on 2400x1200 -> 1200x400 crop; panX = -1, panY = 1 -> top-left x=0, bottom y=800
  const zoomed = media.computeCrop('banner', 2400, 1200, { zoom: 2, panX: -1, panY: 1 });
  assert.equal(zoomed.width, 1200);
  assert.equal(zoomed.height, 400);
  assert.equal(zoomed.x, 0);
  assert.equal(zoomed.y, 800);
  assert.equal(zoomed.outWidth, 1200);
  assert.equal(zoomed.outHeight, 400);
  assert.equal(zoomed.belowMin, false);
  assert.equal(zoomed.belowRecommended, true); // 1200x400 < 1800x600

  // Low-res banner 900x300 -> warns < 1024x341 and outputs 900x300 without upscaling
  const lowBanner = media.computeCrop('banner', 900, 300, { zoom: 1, panX: 0, panY: 0 });
  assert.equal(lowBanner.belowMin, true);
  assert.equal(lowBanner.outWidth, 900);
  assert.equal(lowBanner.outHeight, 300);
  assert.match(lowBanner.warnings[0], /1024 × 341/);
});

/* =========================================================================
   2. Binary Inspection, PNG Transparency Preservation & Animated GIF Pipeline
   ========================================================================= */

test('media.inspect validates real binary headers, detects PNG alpha & GIF animation, and rejects spoofed MIME files', async () => {
  const { media } = createMediaEnv();

  const rgbaBytes = makeRgbaPng(1024, 1024, (x, y) => [255, 100, 80, x < 512 ? 0 : 255]);
  const pngFile = new File([rgbaBytes], 'avatar.png', { type: 'image/png' });
  const pngInfo = await media.inspect('avatar', pngFile);
  assert.equal(pngInfo.width, 1024);
  assert.equal(pngInfo.height, 1024);
  assert.equal(pngInfo.transparent, true);
  assert.equal(pngInfo.animated, false);

  const gifBytes = makeAnimatedGif(1800, 600, [
    { delay: 8, transparent: true, colorIndex: 1 },
    { delay: 12, transparent: true, colorIndex: 2 },
    { delay: 10, transparent: true, colorIndex: 3 }
  ], 0);
  const gifFile = new File([gifBytes], 'banner.gif', { type: 'image/gif' });
  const gifInfo = await media.inspect('banner', gifFile);
  assert.equal(gifInfo.width, 1800);
  assert.equal(gifInfo.height, 600);
  assert.equal(gifInfo.animated, true);
  assert.equal(gifInfo.frames, 3);
  assert.equal(gifInfo.loops, 0);
  assert.equal(gifInfo.transparent, true);

  // Spoofed extension/content: JPEG bytes named .png must be rejected
  const spoofed = new File([makeFakeJpegHeader(800, 800)], 'fake.png', { type: 'image/png' });
  await assert.rejects(() => media.inspect('avatar', spoofed), /rusak atau isinya tidak sesuai/);
});

test('Worker crops and optimizes transparent PNG avatar (1:1) & PNG banner (3:1) via Oxipng WASM while preserving RGBA transparency', async () => {
  const worker = await createWorkerHarness();

  // 1:1 Transparent PNG Avatar cropped to 600x600
  const avatarPng = makeRgbaPng(800, 600, (x, y) => (x < 400 ? [0, 0, 0, 0] : [216, 74, 58, 255]));
  const avatarRes = await worker.runJob({
    file: new File([avatarPng], 'alpha-pfp.png', { type: 'image/png' }),
    kind: 'avatar',
    limit: 500 * 1024,
    crop: { x: 100, y: 0, width: 600, height: 600, outWidth: 600, outHeight: 600 }
  });
  assert.equal(avatarRes.result.type, 'image/png', 'transparent avatar stays PNG, never flattened to JPEG');
  assert.ok(avatarRes.result.size <= 500 * 1024);
  const avMeta = decodeRgbaPngHeaderAndAlpha(new Uint8Array(await avatarRes.result.arrayBuffer()));
  assert.equal(avMeta.width, 600);
  assert.equal(avMeta.height, 600);
  assert.ok(avMeta.colorType === 6 || avMeta.colorType === 4 || avMeta.hasTrns, 'alpha channel preserved after Oxipng optimization');

  // 3:1 Transparent PNG Banner cropped from 1200x600 -> 1200x400
  const bannerPng = makeRgbaPng(1200, 600, (x, y) => (y < 200 ? [0, 0, 0, 0] : [98, 207, 148, 255]));
  const bannerRes = await worker.runJob({
    file: new File([bannerPng], 'alpha-banner.png', { type: 'image/png' }),
    kind: 'banner',
    limit: 1024 * 1024,
    crop: { x: 0, y: 100, width: 1200, height: 400, outWidth: 1200, outHeight: 400 }
  });
  assert.equal(bannerRes.result.type, 'image/png');
  assert.ok(bannerRes.result.size <= 1024 * 1024);
  const bnMeta = decodeRgbaPngHeaderAndAlpha(new Uint8Array(await bannerRes.result.arrayBuffer()));
  assert.equal(bnMeta.width, 1200);
  assert.equal(bnMeta.height, 400);
  assert.ok(bnMeta.colorType === 6 || bnMeta.colorType === 4 || bnMeta.hasTrns, 'banner transparency preserved');
});

test('Worker crops & scales multi-frame animated GIF banner via Gifsicle WASM across all frames, preserving frame count, delays, transparency & loop count', async () => {
  const worker = await createWorkerHarness();

  // 1500x700 3-frame animated GIF with distinct delays [7, 14, 9] and infinite loop (0), cropped to 3:1 (1500x500 -> resized 1200x400)
  const gifBytes = makeAnimatedGif(1500, 700, [
    { delay: 7, transparent: true, pixelFn: (x, y) => (x + y) % 2 === 0 ? 0 : 1 },
    { delay: 14, transparent: true, pixelFn: (x, y) => (x < 750 ? 2 : 0) },
    { delay: 9, transparent: true, pixelFn: (x, y) => (y > 250 ? 3 : 0) }
  ], 0);

  const before = worker.gifInfo(gifBytes);
  assert.deepEqual([...before.delays], [7, 14, 9]);
  assert.equal(before.loops, 0);

  const out = await worker.runJob({
    file: new File([gifBytes], 'animated-banner.gif', { type: 'image/gif' }),
    kind: 'banner',
    limit: 1.5 * 1024 * 1024,
    crop: { x: 0, y: 100, width: 1500, height: 500, outWidth: 1200, outHeight: 400 }
  });

  assert.equal(out.result.type, 'image/gif', 'animated GIF is never converted to a static image');
  assert.ok(out.result.size <= 1.5 * 1024 * 1024);
  const outBytes = new Uint8Array(await out.result.arrayBuffer());
  const after = worker.gifInfo(outBytes);
  assert.equal(after.width, 1200);
  assert.equal(after.height, 400);
  assert.deepEqual([...after.delays], [7, 14, 9], 'every frame and its exact delay timing preserved');
  assert.equal(after.loops, 0, 'loop count preserved');

  // Requirement 1-4: A 1024x576 animated GIF is accepted when its final 3:1 crop is 1024x341,
  // preserves animation/timing/transparency/looping, is NOT upscaled, and crops < 1024x341 are rejected.
  const gif1024Bytes = makeAnimatedGif(1024, 576, [
    { delay: 6, transparent: true, pixelFn: (x, y) => (x + y) % 3 === 0 ? 0 : 1 },
    { delay: 11, transparent: true, pixelFn: (x, y) => (x < 512 ? 2 : 0) },
    { delay: 8, transparent: true, pixelFn: (x, y) => (y > 200 ? 3 : 0) }
  ], 0);
  const out1024 = await worker.runJob({
    file: new File([gif1024Bytes], 'banner-1024x576.gif', { type: 'image/gif' }),
    kind: 'banner',
    limit: 1.5 * 1024 * 1024,
    crop: { x: 0, y: 118, width: 1024, height: 341, outWidth: 1024, outHeight: 341 }
  });
  assert.equal(out1024.result.type, 'image/gif');
  const after1024 = worker.gifInfo(new Uint8Array(await out1024.result.arrayBuffer()));
  assert.equal(after1024.width, 1024, 'output width stays 1024 without upscaling');
  assert.equal(after1024.height, 341, 'output height stays 341 without upscaling');
  assert.deepEqual([...after1024.delays], [6, 11, 8], 'all 3 frames and delays preserved on 1024x341 crop');
  assert.equal(after1024.loops, 0, 'looping preserved');

  // Cropping below 1024x341 is rejected by the worker
  await assert.rejects(
    () => worker.runJob({
      file: new File([gif1024Bytes], 'banner-too-small-crop.gif', { type: 'image/gif' }),
      kind: 'banner',
      limit: 1.5 * 1024 * 1024,
      crop: { x: 62, y: 138, width: 900, height: 300, outWidth: 900, outHeight: 300 }
    }),
    /1024 × 341/
  );
});

/* =========================================================================
   3. Interactive Editor UI Controller: PFP & Banner Modes, Previews, Cancel,
      Failed Upload Recovery & Zero-Premature-Upload Guarantee
   ========================================================================= */

function makeDomEnv(extraOpts = {}) {
  const elements = {};
  const listenersByEl = new Map();

  function makeEl(id, tag = 'DIV') {
    const classSet = new Set();
    const attrs = {};
    const listeners = {};
    const children = [];
    const el = {
      id,
      tagName: tag,
      value: '',
      textContent: '',
      hidden: false,
      disabled: false,
      open: false,
      files: [],
      dataset: {},
      style: {
        setProperty(k, v) { this[k] = v; }
      },
      classList: {
        add: (...cs) => cs.forEach(c => classSet.add(c)),
        remove: (...cs) => cs.forEach(c => classSet.delete(c)),
        toggle: (c, force) => {
          const on = force === undefined ? !classSet.has(c) : !!force;
          if (on) classSet.add(c); else classSet.delete(c);
          return on;
        },
        contains: c => classSet.has(c)
      },
      setAttribute(k, v) { attrs[k] = String(v); },
      getAttribute(k) { return k in attrs ? attrs[k] : (k === 'src' && this.src ? this.src : null); },
      removeAttribute(k) { delete attrs[k]; if (k === 'src') this.src = ''; },
      addEventListener(type, fn) { (listeners[type] = listeners[type] || []).push(fn); },
      dispatchEvent(ev) {
        ev.target = ev.target || el;
        ev.preventDefault = ev.preventDefault || (() => { ev.defaultPrevented = true; });
        (listeners[ev.type] || []).forEach(fn => fn(ev));
        return !ev.defaultPrevented;
      },
      click() { el.dispatchEvent({ type: 'click', target: el }); },
      focus() { el._focused = true; },
      showModal() { el.open = true; },
      close() { el.open = false; el.dispatchEvent({ type: 'close', target: el }); },
      replaceChildren(...nodes) { children.length = 0; children.push(...nodes); if (!nodes.length) el.textContent = ''; },
      querySelector(sel) {
        if (sel === 'img') return children.find(c => c.tagName === 'IMG') || null;
        if (sel === 'details') return getEl('pf-details');
        if (sel === '.pf-scroll') return getEl('pf-scroll');
        if (sel === '.me-body') return getEl('me-body');
        return null;
      },
      querySelectorAll: () => [],
      closest(sel) {
        if (sel === '[data-device]' && el.dataset.device) return el;
        return null;
      },
      getBoundingClientRect: () => el._rect || { left: 0, top: 0, width: 300, height: 100 },
      _listeners: listeners,
      _attrs: attrs,
      _children: children
    };
    listenersByEl.set(el, listeners);
    return el;
  }

  function getEl(id) {
    if (!elements[id]) elements[id] = makeEl(id);
    return elements[id];
  }

  // Build `.pf-media` slots inside `#profile-modal`
  function buildPfSlot(kind) {
    const row = makeEl('pf-media-' + kind);
    row.dataset.kind = kind;
    const parts = {
      'input': makeEl('pf-' + kind + '-input', 'INPUT'),
      '.pf-job': makeEl('pf-' + kind + '-job'),
      '.pf-filename': makeEl('pf-' + kind + '-filename'),
      '.pf-sizes': makeEl('pf-' + kind + '-sizes'),
      'progress': makeEl('pf-' + kind + '-progress', 'PROGRESS'),
      '.pf-state': makeEl('pf-' + kind + '-state'),
      '[data-action="edit"]': makeEl('pf-' + kind + '-edit', 'BUTTON'),
      '[data-action="select"]': makeEl('pf-' + kind + '-select', 'BUTTON'),
      '[data-action="remove"]': makeEl('pf-' + kind + '-remove', 'BUTTON'),
      '[data-action="cancel"]': makeEl('pf-' + kind + '-cancel', 'BUTTON')
    };
    row.querySelector = sel => parts[sel] || null;
    row._parts = parts;
    return row;
  }

  const avatarRow = buildPfSlot('avatar');
  const bannerRow = buildPfSlot('banner');
  const profileModal = getEl('profile-modal');
  profileModal.querySelectorAll = sel => (sel === '.pf-media' ? [avatarRow, bannerRow] : []);
  getEl('pf-swatches').querySelectorAll = () => [];

  const desktopBtn = makeEl('me-dev-desktop', 'BUTTON');
  desktopBtn.dataset.device = 'desktop';
  const mobileBtn = makeEl('me-dev-mobile', 'BUTTON');
  mobileBtn.dataset.device = 'mobile';
  getEl('me-device-toggle').querySelectorAll = () => [desktopBtn, mobileBtn];
  getEl('me-stage')._rect = { left: 0, top: 0, width: 420, height: 320 };
  getEl('me-crop-frame')._rect = { left: 88, top: 38, width: 244, height: 244 };
  getEl('me-circle-preview')._rect = { left: 0, top: 0, width: 108, height: 108 };
  getEl('me-banner-viewport')._rect = { left: 0, top: 0, width: 312, height: 104 };

  const baseEnv = createMediaEnv();
  const toasts = [];
  let prepareCalls = 0;

  // Mock Worker for prepare() inside editor UI tests
  baseEnv.ctx.Worker = class {
    postMessage(job) {
      prepareCalls++;
      this.job = job;
      setImmediate(() => {
        if (extraOpts.workerError) {
          this.onmessage({ data: { error: extraOpts.workerError } });
          return;
        }
        if (extraOpts.hangWorker) return; // stays in processing state until aborted!
        this.onmessage({ data: { value: 50, message: 'Mengoptimalkan…' } });
        const outType = job.file.type === 'image/webp' ? 'image/png' : job.file.type;
        const outBlob = extraOpts.resultBlob || new Blob(['optimized-binary'], { type: outType });
        this.onmessage({ data: { result: outBlob } });
      });
    }
    terminate() {}
  };
  baseEnv.ctx.OffscreenCanvas = function () {};
  baseEnv.ctx.createImageBitmap = async () => ({ close() {} });

  if (extraOpts.failUpload) {
    baseEnv.ctx.caStorageUpload = async () => {
      throw new Error('Storage network failure');
    };
  }

  Object.assign(baseEnv.ctx, {
    document: {
      getElementById: getEl,
      createElement: tag => makeEl('', tag.toUpperCase())
    },
    URL: Object.assign(URL, {
      createObjectURL: () => 'blob:https://chiroot.app/' + Math.random().toString(36).slice(2),
      revokeObjectURL: () => {}
    }),
    requestAnimationFrame: fn => fn(),
    addEventListener() {},
    initials: s => String(s || '?').slice(0, 2).toUpperCase(),
    showToast: m => toasts.push(m),
    consumeClientRateLimit: () => true,
    RATE_LIMITS: { profileSave: {} },
    caAccountRemember() {},
    caRenderTopbar() {},
    caRenderGreeting() {},
    caFireHook() {}
  });

  vm.runInContext(fs.readFileSync('js/profile-editor.js', 'utf8'), baseEnv.ctx);

  return {
    ctx: baseEnv.ctx,
    media: baseEnv.media,
    profile: baseEnv.profile,
    events: baseEnv.events,
    getEl,
    avatarRow,
    bannerRow,
    desktopBtn,
    mobileBtn,
    toasts,
    getPrepareCalls: () => prepareCalls
  };
}

const flushAsync = async (n = 10) => {
  for (let i = 0; i < n; i++) await new Promise(r => setImmediate(r));
};

test('PFP & Banner editors support zoom, keyboard pan, Desktop/Mobile preview toggle, Reset, and Cancel with zero Supabase uploads', async () => {
  const env = makeDomEnv();

  // 1. Open Banner Editor directly from Settings > Account ("standalone" mode)
  env.ctx.caOpenMediaEditor('banner', 'standalone');
  assert.equal(env.getEl('media-editor-modal').open, true);
  assert.equal(env.getEl('me-title').textContent, 'Edit Banner Profil');
  assert.match(env.getEl('me-subtitle').textContent, /1024 × 341 px/);
  assert.match(env.getEl('me-subtitle').textContent, /1800 × 600 px/);
  assert.equal(env.getEl('me-device-toggle').hidden, false, 'Banner editor shows Desktop/Mobile preview switcher');

  // Load a 1024x576 animated GIF -> final 3:1 crop is 1024x341 (meets 1024x341 min after cropping, Save Changes enabled!)
  const gif1024Bytes = makeAnimatedGif(1024, 576, [
    { delay: 8, transparent: true, colorIndex: 1 },
    { delay: 10, transparent: true, colorIndex: 2 }
  ], 0);
  env.getEl('me-file-input').files = [new File([gif1024Bytes], 'banner-16x9.gif', { type: 'image/gif' })];
  env.getEl('me-file-input').dispatchEvent({ type: 'change' });
  await flushAsync();
  assert.match(env.getEl('me-meta-orig').textContent, /1024 × 576 px/);
  assert.match(env.getEl('me-meta-out').textContent, /1024 × 341 px \(3:1\)/);
  assert.equal(env.getEl('me-save').disabled, false, '1024x576 GIF with 1024x341 crop is accepted');

  // Zooming in on 1024x576 drops crop below 1024x341 -> Save Changes disables with clear post-crop warning
  env.getEl('me-zoom-in').click();
  assert.equal(env.getEl('me-save').disabled, true, 'Save disabled when current zoom drops crop below 1024x341');
  assert.match(env.getEl('me-warning').textContent, /1024 × 341/);
  env.getEl('me-reset').click();
  assert.equal(env.getEl('me-save').disabled, false, 'Resetting zoom back to 1024x341 re-enables Save Changes');

  // Load a 1500x500 (below rec 1800x600, above min 1024x341) animated GIF
  const gifBytes = makeAnimatedGif(1500, 500, [
    { delay: 8, transparent: true, colorIndex: 1 },
    { delay: 8, transparent: true, colorIndex: 2 }
  ], 0);
  const file = new File([gifBytes], 'synthwave.gif', { type: 'image/gif' });
  env.getEl('me-file-input').files = [file];
  env.getEl('me-file-input').dispatchEvent({ type: 'change' });
  await flushAsync();

  assert.equal(env.getEl('me-workspace').hidden, false);
  assert.match(env.getEl('me-meta-orig').textContent, /1500 × 500 px/);
  assert.match(env.getEl('me-meta-out').textContent, /1500 × 500 px \(3:1\)/);
  assert.equal(env.getEl('me-meta-anim-row').hidden, false);
  assert.match(env.getEl('me-meta-anim').textContent, /2 frame/);
  assert.equal(env.getEl('me-warning').hidden, false, 'warns when below recommended 1800x600');

  // Switch between Desktop and Mobile banner preview modes
  assert.equal(env.getEl('me-live-banner-card').dataset.device, 'desktop');
  env.getEl('me-device-toggle').dispatchEvent({ type: 'click', target: env.mobileBtn });
  assert.equal(env.getEl('me-live-banner-card').dataset.device, 'mobile');
  assert.match(env.getEl('me-banner-mode-caption').textContent, /Mobile/);

  // Zoom in & keyboard pan, verify Reset enables and restores defaults
  assert.equal(env.getEl('me-reset').disabled, true);
  env.getEl('me-zoom-in').click();
  env.getEl('me-stage').dispatchEvent({ type: 'keydown', key: 'ArrowRight' });
  env.getEl('me-stage').dispatchEvent({ type: 'keydown', key: 'ArrowDown' });
  assert.equal(env.getEl('me-reset').disabled, false);
  assert.notEqual(env.getEl('me-zoom-val').textContent, '100%');

  env.getEl('me-reset').click();
  assert.equal(env.getEl('me-zoom-val').textContent, '100%');
  assert.equal(env.getEl('me-reset').disabled, true);

  // Cancel closes editor and performs ZERO Worker or Supabase calls
  env.getEl('me-cancel').click();
  assert.equal(env.getEl('media-editor-modal').open, false);
  assert.equal(env.getPrepareCalls(), 0);
  assert.deepEqual(env.events, [], 'cancelled edit uploads nothing');
});

test('Accidental dialog close is blocked while processing, and failed upload preserves existing profile image & banner', async () => {
  // Hang worker first to verify accidental Escape/close protection while processing
  const hanging = makeDomEnv({ hangWorker: true });
  hanging.ctx.caOpenMediaEditor('avatar', 'standalone');
  const pngFile = new File([makeRgbaPng(1024, 1024)], 'pfp.png', { type: 'image/png' });
  hanging.getEl('me-file-input').files = [pngFile];
  hanging.getEl('me-file-input').dispatchEvent({ type: 'change' });
  await flushAsync();

  hanging.getEl('me-form').dispatchEvent({ type: 'submit' });
  await flushAsync(2);
  assert.equal(hanging.getEl('me-close').disabled, true, 'close X disabled while processing');

  // Attempt Escape cancel event -> dialog stays open with guidance message
  hanging.getEl('media-editor-modal').dispatchEvent({ type: 'cancel' });
  assert.equal(hanging.getEl('media-editor-modal').open, true, 'Escape prevented from accidentally closing active processing');

  // Explicit Cancel button aborts processing cleanly without closing or losing image state
  hanging.getEl('me-cancel').click();
  await flushAsync();
  assert.deepEqual(hanging.events, [], 'aborted processing never uploads');

  // Failed Supabase upload preserves existing profile pfp & banner_path
  const failing = makeDomEnv({ failUpload: true });
  const origPfp = failing.profile.pfp;
  const origBanner = failing.profile.banner_path;
  failing.ctx.caOpenMediaEditor('avatar', 'standalone');
  failing.getEl('me-file-input').files = [pngFile];
  failing.getEl('me-file-input').dispatchEvent({ type: 'change' });
  await flushAsync();

  failing.getEl('me-form').dispatchEvent({ type: 'submit' });
  await flushAsync(15);

  assert.equal(failing.ctx.ChirootAuth.profile.pfp, origPfp, 'existing avatar preserved on upload failure');
  assert.equal(failing.ctx.ChirootAuth.profile.banner_path, origBanner, 'existing banner preserved on upload failure');
  assert.equal(failing.getEl('media-editor-modal').open, true, 'editor stays open so user can retry');
  assert.equal(failing.getEl('me-status').classList.contains('error'), true);
});

test('Edit Profile draft mode keeps edited PFP & Banner local until Save Profile, then persists atomically', async () => {
  const env = makeDomEnv();
  env.ctx.caOpenProfileModal();
  assert.equal(env.getEl('profile-modal').open, true);

  // Select avatar inside Edit Profile -> opens 1:1 editor in draft mode
  const pfpFile = new File([makeRgbaPng(1024, 1024)], 'new-avatar.png', { type: 'image/png' });
  env.avatarRow._parts['input'].files = [pfpFile];
  env.avatarRow._parts['input'].dispatchEvent({ type: 'change' });
  await flushAsync();

  assert.equal(env.getEl('media-editor-modal').open, true);
  assert.equal(env.getEl('me-save').textContent, 'Apply Crop');

  // Confirm crop in draft mode -> optimizes locally, updates Edit Profile preview, ZERO network calls!
  env.getEl('me-form').dispatchEvent({ type: 'submit' });
  await flushAsync(12);

  assert.equal(env.getEl('media-editor-modal').open, false);
  assert.deepEqual(env.events, [], 'applying crop in Edit Profile does NOT upload before Save Profile');
  assert.equal(env.avatarRow._parts['[data-action="edit"]'].hidden, false, 'Re-edit button appears for staged draft');

  // Now submit Edit Profile form -> uploads once to owner-scoped path and PATCHes profile
  env.getEl('pf-form').dispatchEvent({ type: 'submit' });
  await flushAsync(15);

  assert.equal(env.events[0].op, 'upload');
  assert.match(env.events[0].path, /^user-1\/profile\/avatar-[0-9a-f]{32}\.png$/);
  assert.equal(env.events[1].op, 'PATCH');
  assert.equal(env.ctx.ChirootAuth.profile.pfp, 'https://supabase.test/storage/v1/object/public/chiroot-crate/' + env.events[0].path);
});

test('Pointer drag-to-reposition, wheel zoom, standalone Save Changes persistence, oversized rejection, and GIF failure handling', async () => {
  // 1. Standalone PFP drag-to-reposition + wheel zoom + Save Changes persistence
  const env = makeDomEnv({ resultBlob: new Blob(['jpeg-avatar-bytes'], { type: 'image/jpeg' }) });
  env.ctx.caOpenMediaEditor('avatar', 'standalone');
  assert.equal(env.getEl('me-title').textContent, 'Edit Foto Profil');
  assert.equal(env.getEl('me-save').textContent, 'Save Changes');

  const widePng = new File([makeRgbaPng(1600, 1024)], 'wide-portrait.png', { type: 'image/png' });
  env.getEl('me-file-input').files = [widePng];
  env.getEl('me-file-input').dispatchEvent({ type: 'change' });
  await flushAsync();

  // Drag left by 80px -> pans crop box right; wheel up -> zooms in
  env.getEl('me-stage').dispatchEvent({ type: 'pointerdown', button: 0, pointerId: 1, clientX: 200, clientY: 160 });
  env.getEl('me-stage').dispatchEvent({ type: 'pointermove', pointerId: 1, clientX: 120, clientY: 160 });
  env.getEl('me-stage').dispatchEvent({ type: 'pointerup', pointerId: 1 });
  env.getEl('me-stage').dispatchEvent({ type: 'wheel', deltaY: -100 });
  assert.equal(env.getEl('me-reset').disabled, false, 'drag & wheel updated transform');

  // Confirm Save Changes in standalone mode -> uploads once & updates ChirootAuth.profile
  env.getEl('me-form').dispatchEvent({ type: 'submit' });
  await flushAsync(15);

  assert.equal(env.getEl('media-editor-modal').open, false);
  assert.equal(env.events[0].op, 'upload');
  assert.match(env.events[0].path, /^user-1\/profile\/avatar-[0-9a-f]{32}\.jpg$/);
  assert.equal(env.events[1].op, 'PATCH');
  assert.ok(env.toasts.includes('Foto profil berhasil diperbarui.'));

  // 2. Oversized file (>5 MB avatar, >15 MB GIF banner) rejected immediately before opening workspace
  const tooBigAvatar = new File([new Uint8Array(5 * 1024 * 1024 + 10)], 'huge.png', { type: 'image/png' });
  env.ctx.caOpenMediaEditor('avatar', 'standalone');
  env.getEl('me-file-input').files = [tooBigAvatar];
  env.getEl('me-file-input').dispatchEvent({ type: 'change' });
  await flushAsync();
  assert.equal(env.getEl('me-workspace').hidden, true);
  assert.match(env.getEl('me-status').textContent, /5 MB/);

  // 3. GIF worker optimization failure shows friendly error and preserves existing banner
  const gifFailEnv = makeDomEnv({ workerError: 'Animasi tidak bisa dipertahankan. Pilih GIF lain.' });
  const existingBanner = gifFailEnv.profile.banner_path;
  gifFailEnv.ctx.caOpenMediaEditor('banner', 'standalone');
  const gifBytes = makeAnimatedGif(1800, 600, [
    { delay: 6, transparent: true, colorIndex: 1 },
    { delay: 6, transparent: true, colorIndex: 2 }
  ], 0);
  gifFailEnv.getEl('me-file-input').files = [new File([gifBytes], 'tricky.gif', { type: 'image/gif' })];
  gifFailEnv.getEl('me-file-input').dispatchEvent({ type: 'change' });
  await flushAsync();

  gifFailEnv.getEl('me-form').dispatchEvent({ type: 'submit' });
  await flushAsync(12);

  assert.equal(gifFailEnv.getEl('media-editor-modal').open, true);
  assert.match(gifFailEnv.getEl('me-status').textContent, /Animasi tidak bisa dipertahankan/);
  assert.equal(gifFailEnv.ctx.ChirootAuth.profile.banner_path, existingBanner, 'existing banner untouched on GIF error');
  assert.deepEqual([...gifFailEnv.events], [], 'zero network writes on GIF optimization error');
});
