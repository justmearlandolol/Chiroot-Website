/* One worker per selection. Terminating it releases the codec heap and cancels
   synchronous WASM, even in the middle of a long compression pass. */
'use strict';

const invalid = 'Gambar rusak atau isinya tidak sesuai dengan format file.';
const tooLarge = 'Resolusi atau panjang animasi terlalu besar untuk diproses dengan aman. Pilih gambar yang lebih kecil.';
const progress = (value, message, preview = false) => self.postMessage({ value, message, preview });
const text = (bytes, start, length) => String.fromCharCode(...bytes.subarray(start, start + length));

function dimensions(width, height) {
  if (!width || !height) throw new Error(invalid);
  if (width > 16384 || height > 16384 || width * height > 24 * 1024 * 1024) throw new Error(tooLarge);
  return { width, height };
}

// Read dimensions before allocating a bitmap, including for highly compressed input.
function stillDimensions(bytes, type) {
  const data = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (type === 'image/png' && data.getUint32(0) === 0x89504e47 && data.getUint32(4) === 0x0d0a1a0a && text(bytes, 12, 4) === 'IHDR') {
    return dimensions(data.getUint32(16), data.getUint32(20));
  }
  if (type === 'image/webp' && text(bytes, 0, 4) === 'RIFF' && text(bytes, 8, 4) === 'WEBP') {
    const format = text(bytes, 12, 4);
    if (format === 'VP8 ') return dimensions(data.getUint16(26, true) & 0x3fff, data.getUint16(28, true) & 0x3fff);
    if (format === 'VP8L') {
      const bits = data.getUint32(21, true);
      return dimensions((bits & 0x3fff) + 1, ((bits >>> 14) & 0x3fff) + 1);
    }
    if (format === 'VP8X') return dimensions((data.getUint32(24, true) & 0xffffff) + 1, (data.getUint32(26, true) >>> 8) + 1);
  }
  if (type === 'image/jpeg' && data.getUint16(0) === 0xffd8) {
    let i = 2;
    while (i + 8 < bytes.length && bytes[i] === 255) {
      while (bytes[i] === 255) i++;
      const marker = bytes[i++];
      if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) {
        return dimensions(data.getUint16(i + 5), data.getUint16(i + 3));
      }
      const n = data.getUint16(i);
      if (n < 2 || marker === 0xda) break;
      i += n;
    }
  }
  throw new Error(invalid);
}

// Walk GIF blocks, not raw byte patterns: compressed pixels can contain markers.
// Verify the complete timing sequence and loop count again after each CLI run.
function gifInfo(bytes) {
  if (!/^GIF8[79]a$/.test(text(bytes, 0, 6))) throw new Error(invalid);
  const u16 = i => bytes[i] | bytes[i + 1] << 8;
  const table = packed => packed & 128 ? 6 << (packed & 7) : 0;
  const { width, height } = dimensions(u16(6), u16(8));
  const delays = [];
  let i = 13 + table(bytes[10]), delay = 0, loops = null;
  while (i < bytes.length) {
    const marker = bytes[i++];
    if (marker === 0x3b && delays.length) return { width, height, delays, loops };
    if (marker === 0x2c) {
      const w = u16(i + 4), h = u16(i + 6);
      if (!w || !h || u16(i) + w > width || u16(i + 2) + h > height) throw new Error(invalid);
      delays.push(delay);
      delay = 0;
      if (delays.length > 600 || width * height * delays.length > 96000000) throw new Error(tooLarge);
      i += 10 + table(bytes[i + 8]); // image descriptor, local palette, LZW code size
    } else if (marker === 0x21) {
      const label = bytes[i++];
      if (label === 0xf9 && bytes[i] === 4) delay = u16(i + 2);
      if (label === 0xff && /^(NETSCAPE2.0|ANIMEXTS1.0)$/.test(text(bytes, i + 1, 11))) loops = u16(i + 14);
    } else throw new Error(invalid);
    while (i < bytes.length && bytes[i]) i += 1 + bytes[i];
    i++;
  }
  throw new Error(invalid);
}

