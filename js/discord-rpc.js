/**
 * Chiroot — Discord Rich Presence bridge (frontend side).
 *
 * The browser cannot talk to Discord's local RPC socket directly, so this
 * module mirrors the currently playing song to a local companion process
 * (companion/ in this repository) over a loopback-only HTTP channel. The
 * companion owns the Discord RPC connection.
 *
 * If the companion is not running, every call degrades to a no-op: Chiroot
 * keeps working exactly as before and no error is raised to the user.
 *
 * Security: the channel is bound to 127.0.0.1 by the companion, requires a
 * per-startup shared token, and only answers requests whose Origin is on the
 * companion's allowlist — so unrelated web pages cannot drive it.
 */
(function () {
  'use strict';

  var CHIROOT_DISCORD_APP_ID = '1577483833044107404';
  var DISCORD_TYPE_LISTENING = 2;
  var RPC_DEFAULT_PORT = 51841;
  var RPC_HEALTH_PATH = '/api/health';
  var RPC_TOKEN_PATH = '/api/token';
  var RPC_STATE_PATH = '/api/state';
  var RPC_TOKEN_HEADER = 'X-Chiroot-RPC-Token';
  var RPC_FALLBACK_IMAGE_PATH = 'assets/img/chiroot-cover.png';

  /* Throttling: avoid flooding the companion (and Discord) with updates. */
  var RPC_SEEK_DEBOUNCE_MS = 1200;
  var RPC_HEARTBEAT_MS = 15000;
  var RPC_REPROBE_COOLDOWN_MS = 5000;
  var RPC_PROBE_TIMEOUT_MS = 4000;
  var RPC_STATE_TIMEOUT_MS = 3000;
  var RPC_MAX_TEXT = 128;

  function cleanText(value, maxLength) {
    var max = maxLength || RPC_MAX_TEXT;
    return String(value == null ? '' : value)
      .replace(/[\u0000-\u001F\u007F]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, max);
  }

  function isHttpUrl(value) {
    return typeof value === 'string' && /^https?:\/\/[^\s"'<>]+$/i.test(value);
  }

  /**
   * Discord fetches large_image URLs from its own servers, so only public
   * HTTPS URLs are usable. Loopback/private hosts are rejected (Discord
   * could never fetch them) and fall back to the Chiroot app asset.
   */
  function isPublicHttpsUrl(value) {
    if (typeof value !== 'string' || value.length === 0 || value.length > 2048) return false;
    var url;
    try {
      url = new URL(value);
    } catch (e) {
      return false;
    }
    if (url.protocol !== 'https:') return false;
    var host = url.hostname.toLowerCase();
    if (host === 'localhost' || host === '::1' || host.indexOf('.local') === host.length - 5) return false;
    var ipv4 = host.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
    if (ipv4) {
      var a = Number(ipv4[1]);
      var b = Number(ipv4[2]);
      if (a === 10 || a === 127 || a === 0) return false;
      if (a === 172 && b >= 16 && b <= 31) return false;
      if (a === 192 && b === 168) return false;
      if (a === 169 && b === 254) return false;
    }
    return true;
  }

  /**
   * Resolve the album artwork for the activity: the song cover when it is a
   * publicly fetchable HTTPS URL, otherwise a Chiroot application asset on
   * the current origin (never a blob/data URL Discord cannot fetch).
   */
  function resolveLargeImage(cover, origin) {
    if (isPublicHttpsUrl(cover)) return cover;
    if (origin) {
      try {
        return new URL(RPC_FALLBACK_IMAGE_PATH, origin).href;
      } catch (e) {
        return null;
      }
    }
    return null;
  }

  /**
   * Pure mapping of a playback snapshot to a Discord Rich Presence activity.
   * Timestamps are only included while playing: Discord derives the elapsed
   * timer from `start`, and pausing must not let the timer keep running.
   * Returns null when there is no title to display.
   */
  function buildActivity(snapshot, now) {
    if (!snapshot || typeof snapshot !== 'object') return null;
    var ts = now || Date.now();
    var title = cleanText(snapshot.title);
    if (!title) return null;

    var artist = cleanText(snapshot.artist);
    var origin = (typeof location !== 'undefined' && location.origin) ? location.origin : null;
    var activity = {
      type: DISCORD_TYPE_LISTENING,
      details: title,
      assets: {
        large_image: resolveLargeImage(snapshot.cover, origin),
        large_text: cleanText(artist ? title + ' — ' + artist : title)
      }
    };
    if (artist) activity.state = artist;

    var duration = Number(snapshot.duration);
    var currentTime = Number(snapshot.currentTime);
    if (
      snapshot.isPlaying === true &&
      isFinite(duration) && duration > 0 &&
      isFinite(currentTime) && currentTime >= 0
    ) {
      var start = ts - Math.round(currentTime * 1000);
      activity.timestamps = {
        start: start,
        end: start + Math.round(duration * 1000)
      };
    }
    return activity;
  }

  function RpcBridge(options) {
    this.port = options.port || RPC_DEFAULT_PORT;
    this.fetchImpl = options.fetchImpl || (typeof fetch !== 'undefined' ? fetch : null);
    this.setTimeoutImpl = options.setTimeoutImpl || setTimeout;
    this.clearTimeoutImpl = options.clearTimeoutImpl || clearTimeout;
    this.now = options.now || function () { return Date.now(); };
    this.getSnapshot = options.getSnapshot || function () { return null; };
    this.log = options.log || function () {};

    this.token = null;
    this.connected = false;
    this.running = false;
    this.posting = false;
    this.retryPending = false;
    this.reprobeAt = 0;
    this.heartbeatTimer = null;
    this.seekTimer = null;
  }

  RpcBridge.prototype.baseUrl = function () {
    return 'http://127.0.0.1:' + this.port;
  };

  RpcBridge.prototype.fetchWithTimeout = function (url, options, timeoutMs) {
    var fetchImpl = this.fetchImpl;
    if (!fetchImpl) return Promise.reject(new Error('fetch unavailable'));
    var opts = Object.assign({}, options || {});
    var controller = null;
    if (typeof AbortController !== 'undefined') {
      controller = new AbortController();
      opts.signal = controller.signal;
    }
    var timeout = this.setTimeoutImpl(function () {
      if (controller) controller.abort();
    }, timeoutMs);
    return fetchImpl(url, opts).then(function (res) {
      this.clearTimeoutImpl(timeout);
      return res;
    }.bind(this)).catch(function (err) {
      this.clearTimeoutImpl(timeout);
      throw err;
    }.bind(this));
  };

  /** Probe the companion; resolves true when it is reachable. */
  RpcBridge.prototype.probe = function () {
    var self = this;
    return this.fetchWithTimeout(this.baseUrl() + RPC_HEALTH_PATH, { method: 'GET' }, RPC_PROBE_TIMEOUT_MS)
      .then(function (res) {
        if (!res || !res.ok) return false;
        return res.json().then(function (data) {
          return !!(data && data.ok);
        }).catch(function () { return false; });
      })
      .catch(function () { return false; });
  };

  RpcBridge.prototype.obtainToken = function () {
    var self = this;
    return this.fetchWithTimeout(this.baseUrl() + RPC_TOKEN_PATH, { method: 'GET' }, RPC_PROBE_TIMEOUT_MS)
      .then(function (res) {
        if (!res || !res.ok) throw new Error('token endpoint unavailable');
        return res.json();
      })
      .then(function (data) {
        if (!data || !data.token) throw new Error('token missing');
        self.token = data.token;
        self.connected = true;
        return true;
      })
      .catch(function (err) {
        self.connected = false;
        self.token = null;
        self.log('Discord RPC companion token unavailable: ' + (err && err.message ? err.message : err));
        return false;
      });
  };

  RpcBridge.prototype.start = function () {
    var self = this;
    if (this.running) return;
    this.running = true;
    var begin = function () {
      self.probe().then(function (ok) {
        if (!ok || !self.running) return;
        return self.obtainToken().then(function (connected) {
          if (connected) {
            self.log('Discord RPC companion connected');
            self.pushState();
            self.heartbeatTimer = self.setTimeoutImpl(function heartbeat() {
              self.heartbeatTimer = null;
              if (!self.running) return;
              self.pushState(true);
              self.heartbeatTimer = self.setTimeoutImpl(heartbeat, RPC_HEARTBEAT_MS);
            }, RPC_HEARTBEAT_MS);
          }
        });
      });
    };
    begin();
  };

  /**
   * Push the current playback state. Pass `heartbeat` to skip the
   * re-probe/re-token path (used by the periodic timer).
   */
  RpcBridge.prototype.pushState = function (heartbeat) {
    var self = this;
    if (!this.running) return Promise.resolve();
    if (!this.connected) {
      if (!heartbeat && this.now() < this.reprobeAt) return Promise.resolve();
      this.reprobeAt = this.now() + RPC_REPROBE_COOLDOWN_MS;
      return this.probe().then(function (ok) {
        if (!ok) return;
        return self.obtainToken().then(function (connected) {
          if (connected) return self.sendState();
        });
      });
    }
    return this.sendState();
  };

  RpcBridge.prototype.sendState = function () {
    var self = this;
    if (this.posting) {
      // A state change landed while a request was in flight: resend after.
      this.retryPending = true;
      return Promise.resolve();
    }
    this.posting = true;
    var snapshot = this.getSnapshot();
    var activity = snapshot ? buildActivity(snapshot, this.now()) : null;
    var payload = activity ? { activity: activity } : { activity: null };
    return this.fetchWithTimeout(this.baseUrl() + RPC_STATE_PATH, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Chiroot-RPC-Token': this.token || ''
      },
      body: JSON.stringify(payload)
    }, RPC_STATE_TIMEOUT_MS)
      .then(function (res) {
        self.posting = false;
        if (!res || !res.ok) {
          self.connected = false;
          self.token = null;
          return;
        }
        if (self.retryPending) {
          self.retryPending = false;
          return self.sendState();
        }
      })
      .catch(function (err) {
        self.posting = false;
        self.connected = false;
        self.token = null;
        self.log('Discord RPC state push failed: ' + (err && err.message ? err.message : err));
      });
  };

  /** Ask the companion to clear the Rich Presence activity. */
  RpcBridge.prototype.clear = function () {
    if (!this.running || !this.connected || this.posting) return Promise.resolve();
    var self = this;
    return this.fetchWithTimeout(this.baseUrl() + RPC_STATE_PATH, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Chiroot-RPC-Token': this.token || ''
      },
      body: JSON.stringify({ activity: null })
    }, RPC_STATE_TIMEOUT_MS)
      .catch(function () { self.connected = false; });
  };

  /* Discrete playback events: push the new state right away. */
  RpcBridge.prototype.notifyTrackChanged = function () { this.pushState(); };
  RpcBridge.prototype.notifyPlaybackChanged = function () { this.pushState(); };

  /* Seeking fires continuously: debounce into one update after the pause. */
  RpcBridge.prototype.notifySeek = function () {
    var self = this;
    if (this.seekTimer) this.clearTimeoutImpl(this.seekTimer);
    this.seekTimer = this.setTimeoutImpl(function () {
      self.seekTimer = null;
      self.pushState();
    }, RPC_SEEK_DEBOUNCE_MS);
  };

  RpcBridge.prototype.stop = function () {
    this.running = false;
    if (this.heartbeatTimer) {
      this.clearTimeoutImpl(this.heartbeatTimer);
      this.heartbeatTimer = null;
    }
    if (this.seekTimer) {
      this.clearTimeoutImpl(this.seekTimer);
      this.seekTimer = null;
    }
    return this.clear();
  };

  function resolvePort() {
    try {
      var params = new URLSearchParams(typeof location !== 'undefined' ? location.search : '');
      var fromQuery = params.get('rpcPort');
      if (fromQuery) {
        var n = parseInt(fromQuery, 10);
        if (isFinite(n) && n > 0 && n < 65536) return n;
      }
      if (typeof window !== 'undefined' && window.CHIROOT_RPC_PORT) {
        var w = parseInt(window.CHIROOT_RPC_PORT, 10);
        if (isFinite(w) && w > 0 && w < 65536) return w;
      }
    } catch (e) {}
    return RPC_DEFAULT_PORT;
  }

  var bridge = null;

  /** Initialize the bridge. Safe to call once per page load. */
  function init(options) {
    if (bridge) return bridge;
    var opts = options || {};
    bridge = new RpcBridge({
      port: opts.port || resolvePort(),
      getSnapshot: opts.getSnapshot,
      fetchImpl: opts.fetchImpl,
      setTimeoutImpl: opts.setTimeoutImpl,
      clearTimeoutImpl: opts.clearTimeoutImpl,
      now: opts.now,
      log: opts.log
    });
    bridge.start();
    return bridge;
  }

  var api = {
    APP_ID: CHIROOT_DISCORD_APP_ID,
    buildActivity: buildActivity,
    resolveLargeImage: resolveLargeImage,
    isPublicHttpsUrl: isPublicHttpsUrl,
    init: init,
    bridge: function () { return bridge; }
  };

  if (typeof window !== 'undefined') {
    window.ChirootDiscordRpc = api;
  }
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  }
})();
