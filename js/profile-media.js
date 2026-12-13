/* Shared by onboarding and Edit Profile. A selection is a local draft, never
   a profile update. Only save() can publish it to the existing crate bucket. */
(function (root) {
  'use strict';
  const MB = 1024 * 1024;
  const limits = {
    avatar: { 'image/jpeg': 500 * 1024, 'image/png': 500 * 1024 },
    banner: { 'image/gif': 1.5 * MB, 'image/png': MB }
  };
  const extensions = { 'image/png': /\.png$/i, 'image/gif': /\.gif$/i, 'image/jpeg': /\.jpe?g$/i, 'image/webp': /\.webp$/i };
  const abortError = () => new DOMException('Dibatalkan.', 'AbortError');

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

  async function prepare(kind, file, signal, onProgress) {
    const limit = validate(kind, file);
    if (signal.aborted) throw abortError();
    // Older browsers may support Canvas but not OffscreenCanvas in a worker.
    if (kind === 'avatar' && (typeof Worker !== 'function' || typeof OffscreenCanvas !== 'function' || typeof createImageBitmap !== 'function')) {
      const blob = await caProcessPfpFile(file);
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
        worker.postMessage({ file, kind, limit });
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

  root.ChirootProfileMedia = Object.freeze({ validate, prepare, formatSize, ownPath, save });
})(window);
