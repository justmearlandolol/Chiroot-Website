import "jsr:@supabase/functions-js/edge-runtime.d.ts";

const corsHeaders: Record<string, string> = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

const PAIR_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SHA256_HEX_RE = /^[0-9a-f]{64}$/;
const TOKEN_RE = /^[A-Za-z0-9_-]{24,128}$/;

const validatedPublishableKeys = new Set<string>();

function json(body: unknown, status = 200, extraHeaders: Record<string, string> = {}) {
  return Response.json(body, {
    status,
    headers: {
      ...corsHeaders,
      "Cache-Control": "no-store, no-cache, must-revalidate",
      "X-Content-Type-Options": "nosniff",
      ...extraHeaders,
    },
  });
}

function getProjectUrl(): string {
  const url = Deno.env.get("SUPABASE_URL")?.trim().replace(/\/+$/, "") ?? "";
  if (!url) throw new Error("SUPABASE_URL tidak tersedia di Edge Function");
  return url;
}

function getServiceRoleKey(): string {
  const key = (
    Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ||
    Deno.env.get("SERVICE_ROLE_KEY") ||
    ""
  ).trim();
  if (!key) throw new Error("SUPABASE_SERVICE_ROLE_KEY tidak tersedia di Edge Function");
  return key;
}

function b64url(bytes: Uint8Array): string {
  let bin = "";
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function randomToken(byteLength = 24): string {
  const bytes = new Uint8Array(byteLength);
  crypto.getRandomValues(bytes);
  return b64url(bytes);
}

function randomPairCode(length = 4): string {
  const bytes = new Uint8Array(length);
  crypto.getRandomValues(bytes);
  let out = "";
  for (let i = 0; i < length; i++) {
    out += PAIR_ALPHABET[bytes[i] % PAIR_ALPHABET.length];
  }
  return out;
}

async function sha256Hex(value: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  const arr = new Uint8Array(digest);
  let hex = "";
  for (let i = 0; i < arr.length; i++) {
    hex += arr[i].toString(16).padStart(2, "0");
  }
  return hex;
}

function sanitizeLabel(raw: unknown): string {
  const cleaned = String(raw ?? "")
    .replace(/[\u0000-\u001F\u007F<>]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 64);
  return cleaned || "Chiroot TV / Web";
}

function clientIp(request: Request): string {
  const xff = request.headers.get("x-forwarded-for") || "";
  const first = xff.split(",")[0]?.trim();
  return first || request.headers.get("cf-connecting-ip") || "unknown";
}

async function isValidProjectApiKey(request: Request): Promise<boolean> {
  const key = request.headers.get("apikey")?.trim() ?? "";
  if (!key || key.length < 16) return false;
  if (validatedPublishableKeys.has(key)) return true;

  const projectUrl = getProjectUrl();
  const response = await fetch(`${projectUrl}/auth/v1/settings`, {
    method: "GET",
    headers: {
      apikey: key,
      Accept: "application/json",
    },
  });

  if (response.ok) validatedPublishableKeys.add(key);
  return response.ok;
}

type AuthedUser = { id: string; email: string };

async function authenticateScannerUser(request: Request): Promise<AuthedUser | null> {
  const authHeader = request.headers.get("authorization") || "";
  const match = authHeader.match(/^Bearer\s+([^\s]+)$/i);
  if (!match) return null;
  const jwt = match[1];
  const apiKey = request.headers.get("apikey")?.trim() || getServiceRoleKey();
  const projectUrl = getProjectUrl();

  const res = await fetch(`${projectUrl}/auth/v1/user`, {
    method: "GET",
    headers: {
      apikey: apiKey,
      Authorization: `Bearer ${jwt}`,
      Accept: "application/json",
    },
  });

  if (!res.ok) return null;
  const data = (await res.json().catch(() => null)) as { id?: unknown; email?: unknown } | null;
  const id = typeof data?.id === "string" ? data.id : "";
  const email = typeof data?.email === "string" ? data.email.trim() : "";
  if (!UUID_RE.test(id) || !email) return null;
  return { id, email };
}

async function callAdminRpc(
  fnName: string,
  args: Record<string, unknown>,
): Promise<Record<string, unknown>> {
  const projectUrl = getProjectUrl();
  const serviceKey = getServiceRoleKey();
  const res = await fetch(`${projectUrl}/rest/v1/rpc/${fnName}`, {
    method: "POST",
    headers: {
      apikey: serviceKey,
      Authorization: `Bearer ${serviceKey}`,
      "Content-Type": "application/json",
      Accept: "application/json",
    },
    body: JSON.stringify(args),
  });

  const data = await res.json().catch(() => null);
  if (!res.ok || !data || typeof data !== "object") {
    console.error(`RPC ${fnName} failed`, { status: res.status, data });
    throw new Error(`Gagal memproses sesi QR (${res.status})`);
  }
  return data as Record<string, unknown>;
}

function statusForCode(code: unknown): number {
  switch (String(code || "")) {
    case "bad_request":
    case "invalid_claim_hash":
    case "invalid_scan_hash":
    case "invalid_pair_code":
      return 400;
    case "forbidden":
    case "invalid_qr":
      return 403;
    case "not_found":
      return 404;
    case "already_used":
    case "already_claimed":
    case "locked":
      return 409;
    case "expired":
      return 410;
    case "rate_limited":
      return 429;
    default:
      return 400;
  }
}

async function generateOneTimeMagicTokenHash(email: string): Promise<string> {
  const projectUrl = getProjectUrl();
  const serviceKey = getServiceRoleKey();
  const res = await fetch(`${projectUrl}/auth/v1/admin/generate_link`, {
    method: "POST",
    headers: {
      apikey: serviceKey,
      Authorization: `Bearer ${serviceKey}`,
      "Content-Type": "application/json",
      Accept: "application/json",
    },
    body: JSON.stringify({
      type: "magiclink",
      email,
    }),
  });

  const data = (await res.json().catch(() => null)) as {
    hashed_token?: unknown;
    properties?: { hashed_token?: unknown };
  } | null;

  const hashedToken = String(
    data?.hashed_token ?? data?.properties?.hashed_token ?? "",
  ).trim();

  if (!res.ok || !hashedToken) {
    console.error("generate_link failed", { status: res.status });
    throw new Error("Gagal menerbitkan token sesi perangkat baru.");
  }

  return hashedToken;
}

Deno.serve(async (request: Request) => {
  if (request.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }

  if (request.method !== "POST") {
    return json({ ok: false, error: "Gunakan method POST" }, 405, { Allow: "POST" });
  }

  try {
    if (!(await isValidProjectApiKey(request))) {
      return json({ ok: false, error: "API key tidak valid untuk project Chiroot" }, 401);
    }

    const rawText = await request.text();
    if (rawText.length > 8192) {
      return json({ ok: false, error: "Payload terlalu besar" }, 413);
    }

    let body: Record<string, unknown> | null = null;
    try {
      body = rawText ? JSON.parse(rawText) : null;
    } catch {
      body = null;
    }
    if (!body || typeof body !== "object") {
      return json({ ok: false, error: "Body JSON tidak valid" }, 400);
    }

    const action = String(body.action ?? "").trim();

    /* ---- 1. CREATE: Perangkat tujuan (Chiroot TV / Web) membuat sesi QR ---- */
    if (action === "create") {
      const claimSecretHash = String(body.claim_secret_hash ?? "").trim().toLowerCase();
      if (!SHA256_HEX_RE.test(claimSecretHash)) {
        return json({ ok: false, error: "claim_secret_hash harus SHA-256 hex 64 karakter." }, 400);
      }

      const scanCode = randomToken(24);
      const scanCodeHash = await sha256Hex(scanCode);
      const pairCode = randomPairCode(4);
      const deviceLabel = sanitizeLabel(body.device_label);
      const ipHash = await sha256Hex(`${clientIp(request)}::chiroot-qr-v1`);

      const rpc = await callAdminRpc("qr_login_create", {
        p_claim_secret_hash: claimSecretHash,
        p_scan_code_hash: scanCodeHash,
        p_pair_code: pairCode,
        p_device_label: deviceLabel,
        p_ip_hash: ipHash,
        p_ttl_seconds: 180,
      });

      if (!rpc.ok) {
        return json(rpc, statusForCode(rpc.code));
      }

      return json({
        ok: true,
        session_id: rpc.session_id,
        scan_code: scanCode,
        pair_code: rpc.pair_code,
        device_label: rpc.device_label,
        expires_at: rpc.expires_at,
        ttl_seconds: rpc.ttl_seconds,
      });
    }

    /* ---- 2. INSPECT: Perangkat yang sudah login memindai QR & cek keamanan ---- */
    if (action === "inspect") {
      const user = await authenticateScannerUser(request);
      if (!user) {
        return json({ ok: false, error: "Sesi login tidak valid. Silakan login ulang." }, 401);
      }

      const sessionId = String(body.session_id ?? "").trim();
      const scanCode = String(body.scan_code ?? "").trim();
      if (!UUID_RE.test(sessionId) || !TOKEN_RE.test(scanCode)) {
        return json({ ok: false, error: "Format kode QR tidak dikenali." }, 400);
      }

      const scanCodeHash = await sha256Hex(scanCode);
      const rpc = await callAdminRpc("qr_login_inspect", {
        p_session_id: sessionId,
        p_scan_code_hash: scanCodeHash,
        p_user_id: user.id,
      });

      if (!rpc.ok) {
        return json(rpc, statusForCode(rpc.code));
      }

      return json({
        ok: true,
        session_id: rpc.session_id,
        status: rpc.status,
        device_label: rpc.device_label,
        pair_code: rpc.pair_code,
        expires_at: rpc.expires_at,
        account_email: user.email,
      });
    }

    /* ---- 3. APPROVE: Pengguna menyetujui login perangkat tujuan ---- */
    if (action === "approve") {
      const user = await authenticateScannerUser(request);
      if (!user) {
        return json({ ok: false, error: "Sesi login tidak valid. Silakan login ulang." }, 401);
      }

      const sessionId = String(body.session_id ?? "").trim();
      const scanCode = String(body.scan_code ?? "").trim();
      if (!UUID_RE.test(sessionId) || !TOKEN_RE.test(scanCode)) {
        return json({ ok: false, error: "Format kode QR tidak dikenali." }, 400);
      }

      const scanCodeHash = await sha256Hex(scanCode);

      // Pastikan sesi masih valid & terkunci untuk user ini sebelum menerbitkan OTP
      const checkRpc = await callAdminRpc("qr_login_inspect", {
        p_session_id: sessionId,
        p_scan_code_hash: scanCodeHash,
        p_user_id: user.id,
      });
      if (!checkRpc.ok) {
        return json(checkRpc, statusForCode(checkRpc.code));
      }

      const otpTokenHash = await generateOneTimeMagicTokenHash(user.email);

      const approveRpc = await callAdminRpc("qr_login_approve", {
        p_session_id: sessionId,
        p_scan_code_hash: scanCodeHash,
        p_user_id: user.id,
        p_user_email: user.email,
        p_otp_token_hash: otpTokenHash,
      });

      if (!approveRpc.ok) {
        return json(approveRpc, statusForCode(approveRpc.code));
      }

      return json({
        ok: true,
        session_id: approveRpc.session_id,
        status: "approved",
      });
    }

    /* ---- 4. CLAIM: Perangkat tujuan mengklaim token OTP sekali-pakai ---- */
    if (action === "claim") {
      const sessionId = String(body.session_id ?? "").trim();
      const claimSecret = String(body.claim_secret ?? "").trim();
      if (!UUID_RE.test(sessionId) || !TOKEN_RE.test(claimSecret)) {
        return json({ ok: false, error: "Parameter klaim tidak valid." }, 400);
      }

      const claimSecretHash = await sha256Hex(claimSecret);
      const rpc = await callAdminRpc("qr_login_claim", {
        p_session_id: sessionId,
        p_claim_secret_hash: claimSecretHash,
      });

      if (!rpc.ok) {
        return json(rpc, statusForCode(rpc.code));
      }

      return json(rpc);
    }

    /* ---- 5. CANCEL: Membatalkan / menolak sesi QR ---- */
    if (action === "cancel") {
      const sessionId = String(body.session_id ?? "").trim();
      if (!UUID_RE.test(sessionId)) {
        return json({ ok: false, error: "ID sesi tidak valid." }, 400);
      }

      const mode = body.scan_code ? "scan" : "claim";
      if (mode === "scan") {
        const user = await authenticateScannerUser(request);
        if (!user) {
          return json({ ok: false, error: "Sesi login diperlukan untuk menolak QR." }, 401);
        }
        const scanCode = String(body.scan_code ?? "").trim();
        if (!TOKEN_RE.test(scanCode)) {
          return json({ ok: false, error: "Kode QR tidak valid." }, 400);
        }
        const scanCodeHash = await sha256Hex(scanCode);
        const rpc = await callAdminRpc("qr_login_cancel", {
          p_session_id: sessionId,
          p_secret_hash: scanCodeHash,
          p_mode: "scan",
          p_user_id: user.id,
        });
        return json(rpc, rpc.ok ? 200 : statusForCode(rpc.code));
      }

      const claimSecret = String(body.claim_secret ?? "").trim();
      if (!TOKEN_RE.test(claimSecret)) {
        return json({ ok: false, error: "Rahasia klaim tidak valid." }, 400);
      }
      const claimSecretHash = await sha256Hex(claimSecret);
      const rpc = await callAdminRpc("qr_login_cancel", {
        p_session_id: sessionId,
        p_secret_hash: claimSecretHash,
        p_mode: "claim",
        p_user_id: null,
      });
      return json(rpc, rpc.ok ? 200 : statusForCode(rpc.code));
    }

    return json({ ok: false, error: "Action tidak dikenali" }, 400);
  } catch (error) {
    console.error("qr-login function error", error instanceof Error ? error.message : String(error));
    return json({ ok: false, error: "Server gagal memproses login QR. Silakan coba lagi." }, 500);
  }
});