async function runGifsicle(input, options, wasmBinary) {
  // Fresh instance: the standalone CLI has process-global state between runs.
  const cli = await createGifsicle({ wasmBinary, printErr() {} });
  cli.FS.writeFile('/in.gif', input);
  const args = ['gifsicle', '-O3', '-Okeep-empty', '--no-comments', '--no-names', '--no-extensions', ...options, '-o', '/out.gif', '/in.gif'];
  const argv = cli._malloc(4 * (args.length + 1));
  const pointers = args.map(arg => cli.stringToNewUTF8(arg));
  try {
    pointers.forEach((p, i) => cli.setValue(argv + i * 4, p, 'i32'));
    cli.setValue(argv + args.length * 4, 0, 'i32');
    const status = cli._run_gifsicle(args.length, argv);
    if (status) throw new Error(invalid);
    return cli.FS.readFile('/out.gif');
  } finally {
    pointers.forEach(p => cli._free(p));
    cli._free(argv);
  }
}

async function gif(bytes, limit) {
  const original = gifInfo(bytes);
  progress(15, 'Menyiapkan animasi…', original.width * original.height * original.delays.length <= 16000000);
  importScripts('vendor/gifsicle/gifsicle.js');
  const response = await fetch('vendor/gifsicle/gifsicle.wasm');
  if (!response.ok) throw new Error('Pengoptimal GIF tidak dapat dimuat. Coba lagi.');
  const binary = await response.arrayBuffer();
  const palette = ['--colors', '192', '--lossy=24'];
  const passes = [[], palette];
  // Only downsize when lossless and palette optimizations both miss the goal.
  for (const scale of [0.82, 0.66, 0.52]) {
    const w = Math.round(original.width * scale), h = Math.round(original.height * scale);
    if (Math.max(w, h) < 640 || Math.min(w, h) < 96) break;
    passes.push([...palette, '--resize-method', 'mix', '--resize-fit', `${w}x${h}`]);
  }
  let best;
  for (let i = 0; i < passes.length; i++) {
    progress(24 + i * 16, ['Mengoptimalkan frame GIF…', 'Menyesuaikan palet warna…'][i] || 'Menyesuaikan resolusi GIF…');
    const result = await runGifsicle(bytes, passes[i], binary);
    const check = gifInfo(result);
    if (check.loops !== original.loops || check.delays.length !== original.delays.length ||
        check.delays.some((delay, index) => delay !== original.delays[index])) continue;
    if (!best || result.length < best.length) best = result;
    if (best.length <= limit) break;
  }
  if (!best) throw new Error('Animasi tidak bisa dipertahankan. Pilih GIF lain.');
  return new Blob([best], { type: 'image/gif' });
}

// Keep color management, palettes, and tRNS transparency; omit text, EXIF and timestamps.
function stripPngMetadata(bytes) {
  const data = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let end = 8;
  for (let i = 8; i + 12 <= bytes.length;) {
    const next = i + 12 + data.getUint32(i);
    if (next > bytes.length) throw new Error(invalid);
    const name = text(bytes, i + 4, 4);
    if (name === 'acTL') throw new Error('Untuk banner animasi, pilih GIF, bukan APNG.');
    if (!['tEXt', 'zTXt', 'iTXt', 'eXIf', 'tIME'].includes(name)) {
      bytes.copyWithin(end, i, next);
      end += next - i;
    }
    if (name === 'IEND') return bytes.subarray(0, end);
    i = next;
  }
  throw new Error(invalid);
}

