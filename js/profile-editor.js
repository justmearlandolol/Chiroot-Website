/* The account header, Edit Profile modal, and interactive PFP (1:1) & Banner (3:1)
   editors share the same crop math, Gifsicle/Oxipng worker pipeline, and safe
   atomic Supabase storage save flow. */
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
    if (!host) return;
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
    if (!host) return;
    host.style.setProperty('--banner-color', color || '#7861cc');
    host.classList.toggle('is-tinted', !!color && color !== '#d84a3a');
    picture(host, url);
  }

  function bannerUrl(p) {
    if (!p) return '';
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
    const disabled = !p.id;
    byId('settings-edit-profile').disabled = disabled;
    if (byId('settings-edit-banner')) byId('settings-edit-banner').disabled = disabled;
    if (byId('st-profile-avatar')) byId('st-profile-avatar').disabled = disabled;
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
      if (slot.edit) slot.edit.disabled = busy;
    }
    if (byId('pf-edit-banner-btn')) byId('pf-edit-banner-btn').disabled = busy || !!upload;
    if (byId('pf-preview-avatar')) byId('pf-preview-avatar').disabled = busy || !!upload;
    byId('pf-fields').disabled = !!upload;
    saveButton.disabled = busy || !!upload || Object.values(slots).some(slot => slot.error);
    cancelButton.disabled = committing;
    byId('profile-close').disabled = committing;
    cancelButton.textContent = upload && !committing ? 'Batalkan unggahan' : 'Batal';
    saveButton.textContent = committing ? 'Menyimpan…' : upload ? 'Mengunggah…' : 'Simpan Profil';
  }

  function preview() {
    if (!original) return;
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
    if (avatar.edit) avatar.edit.hidden = !avatar.sourceFile;
    if (cover.edit) cover.edit.hidden = !cover.sourceFile;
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
    slot.sourceFile = null;
    slot.transform = null;
    slot.error = false;
    slot.job.hidden = true;
    slot.job.classList.remove('error');
    slot.filename.textContent = slot.sizes.textContent = slot.state.textContent = '';
    slot.progress.hidden = true;
    slot.cancel.textContent = 'Batalkan';
    slot.input.value = '';
    if (slot.edit) slot.edit.hidden = true;
  }

  function localPreview(slot, blob) {
    release(slot);
    slot.url = URL.createObjectURL(blob);
    preview();
  }

  function applyDraftToSlot(slot, file, blob, crop, transform) {
    reset(slot);
    slot.sourceFile = file;
    slot.transform = { ...transform };
    slot.blob = blob;
    slot.job.hidden = false;
    slot.filename.textContent = file.name;
    slot.sizes.textContent = `Asli: ${media.formatSize(file.size)} → Hasil: ${media.formatSize(blob.size)} (${crop.outWidth} × ${crop.outHeight} px)`;
    slot.progress.hidden = false;
    slot.progress.value = 100;
    slot.state.textContent = 'Siap diunggah saat disimpan.';
    slot.cancel.textContent = 'Urungkan';
    localPreview(slot, blob);
    controls();
  }

  for (const row of dialog.querySelectorAll('.pf-media')) {
    const find = sel => row.querySelector(sel);
    const slot = slots[row.dataset.kind] = {
      kind: row.dataset.kind, input: find('input'), job: find('.pf-job'),
      filename: find('.pf-filename'), sizes: find('.pf-sizes'), progress: find('progress'), state: find('.pf-state'),
      edit: find('[data-action="edit"]'),
      select: find('[data-action="select"]'), remove: find('[data-action="remove"]'), cancel: find('[data-action="cancel"]')
    };
    slot.select.addEventListener('click', () => slot.input.click());
    if (slot.edit) {
      slot.edit.addEventListener('click', () => {
        if (slot.sourceFile) openMediaEditor(slot.kind, 'draft', slot.sourceFile, slot.transform);
      });
    }
    slot.input.addEventListener('change', () => {
      const file = slot.input.files[0];
      slot.input.value = '';
      if (file) openMediaEditor(slot.kind, 'draft', file, null);
    });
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

  if (byId('pf-preview-avatar')) {
    byId('pf-preview-avatar').addEventListener('click', () => {
      const slot = slots.avatar;
      if (slot.sourceFile) openMediaEditor('avatar', 'draft', slot.sourceFile, slot.transform);
      else openMediaEditor('avatar', 'draft', null, null);
    });
  }
  if (byId('pf-edit-banner-btn')) {
    byId('pf-edit-banner-btn').addEventListener('click', () => {
      const slot = slots.banner;
      if (slot.sourceFile) openMediaEditor('banner', 'draft', slot.sourceFile, slot.transform);
      else openMediaEditor('banner', 'draft', null, null);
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
    if (!slot) return;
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
      if (typeof window.__chirootRenderProfileBox === 'function') window.__chirootRenderProfileBox();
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

  /* ======================================================================
     Interactive Profile Picture (1:1) & Banner (3:1) Editor Modal
     ====================================================================== */
  const edDialog = byId('media-editor-modal');
  if (!edDialog) return;

  const edForm = byId('me-form');
  const edTitle = byId('me-title');
  const edSubtitle = byId('me-subtitle');
  const edClose = byId('me-close');
  const edInput = byId('me-file-input');
  const edPick = byId('me-pick');
  const edPickLabel = byId('me-pick-label');
  const edFileBadge = byId('me-file-badge');
  const edEmpty = byId('me-empty');
  const edEmptyTitle = byId('me-empty-title');
  const edEmptyDesc = byId('me-empty-desc');
  const edEmptyPick = byId('me-empty-pick');
  const edWorkspace = byId('me-workspace');
  const edStage = byId('me-stage');
  const edStageImg = byId('me-stage-img');
  const edCropFrame = byId('me-crop-frame');
  const edZoom = byId('me-zoom');
  const edZoomOut = byId('me-zoom-out');
  const edZoomIn = byId('me-zoom-in');
  const edZoomVal = byId('me-zoom-val');
  const edWarning = byId('me-warning');
  const edDeviceToggle = byId('me-device-toggle');
  const edAvatarCard = byId('me-live-avatar-card');
  const edBannerCard = byId('me-live-banner-card');
  const edOrigAvatarImg = byId('me-orig-avatar-img');
  const edEditedAvatarImg = byId('me-edited-avatar-img');
  const edCirclePreview = byId('me-circle-preview');
  const edOrigBannerImg = byId('me-orig-banner-img');
  const edEditedBannerImg = byId('me-edited-banner-img');
  const edBannerViewport = byId('me-banner-viewport');
  const edBannerMockAvatar = byId('me-banner-mock-avatar');
  const edBannerMockName = byId('me-banner-mock-name');
  const edBannerModeCaption = byId('me-banner-mode-caption');
  const edMetaOrig = byId('me-meta-orig');
  const edMetaOut = byId('me-meta-out');
  const edMetaSize = byId('me-meta-size');
  const edMetaAnimRow = byId('me-meta-anim-row');
  const edMetaAnim = byId('me-meta-anim');
  const edProcessing = byId('me-processing');
  const edProgress = byId('me-progress');
  const edProcessText = byId('me-process-text');
  const edStatus = byId('me-status');
  const edReset = byId('me-reset');
  const edCancel = byId('me-cancel');
  const edSave = byId('me-save');

  const edState = {
    kind: 'avatar',
    mode: 'standalone', // 'standalone' (Settings > Account direct save) | 'draft' (inside #profile-modal)
    context: null,
    profile: null,
    file: null,
    info: null,
    previewUrl: '',
    zoom: 1,
    panX: 0,
    panY: 0,
    device: 'desktop',
    busy: false,
    committing: false,
    controller: null,
    dragging: false,
    dragPointerId: null,
    dragStartX: 0,
    dragStartY: 0,
    dragStartPanX: 0,
    dragStartPanY: 0
  };

  function setEdStatus(msg = '', isError = false) {
    edStatus.textContent = msg;
    edStatus.classList.toggle('error', isError);
  }

  function releaseEdPreview() {
    if (edState.previewUrl) URL.revokeObjectURL(edState.previewUrl);
    edState.previewUrl = '';
    for (const img of [edStageImg, edOrigAvatarImg, edEditedAvatarImg, edOrigBannerImg, edEditedBannerImg]) {
      if (img) img.removeAttribute('src');
    }
  }

  function syncEdControls() {
    const hasImage = !!(edState.file && edState.info);
    const busy = edState.busy;
    const crop = hasImage
      ? media.computeCrop(edState.kind, edState.info.width, edState.info.height, {
          zoom: edState.zoom, panX: edState.panX, panY: edState.panY
        })
      : null;
    const blockedByBannerMin = !!(crop && edState.kind === 'banner' && crop.belowMin);
    edPick.disabled = busy;
    edEmptyPick.disabled = busy;
    edZoom.disabled = !hasImage || busy;
    edZoomOut.disabled = !hasImage || busy || edState.zoom <= 1;
    edZoomIn.disabled = !hasImage || busy || edState.zoom >= 4;
    const isModified = hasImage && (Math.abs(edState.zoom - 1) > 0.005 || Math.abs(edState.panX) > 0.005 || Math.abs(edState.panY) > 0.005);
    edReset.disabled = !isModified || busy;
    edCancel.disabled = edState.committing;
    edClose.disabled = busy; // Prevent accidental close while processing or committing
    edSave.disabled = !hasImage || busy || blockedByBannerMin;
    if (edState.committing) {
      edSave.textContent = 'Saving…';
    } else if (busy) {
      edSave.textContent = 'Processing…';
    } else {
      edSave.textContent = edState.mode === 'draft' ? 'Apply Crop' : 'Save Changes';
    }
  }

  // Position an <img> inside a rectangular viewport of (vpW × vpH) so that the
  // exact source crop box [crop.x, crop.y, crop.width, crop.height] fills it cleanly.
  function positionCroppedImg(img, vpW, vpH, info, crop) {
    if (!img || !info || !crop || !vpW || !vpH) return;
    const scaleX = vpW / crop.width;
    const scaleY = vpH / crop.height;
    img.style.width = `${(info.width * scaleX).toFixed(2)}px`;
    img.style.height = `${(info.height * scaleY).toFixed(2)}px`;
    img.style.transform = `translate3d(${(-crop.x * scaleX).toFixed(2)}px, ${(-crop.y * scaleY).toFixed(2)}px, 0)`;
  }

  function renderEditorCrop() {
    if (!edState.file || !edState.info) return;
    const info = edState.info;
    const crop = media.computeCrop(edState.kind, info.width, info.height, {
      zoom: edState.zoom,
      panX: edState.panX,
      panY: edState.panY
    });

    edZoom.value = String(crop.zoom);
    edZoomVal.textContent = `${Math.round(crop.zoom * 100)}%`;

    // Stage crop frame geometry
    const stageRect = edStage.getBoundingClientRect();
    const frameRect = edCropFrame.getBoundingClientRect();
    const fw = frameRect.width || (edState.kind === 'avatar' ? 240 : 300);
    const fh = frameRect.height || (edState.kind === 'avatar' ? 240 : 100);
    const offsetLeft = stageRect.width ? (stageRect.width - fw) / 2 : 0;
    const offsetTop = stageRect.height ? (stageRect.height - fh) / 2 : 0;

    const scaleX = fw / crop.width;
    const scaleY = fh / crop.height;
    edStageImg.style.width = `${(info.width * scaleX).toFixed(2)}px`;
    edStageImg.style.height = `${(info.height * scaleY).toFixed(2)}px`;
    edStageImg.style.transform = `translate3d(${(offsetLeft - crop.x * scaleX).toFixed(2)}px, ${(offsetTop - crop.y * scaleY).toFixed(2)}px, 0)`;

    // Live previews (preserves animated GIF frames natively via single-src transform)
    if (edState.kind === 'avatar') {
      const cRect = edCirclePreview.getBoundingClientRect();
      const cw = cRect.width || 112;
      positionCroppedImg(edEditedAvatarImg, cw, cw, info, crop);
    } else {
      edBannerCard.dataset.device = edState.device;
      edBannerModeCaption.textContent = edState.device === 'mobile'
        ? 'Hasil Pratinjau · Mobile (3:1)'
        : 'Hasil Pratinjau · Desktop (3:1)';
      const bRect = edBannerViewport.getBoundingClientRect();
      const bw = bRect.width || (edState.device === 'mobile' ? 228 : 312);
      const bh = bRect.height || Math.round(bw / 3);
      positionCroppedImg(edEditedBannerImg, bw, bh, info, crop);
    }

    // Dimensions & estimated optimized size
    edMetaOrig.textContent = `${info.width} × ${info.height} px (${media.formatSize(edState.file.size)})`;
    edMetaOut.textContent = `${crop.outWidth} × ${crop.outHeight} px (${media.specs[edState.kind].label})`;
    const est = media.estimateSize(edState.kind, info, crop, edState.file.size);
    const maxLimit = edState.kind === 'avatar' ? media.limits.avatar['image/jpeg'] : media.limits.banner[info.type];
    edMetaSize.textContent = `~${media.formatSize(est)} (maks. ${media.formatSize(maxLimit)})`;

    if (info.type === 'image/gif') {
      edMetaAnimRow.hidden = false;
      const loopLabel = info.loops === 0 ? 'Loop tak terbatas' : info.loops === null ? 'Sekali putar' : `${info.loops}× loop`;
      edMetaAnim.textContent = `${info.frames} frame · ${loopLabel}${info.transparent ? ' · Transparan' : ''}`;
    } else {
      edMetaAnimRow.hidden = true;
    }

    // Resolution & low-res upscale warning
    if (crop.warnings.length) {
      edWarning.hidden = false;
      edWarning.classList.toggle('is-min', crop.belowMin);
      edWarning.textContent = crop.warnings[0];
    } else {
      edWarning.hidden = true;
      edWarning.textContent = '';
    }

    syncEdControls();
  }

  async function loadEditorFile(file, initialTransform) {
    if (!file || edState.busy) return;
    setEdStatus();
    try {
      const info = await media.inspect(edState.kind, file);
      releaseEdPreview();
      edState.file = file;
      edState.info = info;
      edState.zoom = initialTransform && Number.isFinite(initialTransform.zoom) ? initialTransform.zoom : 1;
      edState.panX = initialTransform && Number.isFinite(initialTransform.panX) ? initialTransform.panX : 0;
      edState.panY = initialTransform && Number.isFinite(initialTransform.panY) ? initialTransform.panY : 0;
      edState.previewUrl = URL.createObjectURL(file);

      edStageImg.src = edState.previewUrl;
      if (edState.kind === 'avatar') {
        edOrigAvatarImg.src = edState.previewUrl;
        edEditedAvatarImg.src = edState.previewUrl;
      } else {
        edOrigBannerImg.src = edState.previewUrl;
        edEditedBannerImg.src = edState.previewUrl;
      }

      edFileBadge.hidden = false;
      edFileBadge.textContent = file.name;
      edEmpty.hidden = true;
      edWorkspace.hidden = false;

      syncEdControls();
      requestAnimationFrame(() => {
        renderEditorCrop();
        edStage.focus();
      });
    } catch (err) {
      setEdStatus(err.message || 'File gambar tidak valid.', true);
      syncEdControls();
    }
  }

  function configureEditorKind(kind) {
    edState.kind = kind;
    edDialog.dataset.kind = kind;
    edCropFrame.dataset.kind = kind;
    const isAvatar = kind === 'avatar';
    edTitle.textContent = isAvatar ? 'Edit Foto Profil' : 'Edit Banner Profil';
    edSubtitle.textContent = isAvatar
      ? 'Rasio 1:1 · Minimum 512 × 512 px · Rekomendasi 1024 × 1024 px'
      : 'Rasio 3:1 · Minimum 1024 × 341 px (setelah dipotong) · Rekomendasi 1800 × 600 px · PNG / GIF Animasi';
    edInput.accept = isAvatar
      ? '.png,.jpg,.jpeg,.webp,image/png,image/jpeg,image/webp'
      : '.gif,.png,image/gif,image/png';
    edPickLabel.textContent = isAvatar ? 'Pilih Foto' : 'Pilih Banner';
    edEmptyTitle.textContent = isAvatar
      ? 'Pilih foto profil untuk dipotong (1:1)'
      : 'Pilih banner PNG atau GIF animasi (3:1)';
    edEmptyDesc.textContent = isAvatar
      ? 'Mendukung PNG (transparan), JPEG, dan WebP hingga 5 MB. Tidak ada unggahan sampai kamu menekan Save Changes.'
      : 'Mendukung PNG transparan dan GIF animasi hingga 15 MB dengan frame, kecepatan, dan loop utuh.';
    edAvatarCard.hidden = !isAvatar;
    edBannerCard.hidden = isAvatar;
    edDeviceToggle.hidden = isAvatar;

    if (!isAvatar && edState.profile) {
      const label = (dialog.open && name.value.trim()) || edState.profile.display_name || 'Pengguna';
      edBannerMockName.textContent = label;
      const currentAvatar = (dialog.open && slots.avatar && slots.avatar.url) || edState.profile.pfp || '';
      picture(edBannerMockAvatar, currentAvatar, initials(label));
      const bannerColor = (dialog.open && custom && custom.value) || edState.profile.banner_color || '#7861cc';
      edBannerViewport.style.setProperty('--banner-color', bannerColor);
    }
  }

  function openMediaEditor(kind, mode = 'standalone', initialFile = null, initialTransform = null) {
    const authCtx = caCaptureAuthContext();
    const prof = ChirootAuth.profile;
    if (!prof || prof.id !== authCtx.userId) {
      showToast('Login dulu untuk mengedit profil.');
      return;
    }
    if (edDialog.open && edState.busy) return;

    releaseEdPreview();
    edState.context = authCtx;
    edState.profile = prof;
    edState.mode = mode === 'draft' && dialog.open ? 'draft' : 'standalone';
    edState.file = null;
    edState.info = null;
    edState.zoom = 1;
    edState.panX = 0;
    edState.panY = 0;
    edState.device = 'desktop';
    edState.busy = false;
    edState.committing = false;

    for (const btn of edDeviceToggle.querySelectorAll('[data-device]')) {
      const active = btn.dataset.device === 'desktop';
      btn.classList.toggle('is-active', active);
      btn.setAttribute('aria-pressed', String(active));
    }

    edFileBadge.hidden = true;
    edFileBadge.textContent = '';
    edEmpty.hidden = false;
    edWorkspace.hidden = true;
    edWarning.hidden = true;
    edProcessing.hidden = true;
    edMetaOrig.textContent = edMetaOut.textContent = edMetaSize.textContent = '—';
    edMetaAnimRow.hidden = true;
    setEdStatus();
    configureEditorKind(kind === 'banner' ? 'banner' : 'avatar');
    syncEdControls();

    if (!edDialog.open) edDialog.showModal();
    edDialog.querySelector('.me-body').scrollTop = 0;

    if (initialFile) {
      loadEditorFile(initialFile, initialTransform);
    }
  }
  window.caOpenMediaEditor = openMediaEditor;

  function closeMediaEditor(force = false) {
    if (!force && edState.committing) return;
    if (edState.controller) {
      if (!force) {
        edState.controller.abort();
        return;
      }
      edState.controller.abort();
    }
    if (edDialog.open) edDialog.close();
  }

  edDialog.addEventListener('close', () => {
    if (edState.controller) edState.controller.abort();
    edState.controller = null;
    edState.busy = false;
    edState.committing = false;
    edState.file = null;
    edState.info = null;
    releaseEdPreview();
  });

  // Prevent accidental closing via Escape or backdrop click while processing/uploading
  edDialog.addEventListener('cancel', event => {
    event.preventDefault();
    if (edState.busy) {
      setEdStatus('Tunggu pemrosesan selesai atau tekan Cancel untuk membatalkan.', false);
      return;
    }
    closeMediaEditor(true);
  });
  edDialog.addEventListener('click', event => {
    if (event.target === edDialog && !edState.busy) closeMediaEditor(true);
  });
  edClose.addEventListener('click', () => {
    if (!edState.busy) closeMediaEditor(true);
  });
  edCancel.addEventListener('click', () => {
    if (edState.committing) return;
    if (edState.controller) {
      edState.controller.abort();
    } else {
      closeMediaEditor(true);
    }
  });

  edPick.addEventListener('click', () => edInput.click());
  edEmptyPick.addEventListener('click', () => edInput.click());
  edInput.addEventListener('change', () => {
    const file = edInput.files[0];
    edInput.value = '';
    if (file) loadEditorFile(file, null);
  });

  edReset.addEventListener('click', () => {
    if (!edState.info || edState.busy) return;
    edState.zoom = 1;
    edState.panX = 0;
    edState.panY = 0;
    setEdStatus();
    renderEditorCrop();
  });

  edZoom.addEventListener('input', () => {
    edState.zoom = Math.min(4, Math.max(1, Number(edZoom.value) || 1));
    renderEditorCrop();
  });
  edZoomOut.addEventListener('click', () => {
    edState.zoom = Math.max(1, Math.round((edState.zoom - 0.15) * 100) / 100);
    renderEditorCrop();
  });
  edZoomIn.addEventListener('click', () => {
    edState.zoom = Math.min(4, Math.round((edState.zoom + 0.15) * 100) / 100);
    renderEditorCrop();
  });

  edDeviceToggle.addEventListener('click', event => {
    const btn = event.target.closest('[data-device]');
    if (!btn) return;
    edState.device = btn.dataset.device === 'mobile' ? 'mobile' : 'desktop';
    for (const b of edDeviceToggle.querySelectorAll('[data-device]')) {
      const active = b === btn;
      b.classList.toggle('is-active', active);
      b.setAttribute('aria-pressed', String(active));
    }
    requestAnimationFrame(renderEditorCrop);
  });

  // Pointer drag-to-reposition (mouse & touch)
  edStage.addEventListener('pointerdown', event => {
    if (!edState.info || edState.busy || (event.button !== undefined && event.button !== 0)) return;
    edState.dragging = true;
    edState.dragPointerId = event.pointerId;
    edState.dragStartX = event.clientX;
    edState.dragStartY = event.clientY;
    edState.dragStartPanX = edState.panX;
    edState.dragStartPanY = edState.panY;
    edStage.classList.add('is-dragging');
    if (edStage.setPointerCapture) {
      try { edStage.setPointerCapture(event.pointerId); } catch (_) {}
    }
    event.preventDefault();
  });

  edStage.addEventListener('pointermove', event => {
    if (!edState.dragging || event.pointerId !== edState.dragPointerId || !edState.info) return;
    const crop = media.computeCrop(edState.kind, edState.info.width, edState.info.height, {
      zoom: edState.zoom, panX: edState.dragStartPanX, panY: edState.dragStartPanY
    });
    const frameRect = edCropFrame.getBoundingClientRect();
    const fw = Math.max(1, frameRect.width || 240);
    const fh = Math.max(1, frameRect.height || 100);
    const dx = event.clientX - edState.dragStartX;
    const dy = event.clientY - edState.dragStartY;

    const maxSourceOffsetX = Math.max(0, (edState.info.width - crop.width) / 2);
    const maxSourceOffsetY = Math.max(0, (edState.info.height - crop.height) / 2);
    const pxPerSourceX = fw / crop.width;
    const pxPerSourceY = fh / crop.height;

    if (maxSourceOffsetX > 0.5) {
      const deltaPanX = -dx / (maxSourceOffsetX * pxPerSourceX);
      edState.panX = Math.max(-1, Math.min(1, edState.dragStartPanX + deltaPanX));
    }
    if (maxSourceOffsetY > 0.5) {
      const deltaPanY = -dy / (maxSourceOffsetY * pxPerSourceY);
      edState.panY = Math.max(-1, Math.min(1, edState.dragStartPanY + deltaPanY));
    }
    renderEditorCrop();
  });

  function stopStageDrag(event) {
    if (!edState.dragging) return;
    if (event && event.pointerId !== undefined && event.pointerId !== edState.dragPointerId) return;
    edState.dragging = false;
    edStage.classList.remove('is-dragging');
    if (event && edStage.releasePointerCapture) {
      try { edStage.releasePointerCapture(event.pointerId); } catch (_) {}
    }
  }
  edStage.addEventListener('pointerup', stopStageDrag);
  edStage.addEventListener('pointercancel', stopStageDrag);

  // Wheel zoom on crop stage
  edStage.addEventListener('wheel', event => {
    if (!edState.info || edState.busy) return;
    event.preventDefault();
    const delta = event.deltaY < 0 ? 0.08 : -0.08;
    edState.zoom = Math.max(1, Math.min(4, Math.round((edState.zoom + delta) * 100) / 100));
    renderEditorCrop();
  }, { passive: false });

  // Full keyboard accessibility for panning & zooming on crop stage
  edStage.addEventListener('keydown', event => {
    if (!edState.info || edState.busy) return;
    const step = event.shiftKey ? 0.15 : 0.05;
    if (event.key === 'ArrowLeft') {
      edState.panX = Math.max(-1, edState.panX - step);
    } else if (event.key === 'ArrowRight') {
      edState.panX = Math.min(1, edState.panX + step);
    } else if (event.key === 'ArrowUp') {
      edState.panY = Math.max(-1, edState.panY - step);
    } else if (event.key === 'ArrowDown') {
      edState.panY = Math.min(1, edState.panY + step);
    } else if (event.key === '+' || event.key === '=') {
      edState.zoom = Math.min(4, Math.round((edState.zoom + 0.1) * 100) / 100);
    } else if (event.key === '-' || event.key === '_') {
      edState.zoom = Math.max(1, Math.round((edState.zoom - 0.1) * 100) / 100);
    } else if (event.key === '0') {
      edState.zoom = 1;
      edState.panX = 0;
      edState.panY = 0;
    } else {
      return;
    }
    event.preventDefault();
    renderEditorCrop();
  });

  window.addEventListener('resize', () => {
    if (edDialog.open && edState.info) renderEditorCrop();
  });

  edForm.addEventListener('submit', async event => {
    event.preventDefault();
    if (!edState.file || !edState.info || edState.busy) return;

    const crop = media.computeCrop(edState.kind, edState.info.width, edState.info.height, {
      zoom: edState.zoom,
      panX: edState.panX,
      panY: edState.panY
    });
    if (edState.kind === 'banner' && crop.belowMin) {
      setEdStatus(`Resolusi banner setelah dipotong (${crop.width} × ${crop.height} px) di bawah minimum 1024 × 341 px.`, true);
      syncEdControls();
      return;
    }

    if (edState.mode === 'standalone' && !consumeClientRateLimit('profileSave', RATE_LIMITS.profileSave)) {
      setEdStatus('Tunggu sebentar sebelum menyimpan lagi.', true);
      return;
    }

    const controller = new AbortController();
    edState.controller = controller;
    edState.busy = true;
    edState.committing = false;
    edProcessing.hidden = false;
    edProgress.value = 8;
    edProcessText.textContent = edState.info.type === 'image/gif'
      ? 'Memotong & mengoptimalkan semua frame GIF…'
      : 'Memotong & mengoptimalkan gambar…';
    setEdStatus();
    syncEdControls();

    const timeout = setTimeout(() => {
      if (!edState.committing && edState.controller === controller) controller.abort();
    }, 90000);

    try {
      const optimizedBlob = await media.prepare(edState.kind, edState.file, controller.signal, update => {
        if (controller.signal.aborted) return;
        if (typeof update.value === 'number') edProgress.value = update.value;
        if (update.message) edProcessText.textContent = update.message;
      }, { crop });

      if (controller.signal.aborted) return;

      // Draft mode inside Edit Profile: keep local draft, zero network uploads until profile form is saved!
      if (edState.mode === 'draft' && dialog.open && slots[edState.kind]) {
        applyDraftToSlot(slots[edState.kind], edState.file, optimizedBlob, crop, {
          zoom: edState.zoom, panX: edState.panX, panY: edState.panY
        });
        edState.controller = null;
        edState.busy = false;
        closeMediaEditor(true);
        return;
      }

      // Standalone mode (opened directly from Settings > Account): confirmed Save Changes uploads & commits atomically.
      const latestProfile = ChirootAuth.profile;
      const updated = await media.save({
        context: edState.context,
        original: latestProfile,
        signal: controller.signal,
        fields: {},
        assets: { [edState.kind]: optimizedBlob },
        status: (_kind, state) => {
          if (state === 'uploading') {
            edProgress.removeAttribute('value');
            edProcessText.textContent = 'Mengunggah ke penyimpanan profil…';
          } else if (state === 'uploaded') {
            edProgress.value = 100;
            edProcessText.textContent = 'Menyimpan perubahan profil…';
          } else if (state === 'saving') {
            edState.committing = true;
            syncEdControls();
            edProcessText.textContent = 'Mengonfirmasi perubahan…';
          }
        }
      });

      ChirootAuth.profile = updated;
      caAccountRemember();
      caRenderTopbar();
      caRenderGreeting();
      caFireHook('onProfileUpdated', updated);
      if (typeof window.__chirootRenderProfileBox === 'function') window.__chirootRenderProfileBox();
      edState.controller = null;
      edState.busy = false;
      edState.committing = false;
      closeMediaEditor(true);
      showToast(edState.kind === 'avatar' ? 'Foto profil berhasil diperbarui.' : 'Banner profil berhasil diperbarui.');
    } catch (err) {
      const aborted = controller.signal.aborted || (err && err.name === 'AbortError');
      edProcessing.hidden = true;
      if (!caAuthContextIsCurrent(edState.context)) {
        closeMediaEditor(true);
        return;
      }
      if (aborted) {
        setEdStatus('Dibatalkan. Gambar profil saat ini tetap aman dan tidak berubah.', false);
      } else {
        setEdStatus(err && err.message ? err.message : 'Gagal menyimpan gambar. Gambar profil saat ini tidak berubah.', true);
      }
    } finally {
      clearTimeout(timeout);
      if (edState.controller === controller) edState.controller = null;
      edState.busy = false;
      edState.committing = false;
      edProcessing.hidden = true;
      syncEdControls();
    }
  });
})();
