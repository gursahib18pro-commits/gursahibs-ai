const json = (data, status = 200, headers = {}) =>
  new Response(JSON.stringify(data), { status, headers: { "Content-Type": "application/json", ...headers } });

const encoder = new TextEncoder();
const decoder = new TextDecoder();

function toBase64Url(bytes) {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}
function fromBase64Url(value) {
  const base64 = value.replace(/-/g, "+").replace(/_/g, "/");
  const binary = atob(base64 + "=".repeat((4 - base64.length % 4) % 4));
  return Uint8Array.from(binary, char => char.charCodeAt(0));
}
async function sign(value, secret) {
  const key = await crypto.subtle.importKey("raw", encoder.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return toBase64Url(new Uint8Array(await crypto.subtle.sign("HMAC", key, encoder.encode(value))));
}
async function makeSession(user, secret) {
  const payload = toBase64Url(encoder.encode(JSON.stringify({ ...user, exp: Math.floor(Date.now() / 1000) + 604800 })));
  return payload + "." + await sign(payload, secret);
}
async function readSession(request, secret) {
  const cookie = request.headers.get("Cookie") || "";
  const match = cookie.match(/(?:^|;\s*)gursahib_session=([^;]+)/);
  if (!match) return null;
  const parts = match[1].split(".");
  if (parts.length !== 2) return null;
  const expected = await sign(parts[0], secret);
  if (expected !== parts[1]) return null;
  try {
    const user = JSON.parse(decoder.decode(fromBase64Url(parts[0])));
    if (!user.exp || user.exp < Math.floor(Date.now() / 1000)) return null;
    return user;
  } catch { return null; }
}
function cookie(value, maxAge) {
  return "gursahib_session=" + value + "; HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=" + maxAge;
}
function sameOrigin(request) {
  const origin = request.headers.get("Origin");
  return !origin || origin === new URL(request.url).origin;
}
export async function onRequest({ request, env }) {
  const url = new URL(request.url);
  const path = url.pathname;
  if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: { "Access-Control-Allow-Origin": url.origin, "Access-Control-Allow-Credentials": "true", "Access-Control-Allow-Methods": "GET,POST,OPTIONS", "Access-Control-Allow-Headers": "Content-Type" } });
  if (!sameOrigin(request)) return json({ error: "Request origin not allowed." }, 403);

  if (path === "/api/config" && request.method === "GET") {
    return json({ googleClientId: (env.GOOGLE_CLIENT_ID || "").trim(), sessionSecretConfigured: Boolean((env.SESSION_SECRET || "").trim()), geminiApiKeyConfigured: Boolean((env.GEMINI_API_KEY || "").trim()) });
  }

  if (path === "/api/auth/google" && request.method === "POST") {
    const googleClientId = (env.GOOGLE_CLIENT_ID || "").trim();
    const sessionSecret = (env.SESSION_SECRET || "").trim();
    if (!googleClientId || !sessionSecret) return json({ error: "Google login is not configured in Cloudflare Pages settings." }, 503);
    let body;
    try { body = await request.json(); } catch { return json({ error: "Invalid request." }, 400); }
    if (!body.credential) return json({ error: "Google credential is missing." }, 400);
    const verify = await fetch("https://oauth2.googleapis.com/tokeninfo?id_token=" + encodeURIComponent(body.credential));
    if (!verify.ok) return json({ error: "Google could not verify this sign-in. Please try again." }, 401);
    const claims = await verify.json();
    const issuerOk = claims.iss === "accounts.google.com" || claims.iss === "https://accounts.google.com";
    if (!issuerOk || claims.aud !== googleClientId || claims.email_verified !== "true" || Number(claims.exp) <= Math.floor(Date.now() / 1000) || !claims.sub || !claims.email) {
      return json({ error: "Google sign-in verification failed." }, 401);
    }
    const user = { sub: claims.sub, email: claims.email, name: claims.name || claims.email.split("@")[0], picture: claims.picture || "" };
    const session = await makeSession(user, sessionSecret);
    return json({ user }, 200, { "Set-Cookie": cookie(session, 604800) });
  }

  if (path === "/api/auth/me" && request.method === "GET") {
    if (!env.SESSION_SECRET) return json({ user: null });
    const user = await readSession(request, env.SESSION_SECRET);
    return json({ user: user ? { sub: user.sub, email: user.email, name: user.name, picture: user.picture } : null });
  }

  if (path === "/api/auth/logout" && request.method === "POST") {
    return json({ success: true }, 200, { "Set-Cookie": cookie("", 0) });
  }

  if (path === "/api/chat" && request.method === "POST") {
    const geminiApiKey = (env.GEMINI_API_KEY || "").trim();
    const sessionSecret = (env.SESSION_SECRET || "").trim();
    if (!geminiApiKey || !sessionSecret) return json({ error: "The AI service is not configured yet. Add GEMINI_API_KEY and SESSION_SECRET in Cloudflare Pages Production variables." }, 503);
    const user = await readSession(request, sessionSecret);
    if (!user) return json({ error: "Please sign in with Google first." }, 401);
    let body;
    try { body = await request.json(); } catch { return json({ error: "Invalid request." }, 400); }
    const messages = Array.isArray(body.messages) ? body.messages.slice(-20) : [];
    if (!messages.length || messages.some(m => !["user", "assistant"].includes(m.role) || typeof m.content !== "string")) return json({ error: "Please send a valid message." }, 400);

    const contents = messages.map(m => ({
      role: m.role === "assistant" ? "model" : "user",
      parts: [{ text: m.content.slice(0, 12000) }]
    }));
    const response = await fetch("https://generativelanguage.googleapis.com/v1beta/models/gemini-3.5-flash-lite:generateContent", {
      method: "POST",
      headers: { "x-goog-api-key": geminiApiKey, "Content-Type": "application/json" },
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: "You are Gursahib's AI, a helpful, clear, and respectful assistant. Answer accurately and explain uncertainty when needed." }] },
        contents,
        generationConfig: { maxOutputTokens: 1200 }
      })
    });
    const result = await response.json().catch(() => ({}));
    if (!response.ok) return json({ error: result.error?.message || "Gemini could not complete your request." }, 502);
    const message = (result.candidates || []).flatMap(candidate => candidate.content?.parts || []).map(part => part.text || "").join("\n").trim();
    if (!message) return json({ error: result.promptFeedback?.blockReason ? "Gemini blocked this request. Please try rephrasing it." : "Gemini returned an empty response. Please try again." }, 502);
    return json({ message });
  }

  return json({ error: "Not found." }, 404);
}