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

function sanitizeCrop(crop, width, height, avatar) {
  if (!crop || typeof crop !== 'object') return null;
  const x = Math.max(0, Math.min(width - 1, Math.round(Number(crop.x) || 0)));
  const y = Math.max(0, Math.min(height - 1, Math.round(Number(crop.y) || 0)));
  const cw = Math.max(1, Math.min(width - x, Math.round(Number(crop.width) || width)));
  const ch = Math.max(1, Math.min(height - y, Math.round(Number(crop.height) || height)));
  if (!avatar && (cw < 1024 || ch < 341)) {
    throw new Error(`Resolusi banner setelah dipotong (${cw} × ${ch} px) di bawah minimum 1024 × 341 px.`);
  }
  const maxW = avatar ? 1024 : 1800;
  const maxH = avatar ? 1024 : 600;
  // Never upscale beyond actual cropped source dimensions.
  const outWidth = Math.max(1, Math.min(maxW, cw, Math.round(Number(crop.outWidth) || cw)));
  const outHeight = avatar ? outWidth : Math.max(1, Math.min(maxH, ch, Math.round(Number(crop.outHeight) || ch)));
  return { x, y, width: cw, height: ch, outWidth, outHeight };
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
  // Options (e.g. --crop, --resize) precede -O3 so crop/scale apply across all frames before optimization.
  const args = ['gifsicle', '--no-comments', '--no-names', '--no-extensions', ...options, '-O3', '-Okeep-empty', '-o', '/out.gif', '/in.gif'];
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

async function gif(bytes, limit, rawCrop) {
  const original = gifInfo(bytes);
  const crop = sanitizeCrop(rawCrop, original.width, original.height, false);
  progress(15, 'Menyiapkan animasi…', original.width * original.height * original.delays.length <= 16000000);
  if (typeof createGifsicle !== 'function') importScripts('vendor/gifsicle/gifsicle.js');
  const response = await fetch('vendor/gifsicle/gifsicle.wasm');
  if (!response.ok) throw new Error('Pengoptimal GIF tidak dapat dimuat. Coba lagi.');
  const binary = await response.arrayBuffer();

  const cropFlags = [];
  let targetW = original.width;
  let targetH = original.height;
  if (crop) {
    if (crop.x !== 0 || crop.y !== 0 || crop.width !== original.width || crop.height !== original.height) {
      cropFlags.push('--crop', `${crop.x},${crop.y}+${crop.width}x${crop.height}`, '--crop-transparency');
    }
    targetW = crop.outWidth;
    targetH = crop.outHeight;
  }

  const baseScaleFlags = (targetW !== (crop ? crop.width : original.width) || targetH !== (crop ? crop.height : original.height))
    ? ['--resize-method', 'mix', '--resize', `${targetW}x${targetH}`]
    : [];

  const palette = ['--colors', '192', '--lossy=24'];
  const passes = [
    [...cropFlags, ...baseScaleFlags],
    [...cropFlags, ...baseScaleFlags, ...palette]
  ];
  // Only downsize further when lossless and palette optimizations both miss the goal,
  // and never downsize cropped banners below the 1024 × 341 px minimum output floor.
  for (const scale of [0.85, 0.72, 0.58]) {
    const w = Math.round(targetW * scale), h = Math.round(targetH * scale);
    if (crop ? (w < 1024 || h < 341) : (Math.max(w, h) < 600 || Math.min(w, h) < 96)) break;
    passes.push([...cropFlags, ...palette, '--resize-method', 'mix', '--resize', `${w}x${h}`]);
  }
  let best;
  for (let i = 0; i < passes.length; i++) {
    progress(24 + i * 16, ['Mengoptimalkan frame GIF…', 'Menyesuaikan palet warna…'][i] || 'Menyesuaikan resolusi GIF…');
    const result = await runGifsicle(bytes, passes[i], binary);
    const check = gifInfo(result);
    if (crop && (check.width < 1024 || check.height < 341 || check.width > crop.width || check.height > crop.height)) continue;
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

function draw(bitmap, scale, avatar, rawCrop) {
  const { width, height } = bitmap;
  const crop = sanitizeCrop(rawCrop, width, height, avatar);
  if (crop) {
    const w = Math.max(1, Math.round(crop.outWidth * scale));
    const h = avatar ? w : Math.max(1, Math.round(crop.outHeight * scale));
    const canvas = new OffscreenCanvas(w, h);
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error(tooLarge);
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(bitmap, crop.x, crop.y, crop.width, crop.height, 0, 0, w, h);
    return canvas;
  }
  const side = Math.min(width, height);
  const w = avatar ? Math.min(side, 1024) : Math.max(1, Math.round(width * scale));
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

async function photo(bitmap, type, limit, rawCrop) {
  let canvas = draw(bitmap, 1, true, rawCrop);
  // Keep alpha in transparent PNG/WebP crops. Use a compact JPEG for opaque
  // photos; the shared bucket already supports both output formats.
  const { width, height } = canvas;
  const transparent = type !== 'image/jpeg' && canvas.getContext('2d').getImageData(0, 0, width, height)
    .data.some((value, i) => i % 4 === 3 && value !== 255);
  if (!transparent) {
    progress(70, 'Mengoptimalkan foto…');
    for (const quality of [0.92, 0.84, 0.74]) {
      const jpeg = await canvas.convertToBlob({ type: 'image/jpeg', quality });
      if (jpeg.size <= limit) return jpeg;
    }
    if (width > 512) {
      const smaller = draw(bitmap, 512 / width, true, rawCrop);
      const jpeg = await smaller.convertToBlob({ type: 'image/jpeg', quality: 0.86 });
      if (jpeg.size <= limit) return jpeg;
      return smaller.convertToBlob({ type: 'image/jpeg', quality: 0.76 });
    }
    return canvas.convertToBlob({ type: 'image/jpeg', quality: 0.72 });
  }
  const image = await canvas.convertToBlob({ type: 'image/png' });
  if (image.size <= limit) return image;
  return png(new Uint8Array(await image.arrayBuffer()), canvas, limit, 320);
}

async function png(bytes, size, limit, minEdge = 800, rawCrop = null) {
  const clean = stripPngMetadata(bytes);
  const crop = sanitizeCrop(rawCrop, size.width, size.height, false);
  progress(35, 'Mengoptimalkan PNG…', minEdge === 800 && size.width * size.height <= 4000000);
  const codec = await import('./vendor/oxipng/squoosh_oxipng.js');
  await codec.default();
  const compress = (data, level) => new Blob([codec.optimise(data, level, false, false)], { type: 'image/png' });

  // When a 3:1 crop or resize is requested, render the cropped region onto OffscreenCanvas first, preserving RGBA alpha.
  if (crop && (crop.x !== 0 || crop.y !== 0 || crop.width !== size.width || crop.height !== size.height || crop.outWidth !== size.width || crop.outHeight !== size.height)) {
    const bitmap = await createImageBitmap(new Blob([clean], { type: 'image/png' }));
    try {
      let best;
      const initialRaster = await draw(bitmap, 1, false, crop).convertToBlob({ type: 'image/png' });
      const initialBytes = new Uint8Array(await initialRaster.arrayBuffer());
      best = compress(initialBytes, 2);
      if (best.size <= limit) return best;
      progress(46, 'Mengompresi ulang tanpa mengurangi resolusi…');
      const tighter = compress(initialBytes, 4);
      if (tighter.size < best.size) best = tighter;
      if (best.size <= limit) return best;

      let scale = 1;
      const floor = Math.min(1, Math.max(1024 / crop.outWidth, 341 / crop.outHeight));
      for (let i = 0; i < 4; i++) {
        if (scale <= floor) break;
        scale = Math.max(floor, scale * Math.min(0.88, Math.sqrt(limit / best.size) * 0.95));
        progress(58 + i * 10, 'Menyesuaikan resolusi PNG…');
        const raster = await draw(bitmap, scale, false, crop).convertToBlob({ type: 'image/png' });
        const output = compress(new Uint8Array(await raster.arrayBuffer()), 2);
        if (!best || output.size < best.size) best = output;
        if (best.size <= limit) break;
      }
      return best;
    } finally { bitmap.close(); }
  }

  const { width, height } = size;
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

self.onmessage = async ({ data: { file, kind, limit, crop } }) => {
  try {
    const bytes = new Uint8Array(await file.arrayBuffer());
    if (bytes.length < 24) throw new Error(invalid);
    let result;
    if (file.type === 'image/gif') {
      result = await gif(bytes, limit, crop);
    } else {
      const size = stillDimensions(bytes, file.type);
      if (kind === 'avatar') {
        progress(30, 'Menyiapkan foto…', size.width * size.height <= 4000000);
        const bitmap = await createImageBitmap(file);
        try { result = await photo(bitmap, file.type, limit, crop); }
        finally { bitmap.close(); }
      } else {
        result = await png(bytes, size, limit, 800, crop);
      }
    }
    self.postMessage({ result });
  } catch (err) {
    const message = err.constructor === Error ? err.message : 'Gambar gagal diproses. Coba gambar lain atau resolusi yang lebih kecil.';
    self.postMessage({ error: message });
  }
};
