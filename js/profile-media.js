/* Shared by onboarding and Edit Profile. A selection is a local draft, never
   a profile update. Only save() can publish it to the existing crate bucket. */
(function (root) {
  'use strict';
  const MB = 1024 * 1024;
  const limits = {
    avatar: { 'image/jpeg': 500 * 1024, 'image/png': 500 * 1024 },
    banner: { 'image/gif': 1.5 * MB, 'image/png': MB }
  };
  const specs = Object.freeze({
    avatar: Object.freeze({
      aspect: 1, label: '1:1',
      minWidth: 512, minHeight: 512,
      recWidth: 1024, recHeight: 1024,
      maxZoom: 4
    }),
    banner: Object.freeze({
      aspect: 3, label: '3:1',
      minWidth: 1024, minHeight: 341,
      recWidth: 1800, recHeight: 600,
      maxZoom: 4
    })
  });
  const extensions = { 'image/png': /\.png$/i, 'image/gif': /\.gif$/i, 'image/jpeg': /\.jpe?g$/i, 'image/webp': /\.webp$/i };
  const abortError = () => new DOMException('Dibatalkan.', 'AbortError');
  const clamp = (value, min, max) => Math.min(max, Math.max(min, Number.isFinite(value) ? value : min));
  const text = (bytes, start, length) => String.fromCharCode(...bytes.subarray(start, start + length));

  function formatSize(bytes) {
    if (bytes < 1024) return bytes + ' B';
    if (bytes < MB) return (bytes / 1024).toFixed(1) + ' KB';
    return (bytes / MB).toFixed(2) + ' MB';
  }

  function validate(kind, file) {
    if (!file || !file.size) throw new Error('Pilih file gambar yang tidak kosong.');
    const avatar = kind === 'avatar';
    const types = avatar ? ['image/jpeg', 'image/png', 'image/webp'] : ['image/gif', 'image/png'];
    if (!types.includes(file.type) || !extensions[file.type].test(file.name)) {
      throw new Error(avatar ? 'Foto harus berformat PNG, JPEG, atau WebP.' : 'Banner harus berformat GIF atau PNG.');
    }
    const max = avatar ? 5 : 15;
    if (file.size > max * MB) throw new Error(`File terlalu besar. Maksimal ${max} MB.`);
    return avatar ? limits.avatar['image/jpeg'] : limits.banner[file.type];
  }

  function checkBounds(width, height) {
    if (!width || !height) throw new Error('Gambar rusak atau isinya tidak sesuai dengan format file.');
    if (width > 16384 || height > 16384 || width * height > 24 * 1024 * 1024) {
      throw new Error('Resolusi atau panjang animasi terlalu besar untuk diproses dengan aman. Pilih gambar yang lebih kecil.');
    }
    return { width, height };
  }

  // Validate real binary headers on the client before opening the visual editor.
  async function inspect(kind, file) {
    validate(kind, file);
    const bytes = new Uint8Array(await file.arrayBuffer());
    if (bytes.length < 24) throw new Error('Gambar rusak atau isinya tidak sesuai dengan format file.');
    const data = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);

    if (file.type === 'image/gif') {
      if (!/^GIF8[79]a$/.test(text(bytes, 0, 6))) {
        throw new Error('Gambar rusak atau isinya tidak sesuai dengan format file.');
      }
      const u16 = i => bytes[i] | bytes[i + 1] << 8;
      const table = packed => packed & 128 ? 6 << (packed & 7) : 0;
      const { width, height } = checkBounds(u16(6), u16(8));
      let i = 13 + table(bytes[10]), frames = 0, delay = 0, totalDelayCs = 0, loops = null, transparent = false;
      while (i < bytes.length) {
        const marker = bytes[i++];
        if (marker === 0x3b && frames > 0) {
          return { width, height, type: file.type, animated: frames > 1, frames, loops, totalDelayCs, transparent };
        }
        if (marker === 0x2c) {
          const w = u16(i + 4), h = u16(i + 6);
          if (!w || !h || u16(i) + w > width || u16(i + 2) + h > height) {
            throw new Error('Gambar rusak atau isinya tidak sesuai dengan format file.');
          }
          frames++;
          totalDelayCs += delay;
          delay = 0;
          if (frames > 600 || width * height * frames > 96000000) {
            throw new Error('Resolusi atau panjang animasi terlalu besar untuk diproses dengan aman. Pilih gambar yang lebih kecil.');
          }
          i += 10 + table(bytes[i + 8]);
        } else if (marker === 0x21) {
          const label = bytes[i++];
          if (label === 0xf9 && bytes[i] === 4) {
            if (bytes[i + 1] & 1) transparent = true;
            delay = u16(i + 2);
          }
          if (label === 0xff && /^(NETSCAPE2.0|ANIMEXTS1.0)$/.test(text(bytes, i + 1, 11))) loops = u16(i + 14);
        } else {
          throw new Error('Gambar rusak atau isinya tidak sesuai dengan format file.');
        }
        while (i < bytes.length && bytes[i]) i += 1 + bytes[i];
        i++;
      }
      throw new Error('Gambar rusak atau isinya tidak sesuai dengan format file.');
    }

    if (file.type === 'image/png' && data.getUint32(0) === 0x89504e47 && data.getUint32(4) === 0x0d0a1a0a && text(bytes, 12, 4) === 'IHDR') {
      const { width, height } = checkBounds(data.getUint32(16), data.getUint32(20));
      const colorType = bytes[25];
      let transparent = colorType === 4 || colorType === 6;
      for (let i = 8; i + 12 <= bytes.length;) {
        const next = i + 12 + data.getUint32(i);
        if (next > bytes.length) throw new Error('Gambar rusak atau isinya tidak sesuai dengan format file.');
        const chunk = text(bytes, i + 4, 4);
        if (chunk === 'acTL') throw new Error('Untuk banner animasi, pilih GIF, bukan APNG.');
        if (chunk === 'tRNS') transparent = true;
        if (chunk === 'IEND') return { width, height, type: file.type, animated: false, frames: 1, loops: null, transparent };
        i = next;
      }
      throw new Error('Gambar rusak atau isinya tidak sesuai dengan format file.');
    }

    if (file.type === 'image/webp' && text(bytes, 0, 4) === 'RIFF' && text(bytes, 8, 4) === 'WEBP') {
      const format = text(bytes, 12, 4);
      if (format === 'VP8 ') {
        const { width, height } = checkBounds(data.getUint16(26, true) & 0x3fff, data.getUint16(28, true) & 0x3fff);
        return { width, height, type: file.type, animated: false, frames: 1, loops: null, transparent: false };
      }
      if (format === 'VP8L') {
        const bits = data.getUint32(21, true);
        const { width, height } = checkBounds((bits & 0x3fff) + 1, ((bits >>> 14) & 0x3fff) + 1);
        return { width, height, type: file.type, animated: false, frames: 1, loops: null, transparent: !!(bits & (1 << 28)) };
      }
      if (format === 'VP8X') {
        const flags = bytes[20];
        const { width, height } = checkBounds((data.getUint32(24, true) & 0xffffff) + 1, (data.getUint32(26, true) >>> 8) + 1);
        return { width, height, type: file.type, animated: false, frames: 1, loops: null, transparent: !!(flags & 0x10) };
      }
    }

    if (file.type === 'image/jpeg' && data.getUint16(0) === 0xffd8) {
      let i = 2;
      while (i + 8 < bytes.length && bytes[i] === 255) {
        while (bytes[i] === 255) i++;
        const marker = bytes[i++];
        if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) {
          const { width, height } = checkBounds(data.getUint16(i + 5), data.getUint16(i + 3));
          return { width, height, type: file.type, animated: false, frames: 1, loops: null, transparent: false };
        }
        const n = data.getUint16(i);
        if (n < 2 || marker === 0xda) break;
        i += n;
      }
    }
    throw new Error('Gambar rusak atau isinya tidak sesuai dengan format file.');
  }

  // Compute exact source crop box, non-upscaled output dimensions, and quality warnings.
  function computeCrop(kind, width, height, transform = {}) {
    const spec = specs[kind];
    if (!spec) throw new Error('Jenis gambar tidak dikenal.');
    const zoom = clamp(Number(transform.zoom) || 1, 1, spec.maxZoom);
    const panX = clamp(Number(transform.panX) || 0, -1, 1);
    const panY = clamp(Number(transform.panY) || 0, -1, 1);

    let baseW, baseH;
    if (width / height >= spec.aspect) {
      baseH = height;
      baseW = height * spec.aspect;
    } else {
      baseW = width;
      baseH = width / spec.aspect;
    }

    const rawW = Math.max(1, Math.min(width, Math.round(baseW / zoom)));
    const rawH = Math.max(1, Math.min(height, Math.round(baseH / zoom)));
    const maxOffsetX = Math.max(0, (width - rawW) / 2);
    const maxOffsetY = Math.max(0, (height - rawH) / 2);
    const x = Math.max(0, Math.min(width - rawW, Math.round((width - rawW) / 2 + panX * maxOffsetX)));
    const y = Math.max(0, Math.min(height - rawH, Math.round((height - rawH) / 2 + panY * maxOffsetY)));

    // Never silently upscale low-resolution crops beyond their actual cropped pixel count.
    let outW, outH;
    if (kind === 'avatar') {
      const side = Math.max(1, Math.min(spec.recWidth, Math.min(rawW, rawH)));
      outW = side;
      outH = side;
    } else {
      outW = Math.max(3, Math.min(spec.recWidth, rawW));
      outH = Math.max(1, Math.round(outW / spec.aspect));
      if (outH > rawH) {
        outH = Math.max(1, Math.min(spec.recHeight, rawH));
        outW = Math.max(3, Math.round(outH * spec.aspect));
      }
    }

    // Minimum & recommended checks are evaluated against the FINAL cropped dimensions (after cropping),
    // never rejecting based on raw source dimensions when the final crop meets the minimum.
    const maxCropBelowMin = Math.round(baseW) < spec.minWidth || Math.round(baseH) < spec.minHeight;
    const cropBelowMin = rawW < spec.minWidth || rawH < spec.minHeight;
    const maxCropBelowRec = Math.round(baseW) < spec.recWidth || Math.round(baseH) < spec.recHeight;
    const cropBelowRec = rawW < spec.recWidth || rawH < spec.recHeight;
    const belowMin = cropBelowMin;
    const belowRecommended = belowMin || cropBelowRec;

    const warnings = [];
    if (maxCropBelowMin) {
      warnings.push(`Area potong maksimum (${Math.round(baseW)} × ${Math.round(baseH)} px) di bawah minimum ${spec.minWidth} × ${spec.minHeight} px setelah dipotong. Gambar tidak akan diperbesar paksa agar tidak pecah.`);
    } else if (cropBelowMin) {
      warnings.push(`Zoom saat ini memotong area ${rawW} × ${rawH} px (di bawah minimum ${spec.minWidth} × ${spec.minHeight} px setelah dipotong). Kurangi zoom agar memenuhi minimum.`);
    } else if (maxCropBelowRec) {
      warnings.push(`Area potong saat ini (${rawW} × ${rawH} px) di bawah rekomendasi ${spec.recWidth} × ${spec.recHeight} px.`);
    } else if (cropBelowRec) {
      warnings.push(`Area potong saat ini (${rawW} × ${rawH} px) di bawah rekomendasi ${spec.recWidth} × ${spec.recHeight} px.`);
    }

    return {
      x, y, width: rawW, height: rawH,
      outWidth: outW, outHeight: outH,
      zoom, panX, panY,
      maxPanX: maxOffsetX > 0.5,
      maxPanY: maxOffsetY > 0.5,
      belowMin, belowRecommended,
      upscalePrevented: rawW < spec.recWidth || rawH < spec.recHeight,
      warnings
    };
  }

  function estimateSize(kind, info, crop, fileSize) {
    const limit = kind === 'avatar' ? limits.avatar['image/jpeg'] : limits.banner[info.type];
    if (!info || !crop) return limit;
    const areaRatio = (crop.outWidth * crop.outHeight) / Math.max(1, info.width * info.height);
    if (info.type === 'image/gif') {
      const est = Math.round(fileSize * Math.min(1, Math.max(0.28, areaRatio * 0.92)));
      return Math.max(1024, Math.min(limit, est));
    }
    if (kind === 'avatar' && !info.transparent) {
      const bpp = 0.42;
      return Math.max(4096, Math.min(limit, Math.round(crop.outWidth * crop.outHeight * bpp)));
    }
    const rawEst = Math.round(fileSize * Math.min(1, Math.max(0.22, areaRatio * 0.85)));
    return Math.max(2048, Math.min(limit, rawEst));
  }

  function checkResult(kind, blob, expected) {
    const limit = limits[kind][blob.type];
    if (!blob.size || !limit || (kind === 'banner' && blob.type !== expected)) {
      throw new Error('Hasil optimasi tidak valid. Pilih gambar lain.');
    }
    if (blob.size > limit) {
      throw new Error(`Hasil optimasi masih ${formatSize(blob.size)}, melebihi batas ${formatSize(limit)}. Pilih gambar yang lebih kecil atau GIF yang lebih pendek.`);
    }
    return blob;
  }

  async function prepare(kind, file, signal, onProgress, editOptions) {
    const limit = validate(kind, file);
    if (signal.aborted) throw abortError();
    const crop = editOptions && editOptions.crop ? editOptions.crop : null;
    // Older browsers may support Canvas but not OffscreenCanvas in a worker.
    if (kind === 'avatar' && (typeof Worker !== 'function' || typeof OffscreenCanvas !== 'function' || typeof createImageBitmap !== 'function')) {
      const blob = await caProcessPfpFile(file, crop);
      if (signal.aborted) throw abortError();
      return checkResult(kind, blob, file.type);
    }
    if (typeof Worker !== 'function') throw new Error('Browser ini belum mendukung optimasi banner. Gunakan browser terbaru.');
    const worker = new Worker('js/profile-image-worker.js');
    let timer, abort;
    try {
      const blob = await new Promise((resolve, reject) => {
        abort = () => reject(abortError());
        signal.addEventListener('abort', abort, { once: true });
        timer = setTimeout(() => reject(new Error('Optimasi terlalu lama. Coba resolusi yang lebih kecil.')), 60000);
        worker.onerror = () => reject(new Error('Optimasi terhenti. Coba gambar yang lebih kecil atau muat ulang halaman.'));
        worker.onmessage = ({ data }) => {
          if (data.error) reject(new Error(data.error));
          else if (data.result) resolve(data.result);
          else if (onProgress) onProgress(data);
        };
        const msg = { file, kind, limit };
        if (crop) msg.crop = crop;
        worker.postMessage(msg);
      });
      return checkResult(kind, blob, file.type);
    } finally {
      clearTimeout(timer);
      signal.removeEventListener('abort', abort);
      worker.terminate();
    }
  }

  function ownPath(kind, value, uid) {
    if (typeof value !== 'string' || !uid) return null;
    const prefix = kind === 'avatar' ? caCratePublicUrl('') : '';
    if (!value.startsWith(prefix + uid + '/profile/')) return null;
    const path = value.slice(prefix.length);
    const name = path.slice(uid.length + '/profile/'.length);
    const pattern = kind === 'avatar' ? /^avatar-[a-z0-9-]+\.(jpg|png)$/ : /^banner-[0-9a-f]{32}\.(gif|png)$/;
    return pattern.test(name) ? path : null;
  }

  async function removeOld(context, before, after) {
    const { userId } = context;
    const avatar = ownPath('avatar', before.pfp, userId);
    const banner = ownPath('banner', before.banner_path, userId);
    if (banner && before.banner_path !== after.banner_path && caAuthContextIsCurrent(context)) {
      await caStorageDelete(banner).catch(() => {});
    }
    if (avatar && before.pfp !== after.pfp && caAuthContextIsCurrent(context)) {
      // Older playlists can still contain an avatar snapshot. On errors retain it.
      const rows = await caApiCall('/rest/v1/playlists?select=id&creator_image=eq.' + encodeURIComponent(before.pfp) + '&limit=1', 'GET').catch(() => null);
      if (Array.isArray(rows) && !rows.length && caAuthContextIsCurrent(context)) await caStorageDelete(avatar).catch(() => {});
    }
  }

  async function save({ context, original, fields, assets, signal, status = () => {} }) {
    const uid = context.userId;
    const uploaded = [];
    const patch = { ...fields };
    let committing = false;
    function checkOwner() {
      if (!caAuthContextIsCurrent(context) || (original && original.id !== uid)) throw new Error('Akun berubah. Buka kembali profil.');
      if (!committing && signal.aborted) throw abortError();
    }
    checkOwner();
    let updated;
    try {
      for (const kind of ['avatar', 'banner']) {
        const blob = assets[kind];
        if (blob === undefined) continue; // Do not overwrite unedited media.
        const key = kind === 'avatar' ? 'pfp' : 'banner_path';
        if (blob === null) {
          patch[key] = kind === 'avatar' ? '' : null;
          continue;
        }
        checkResult(kind, blob, blob.type);
        const ext = blob.type === 'image/jpeg' ? 'jpg' : blob.type.split('/')[1];
        const revision = Array.from(crypto.getRandomValues(new Uint8Array(16)), b => b.toString(16).padStart(2, '0')).join('');
        const path = `${uid}/profile/${kind}-${revision}.${ext}`;
        status(kind, 'uploading');
        // Strict non-upsert: a conflict never authorizes deleting that path.
        await caStorageUpload(path, blob, blob.type, false, true, signal);
        uploaded.push(path);
        checkOwner();
        patch[key] = kind === 'avatar' ? caCratePublicUrl(path) : path;
        status(kind, 'uploaded');
      }
      checkOwner();
      committing = true; // From here on cancellation could race a committed PATCH.
      status(null, 'saving');
      updated = original ? await caUpdateProfile(patch, original) : await caCreateProfile(patch);
      checkOwner();
      if (!matches(updated)) throw new Error('Perubahan profil belum dikonfirmasi.');
    } catch (error) {
      if (!caAuthContextIsCurrent(context)) throw error;
      // A lost response is ambiguous. Never delete a potentially committed asset.
      let current = original;
      if (committing && uploaded.length) {
        try { current = await caFetchProfile(); } catch (_) { throw error; }
        if (matches(current)) updated = current;
      }
      if (!matches(updated)) {
        for (const path of uploaded) {
          if (!caAuthContextIsCurrent(context)) break;
          if (current && (current.pfp === caCratePublicUrl(path) || current.banner_path === path)) continue;
          await caStorageDelete(path).catch(() => {});
        }
        throw signal.aborted ? abortError() : error;
      }
    }
    checkOwner();
    if (original) await removeOld(context, original, updated);
    checkOwner();
    return updated;

    function matches(row) {
      return row && row.id === uid && Object.keys(patch).every(key => row[key] === patch[key]);
    }
  }

  root.ChirootProfileMedia = Object.freeze({
    specs, limits, validate, inspect, computeCrop, estimateSize, prepare, formatSize, ownPath, save
  });
})(window);
