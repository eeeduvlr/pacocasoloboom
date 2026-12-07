import crypto from "crypto";

const COOKIE_NAME = "pacoca_admin";
const SESSION_SECONDS = 8 * 60 * 60;

function safeEqual(a, b) {
  const left = Buffer.from(String(a || ""));
  const right = Buffer.from(String(b || ""));
  return left.length === right.length && crypto.timingSafeEqual(left, right);
}

function getCookie(req, name) {
  const header = req.headers.cookie || "";
  const item = header.split(";").map(v => v.trim()).find(v => v.startsWith(name + "="));
  return item ? decodeURIComponent(item.slice(name.length + 1)) : "";
}

function sign(value, secret) {
  return crypto.createHmac("sha256", secret).update(value).digest("base64url");
}

function createSession(secret) {
  const payload = Buffer.from(JSON.stringify({
    exp: Math.floor(Date.now() / 1000) + SESSION_SECONDS
  })).toString("base64url");
  return `${payload}.${sign(payload, secret)}`;
}

function isAuthenticated(req, secret) {
  const token = getCookie(req, COOKIE_NAME);
  if (!token) return false;
  const [payload, signature] = token.split(".");
  if (!payload || !signature || !safeEqual(signature, sign(payload, secret))) return false;
  try {
    const data = JSON.parse(Buffer.from(payload, "base64url").toString("utf8"));
    return Number(data.exp) > Math.floor(Date.now() / 1000);
  } catch {
    return false;
  }
}

function setCookie(res, value, maxAge) {
  res.setHeader("Set-Cookie",
    `${COOKIE_NAME}=${encodeURIComponent(value)}; HttpOnly; Secure; SameSite=Strict; Path=/api; Max-Age=${maxAge}`);
}

function clearCookie(res) {
  setCookie(res, "", 0);
}

function json(res, status, data) {
  return res.status(status).json(data);
}

async function readBody(req) {
  if (req.body && typeof req.body === "object") return req.body;
  let raw = "";
  for await (const chunk of req) raw += chunk;
  try { return JSON.parse(raw || "{}"); } catch { return {}; }
}

function config() {
  const url = process.env.SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  const riotKey = process.env.RIOT_API_KEY;
  const adminPassword = process.env.ADMIN_PASSWORD;
  const sessionSecret = process.env.ADMIN_SESSION_SECRET;
  if (!url || !key || !riotKey || !adminPassword || !sessionSecret) {
    throw new Error("Configure SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, RIOT_API_KEY, ADMIN_PASSWORD e ADMIN_SESSION_SECRET na Vercel.");
  }
  if (sessionSecret.length < 32) throw new Error("ADMIN_SESSION_SECRET precisa ter pelo menos 32 caracteres.");
  return { url: url.replace(/\/$/, ""), key, riotKey, adminPassword, sessionSecret };
}

function sbHeaders(key, extra = {}) {
  return {
    apikey: key,
    Authorization: `Bearer ${key}`,
    "Content-Type": "application/json",
    ...extra
  };
}

async function supabase(url, key, path, options = {}) {
  const response = await fetch(`${url}/rest/v1/${path}`, {
    ...options,
    headers: sbHeaders(key, options.headers || {})
  });
  const text = await response.text();
  if (!response.ok) throw new Error(`Supabase (${response.status}): ${text}`);
  return text ? JSON.parse(text) : [];
}

async function riotGet(url, riotKey) {
  const response = await fetch(url, {
    headers: { "X-Riot-Token": riotKey },
    cache: "no-store"
  });
  const text = await response.text();
  if (!response.ok) {
    let message = text;
    try { message = JSON.parse(text).status?.message || text; } catch {}
    throw new Error(`Riot API (${response.status}): ${message}`);
  }
  return text ? JSON.parse(text) : null;
}