function draw(bitmap, scale, avatar) {
  const { width, height } = bitmap;
  const side = Math.min(width, height);
  const w = avatar ? Math.min(side, 512) : Math.max(1, Math.round(width * scale));
  const h = avatar ? w : Math.max(1, Math.round(height * scale));
  const canvas = new OffscreenCanvas(w, h);
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error(tooLarge);
  ctx.imageSmoothingQuality = 'high';
  if (avatar) {
    ctx.drawImage(bitmap, (width - side) / 2, (height - side) / 2, side, side, 0, 0, w, h);
  } else {
    ctx.drawImage(bitmap, 0, 0, w, h);
  }
  return canvas;
}

async function photo(bitmap, type, limit) {
  const canvas = draw(bitmap, 1, true);
  // Keep alpha in transparent PNG/WebP crops. Use a compact JPEG for opaque
  // photos; the shared bucket already supports both output formats.
  const { width, height } = canvas;
  const transparent = type !== 'image/jpeg' && canvas.getContext('2d').getImageData(0, 0, width, height)
    .data.some((value, i) => i % 4 === 3 && value !== 255);
  if (!transparent) {
    progress(70, 'Mengoptimalkan foto…');
    const jpeg = await canvas.convertToBlob({ type: 'image/jpeg', quality: 0.92 });
    return jpeg.size <= limit ? jpeg : canvas.convertToBlob({ type: 'image/jpeg', quality: 0.8 });
  }
  const image = await canvas.convertToBlob({ type: 'image/png' });
  if (image.size <= limit) return image;
  return png(new Uint8Array(await image.arrayBuffer()), canvas, limit, 320);
}

async function png(bytes, size, limit, minEdge = 800) {
  const clean = stripPngMetadata(bytes);
  const { width, height } = size;
  progress(35, 'Mengoptimalkan PNG…', minEdge === 800 && width * height <= 4000000);
  const codec = await import('./vendor/oxipng/squoosh_oxipng.js');
  await codec.default();
  const compress = (data, level) => new Blob([codec.optimise(data, level, false, false)], { type: 'image/png' });
  let best;
  let scale = Math.min(1, 2400 / width, 1600 / height);
  if (scale === 1) {
    best = compress(clean, 2);
    if (best.size <= limit) return best;
    progress(42, 'Mengompresi ulang tanpa mengurangi resolusi…');
    const next = compress(clean, 4);
    if (next.size < best.size) best = next;
    if (best.size <= limit) return best;
  }
  const bitmap = await createImageBitmap(new Blob([clean], { type: 'image/png' }));
  try {
    const floor = Math.min(scale, Math.max(0.4 * scale, minEdge / Math.max(width, height)));
    for (let i = 0; i < 4; i++) {
      if (best) {
        if (scale <= floor) break;
        scale = Math.max(floor, scale * Math.min(0.88, Math.sqrt(limit / best.size) * 0.95));
      }
      progress(53 + i * 12, 'Menyesuaikan resolusi PNG…');
      const raster = await draw(bitmap, scale, false).convertToBlob({ type: 'image/png' });
      const output = compress(new Uint8Array(await raster.arrayBuffer()), 2);
      if (!best || output.size < best.size) best = output;
      if (best.size <= limit) break;
    }
    return best;
  } finally { bitmap.close(); }
}

self.onmessage = async ({ data: { file, kind, limit } }) => {
  try {
    const bytes = new Uint8Array(await file.arrayBuffer());
    if (bytes.length < 24) throw new Error(invalid);
    let result;
    if (file.type === 'image/gif') {
      result = await gif(bytes, limit);
    } else {
      const size = stillDimensions(bytes, file.type);
      if (kind === 'avatar') {
        progress(30, 'Menyiapkan foto…', size.width * size.height <= 4000000);
        const bitmap = await createImageBitmap(file);
        try { result = await photo(bitmap, file.type, limit); }
        finally { bitmap.close(); }
      } else {
        result = await png(bytes, size, limit);
      }
    }
    self.postMessage({ result });
  } catch (err) {
    const message = err.constructor === Error ? err.message : 'Gambar gagal diproses. Coba gambar lain atau resolusi yang lebih kecil.';
    self.postMessage({ error: message });
  }
};
