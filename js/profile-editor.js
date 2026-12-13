/* The account header and editor share the same crop and fallback artwork. */
(function () {
  'use strict';
  const media = window.ChirootProfileMedia;
  const byId = id => document.getElementById(id);
  const dialog = byId('profile-modal');
  const saveButton = byId('pf-save');
  const cancelButton = byId('pf-cancel');
  const custom = byId('pf-banner-custom');
  const name = byId('pf-name');
  const email = byId('pf-email');
  const bio = byId('pf-desc');
  const slots = {};
  let original, context, upload, committing = false;

  // Reusing the element matters for animated images: changing src unnecessarily
  // can restart the GIF and revalidate a cached asset on every keystroke/tab.
  function picture(host, url, fallback = '') {
    const current = host.querySelector('img');
    if (current && current.getAttribute('src') === url) return;
    if (!url) {
      host.textContent = fallback;
      return;
    }
    const img = document.createElement('img');
    img.alt = '';
    img.loading = 'lazy';
    img.decoding = 'async';
    img.addEventListener('error', () => {
      if (img.parentNode === host) host.textContent = fallback;
    });
    img.src = url;
    host.replaceChildren(img);
  }

  function banner(host, url, color) {
    host.style.setProperty('--banner-color', color || '#7861cc');
    host.classList.toggle('is-tinted', !!color && color !== '#d84a3a');
    picture(host, url);
  }

  function bannerUrl(p) {
    const path = media.ownPath('banner', p.banner_path, p.id);
    return path ? caCratePublicUrl(path) : '';
  }

  function renderAccount(p, loginEmail) {
    const label = p.display_name || loginEmail.split('@')[0];
    byId('st-profile-name').textContent = label;
    byId('st-profile-email').textContent = p.email || loginEmail;
    byId('st-profile-desc').textContent = p.description || '';
    byId('st-profile-desc').hidden = !p.description;
    picture(byId('st-profile-avatar'), p.pfp, initials(label));
    banner(byId('st-profile-banner'), bannerUrl(p), p.banner_color);
    byId('settings-edit-profile').disabled = !p.id;
  }
  window.ChirootProfileView = { renderAccount, picture };

  function status(message = '', error = false) {
    const el = byId('pf-status');
    el.textContent = message;
    el.classList.toggle('error', error);
  }

  function controls() {
    const busy = Object.values(slots).some(slot => slot.controller);
    for (const slot of Object.values(slots)) {
      slot.select.disabled = busy;
      slot.remove.disabled = busy;
    }
    byId('pf-fields').disabled = !!upload;
    saveButton.disabled = busy || !!upload || Object.values(slots).some(slot => slot.error);
    cancelButton.disabled = committing;
    byId('profile-close').disabled = committing;
    cancelButton.textContent = upload && !committing ? 'Batalkan unggahan' : 'Batal';
    saveButton.textContent = committing ? 'Menyimpan…' : upload ? 'Mengunggah…' : 'Simpan Profil';
  }

  function preview() {
    const displayName = name.value.trim() || '—';
    const avatar = slots.avatar;
    const cover = slots.banner;
    const avatarUrl = avatar.url || (avatar.blob === null ? '' : original.pfp);
    const coverUrl = cover.url || (cover.blob === null ? '' : bannerUrl(original));
    byId('pf-preview-name').textContent = displayName;
    byId('pf-preview-desc').textContent = bio.value.trim();
    byId('pf-preview-desc').hidden = !bio.value.trim();
    byId('pf-desc-count').textContent = `${bio.value.length}/300`;
    picture(byId('pf-preview-avatar'), avatarUrl, initials(displayName));
    banner(byId('pf-preview-banner'), coverUrl, custom.value);
    avatar.remove.hidden = !avatarUrl;
    cover.remove.hidden = !coverUrl;
    for (const swatch of byId('pf-swatches').querySelectorAll('[data-color]')) {
      swatch.setAttribute('aria-pressed', String(swatch.dataset.color === custom.value));
    }
  }

  function release(slot) {
    if (slot.url) URL.revokeObjectURL(slot.url);
    slot.url = '';
  }

  function reset(slot) {
    if (slot.controller) slot.controller.abort();
    slot.controller = null;
    release(slot);
    slot.blob = undefined;
    slot.error = false;
    slot.job.hidden = true;
    slot.job.classList.remove('error');
    slot.filename.textContent = slot.sizes.textContent = slot.state.textContent = '';
    slot.progress.hidden = true;
    slot.cancel.textContent = 'Batalkan';
    slot.input.value = '';
  }

  function localPreview(slot, blob) {
    release(slot);
    slot.url = URL.createObjectURL(blob);
    preview();
  }

  async function select(slot, file) {
    if (!file || upload || Object.values(slots).some(s => s.controller)) return;
    reset(slot);
    status();
    const controller = new AbortController();
    slot.controller = controller;
    slot.job.hidden = false;
    slot.filename.textContent = file.name;
    slot.sizes.textContent = `Asli: ${media.formatSize(file.size)}`;
    slot.progress.hidden = false;
    slot.progress.value = 3;
    slot.state.textContent = 'Memeriksa gambar…';
    controls();
    try {
      const blob = await media.prepare(slot.kind, file, controller.signal, update => {
        if (controller.signal.aborted) return;
        slot.progress.value = update.value;
        slot.state.textContent = update.message;
        if (update.preview) localPreview(slot, file);
      });
      if (controller.signal.aborted) return;
      slot.blob = blob;
      localPreview(slot, blob);
      slot.sizes.textContent += ` → Hasil: ${media.formatSize(blob.size)}`;
      slot.progress.value = 100;
      slot.state.textContent = 'Siap diunggah saat disimpan.';
      slot.cancel.textContent = 'Urungkan';
    } catch (err) {
      if (controller.signal.aborted) return;
      release(slot);
      slot.error = true;
      slot.job.classList.add('error');
      slot.progress.hidden = true;
      slot.state.textContent = err.message;
      slot.cancel.textContent = 'Tutup';
      preview();
    } finally {
      if (slot.controller === controller) slot.controller = null;
      controls();
    }
  }

  for (const row of dialog.querySelectorAll('.pf-media')) {
    const find = sel => row.querySelector(sel);
    const slot = slots[row.dataset.kind] = {
      kind: row.dataset.kind, input: find('input'), job: find('.pf-job'),
      filename: find('.pf-filename'), sizes: find('.pf-sizes'), progress: find('progress'), state: find('.pf-state'),
      select: find('[data-action="select"]'), remove: find('[data-action="remove"]'), cancel: find('[data-action="cancel"]')
    };
    slot.select.addEventListener('click', () => slot.input.click());
    slot.input.addEventListener('change', () => select(slot, slot.input.files[0]));
    slot.cancel.addEventListener('click', () => { reset(slot); status(); preview(); controls(); });
    slot.remove.addEventListener('click', () => {
      reset(slot);
      status();
      if (slot.kind === 'avatar' ? original.pfp : original.banner_path) {
        slot.blob = null;
        slot.job.hidden = false;
        slot.state.textContent = 'Akan dihapus saat disimpan.';
        slot.cancel.textContent = 'Urungkan';
      }
      preview();
      controls();
    });
  }

  window.caOpenProfileModal = function () {
    if (dialog.open) return;
    context = caCaptureAuthContext();
    original = ChirootAuth.profile;
    if (!original || original.id !== context.userId) { showToast('Login dulu untuk mengedit profil.'); return; }
    name.value = original.display_name;
    email.value = original.email || ChirootAuth.session.user.email || '';
    bio.value = original.description || '';
    custom.value = original.banner_color;
    const since = new Date(original.created_at);
    byId('pf-preview-since').textContent = isNaN(since) ? '' : 'Bergabung sejak ' + since.toLocaleDateString('id-ID', { month: 'long', year: 'numeric' });
    dialog.querySelector('details').open = false;
    Object.values(slots).forEach(reset);
    status();
    controls();
    preview();
    dialog.showModal();
    dialog.querySelector('.pf-scroll').scrollTop = 0;
  };

  function cancel() {
    if (committing) return;
    if (upload) upload.abort();
    else dialog.close();
  }
  byId('profile-close').addEventListener('click', cancel);
  cancelButton.addEventListener('click', cancel);
  dialog.addEventListener('cancel', event => { event.preventDefault(); cancel(); });
  dialog.addEventListener('click', event => { if (event.target === dialog) cancel(); });
  dialog.addEventListener('close', () => {
    Object.values(slots).forEach(reset);
    byId('pf-preview-banner').replaceChildren();
    byId('pf-preview-avatar').replaceChildren();
    original = context = null;
  });
  for (const input of [name, bio, custom]) input.addEventListener('input', preview);
  byId('pf-swatches').addEventListener('click', event => {
    if (event.target.dataset.color) {
      custom.value = event.target.dataset.color;
      preview();
    }
  });

  function uploadStatus(kind, state) {
    if (state === 'saving') {
      committing = true;
      controls();
      status('Menyimpan perubahan…');
      return;
    }
    const slot = slots[kind];
    if (state === 'uploading') {
      slot.progress.removeAttribute('value');
      slot.state.textContent = 'Mengunggah…';
    } else {
      slot.progress.value = 100;
      slot.state.textContent = 'Terunggah. Menunggu konfirmasi profil…';
    }
  }

  byId('pf-form').addEventListener('submit', async event => {
    event.preventDefault();
    if (saveButton.disabled) return;
    const displayName = caCleanText(name.value, 60);
    if (!displayName || name.value.length > 60 || /[\u0000-\u001f\u007f]/.test(name.value)) {
      status('Isi nama tampilan dengan 1–60 karakter.', true);
      name.focus();
      return;
    }
    const address = caCleanEmail(email.value);
    if (!address) {
      dialog.querySelector('details').open = true;
      status('Email profil tidak valid.', true);
      email.focus();
      return;
    }
    if (!consumeClientRateLimit('profileSave', RATE_LIMITS.profileSave)) {
      status('Tunggu sebentar sebelum menyimpan lagi.', true);
      return;
    }
    upload = new AbortController();
    const timeout = setTimeout(() => { if (!committing && upload) upload.abort(); }, 90000);
    status();
    controls();
    try {
      const updated = await media.save({
        context, original, signal: upload.signal, status: uploadStatus,
        fields: { display_name: displayName, email: address, description: caCleanText(bio.value, 300), banner_color: custom.value },
        assets: { avatar: slots.avatar.blob, banner: slots.banner.blob }
      });
      ChirootAuth.profile = updated;
      caAccountRemember();
      caRenderTopbar();
      caRenderGreeting();
      caFireHook('onProfileUpdated', updated);
      dialog.close();
      showToast('Profil berhasil disimpan.');
    } catch (err) {
      for (const slot of Object.values(slots)) {
        if (!slot.blob) continue;
        slot.progress.value = 100;
        slot.state.textContent = 'Belum disimpan. Siap dicoba lagi.';
      }
      if (!caAuthContextIsCurrent(context)) dialog.close();
      status(upload.signal.aborted ? 'Unggahan dibatalkan. Foto dan banner belum diubah.' : 'Profil belum tersimpan. Periksa koneksi dan coba lagi.', true);
    } finally {
      clearTimeout(timeout);
      committing = false;
      upload = null;
      controls();
    }
  });
})();