export default async function handler(req, res) {
  let cfg;
  try {
    cfg = config();
  } catch (error) {
    return json(res, 500, { error: error.message });
  }

  if (req.method === "POST") {
    const body = await readBody(req);

    if (body.action === "login") {
      if (!safeEqual(body.password, cfg.adminPassword)) {
        return json(res, 401, { error: "Senha incorreta." });
      }
      setCookie(res, createSession(cfg.sessionSecret), SESSION_SECONDS);
      return json(res, 200, { success: true });
    }

    if (body.action === "logout") {
      clearCookie(res);
      return json(res, 200, { success: true });
    }

    if (!isAuthenticated(req, cfg.sessionSecret)) {
      return json(res, 401, { error: "Acesso não autorizado. Entre novamente." });
    }

    if (body.action === "add") {
      const gameName = String(body.gameName || "").trim();
      const tagLine = String(body.tagLine || "").trim().replace(/^#/, "");
      if (!gameName || !tagLine) return json(res, 400, { error: "Informe o Riot ID e a tag." });

      try {
        const current = await supabase(
          cfg.url, cfg.key,
          "players?select=id,game_name,tag_line&order=created_at.asc"
        );
        if (current.length >= 4) return json(res, 409, { error: "As quatro vagas já estão preenchidas." });

        const duplicate = current.some(p =>
          p.game_name.toLowerCase() === gameName.toLowerCase() &&
          p.tag_line.toLowerCase() === tagLine.toLowerCase()
        );
        if (duplicate) return json(res, 409, { error: "Essa conta já está cadastrada." });

        const account = await riotGet(
          `https://americas.api.riotgames.com/riot/account/v1/accounts/by-riot-id/${encodeURIComponent(gameName)}/${encodeURIComponent(tagLine)}`,
          cfg.riotKey
        );

        const entries = await riotGet(
          `https://br1.api.riotgames.com/lol/league/v4/entries/by-puuid/${encodeURIComponent(account.puuid)}`,
          cfg.riotKey
        );
        const solo = (entries || []).find(e => e.queueType === "RANKED_SOLO_5x5");

        const player = {
          game_name: account.gameName || gameName,
          tag_line: account.tagLine || tagLine,
          puuid: account.puuid,
          tier: solo?.tier || "UNRANKED",
          division: solo?.rank || null,
          lp: solo?.leaguePoints || 0,
          wins: solo?.wins || 0,
          losses: solo?.losses || 0,
          updated_at: new Date().toISOString()
        };

        const inserted = await supabase(
          cfg.url, cfg.key,
          "players?on_conflict=game_name,tag_line&select=id,game_name,tag_line,tier,division,lp,wins,losses",
          {
            method: "POST",
            headers: { Prefer: "resolution=merge-duplicates,return=representation" },
            body: JSON.stringify(player)
          }
        );

        return json(res, 200, { success: true, player: inserted[0] || player });
      } catch (error) {
        return json(res, 400, { error: error.message });
      }
    }

    return json(res, 400, { error: "Ação inválida." });
  }

  if (req.method === "GET") {
    if (!isAuthenticated(req, cfg.sessionSecret)) {
      return json(res, 401, { error: "Acesso não autorizado." });
    }
    try {
      const players = await supabase(
        cfg.url, cfg.key,
        "players?select=id,game_name,tag_line,tier,division,lp,wins,losses,updated_at&order=created_at.asc"
      );
      return json(res, 200, { players });
    } catch (error) {
      return json(res, 500, { error: error.message });
    }
  }

  if (req.method === "DELETE") {
    if (!isAuthenticated(req, cfg.sessionSecret)) {
      return json(res, 401, { error: "Acesso não autorizado." });
    }
    const body = await readBody(req);
    const playerId = String(body.playerId || "");
    if (!/^[0-9a-f-]{36}$/i.test(playerId)) {
      return json(res, 400, { error: "Participante inválido." });
    }

    try {
      // Remove dependências primeiro para não deixar histórico órfão.
      await supabase(cfg.url, cfg.key, `player_champions?player_id=eq.${encodeURIComponent(playerId)}`, { method: "DELETE" });
      await supabase(cfg.url, cfg.key, `rank_history?player_id=eq.${encodeURIComponent(playerId)}`, { method: "DELETE" });
      await supabase(cfg.url, cfg.key, `players?id=eq.${encodeURIComponent(playerId)}`, { method: "DELETE" });
      return json(res, 200, { success: true });
    } catch (error) {
      return json(res, 500, { error: error.message });
    }
  }

  res.setHeader("Allow", "GET, POST, DELETE");
  return json(res, 405, { error: "Método não permitido." });
}
