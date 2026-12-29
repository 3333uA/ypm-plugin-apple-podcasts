export const WEB_ORIGIN = "https://podcasts.apple.com";
export const API_ORIGIN = "https://amp-api.podcasts.apple.com";
export const USER_AGENT =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Safari/605.1.15";

const DEV_TOKEN_KEY = "applePodcastsDevToken";

let cachedToken = "";
let refreshPromise = null;

export function t(text) {
  return typeof host?.t === "function" ? host.t(text) : text;
}

export function error(code, text) {
  return Object.assign(new Error(t(text)), { code });
}

export function languageTag() {
  const raw = (typeof host?.language === "function" ? host.language() : "") || "en";
  const lower = raw.toLowerCase();
  if (lower === "zh" || lower === "zh-cn" || lower.startsWith("zh-hans")) return "zh-Hans-CN";
  if (lower === "zh-tw" || lower.startsWith("zh-hant")) return "zh-Hant-TW";
  if (lower === "zh-hk" || lower === "zh-mo") return "zh-Hant-HK";
  if (lower === "ja" || lower === "ja-jp") return "ja-JP";
  if (lower === "ko" || lower === "ko-kr") return "ko-KR";
  if (lower === "en") return "en-US";
  if (/^[a-z]{2}-[a-z]{2}$/i.test(raw)) return raw;
  return "en-US";
}

export function languageDefaultStorefront() {
  const raw = (typeof host?.language === "function" ? host.language() : "") || "";
  const lower = raw.toLowerCase();
  if (lower === "zh" || lower === "zh-cn" || lower.startsWith("zh-hans")) return "cn";
  if (lower === "zh-tw" || lower.startsWith("zh-hant")) return "tw";
  if (lower === "zh-hk" || lower === "zh-mo") return "hk";
  if (lower.startsWith("ja")) return "jp";
  if (lower.startsWith("ko")) return "kr";
  if (lower.startsWith("de")) return "de";
  if (lower.startsWith("fr")) return "fr";
  return "us";
}

function jwtExpiryMs(token) {
  try {
    const payload = token.split(".")[1].replace(/-/g, "+").replace(/_/g, "/");
    const padded = payload + "=".repeat((4 - (payload.length % 4)) % 4);
    const claims = JSON.parse(atob(padded));
    return Number.isFinite(claims.exp) ? claims.exp * 1000 : 0;
  } catch {
    return 0;
  }
}

function isValidDeveloperToken(token) {
  return (
    typeof token === "string" &&
    token.length >= 64 &&
    token.length <= 4096 &&
    /^[\w-]+\.[\w-]+\.[\w-]+$/.test(token) &&
    jwtExpiryMs(token) > Date.now() + 5 * 60_000
  );
}

function getStoredDeveloperToken() {
  if (isValidDeveloperToken(cachedToken)) return cachedToken;
  const saved = host.storage.get(DEV_TOKEN_KEY);
  if (isValidDeveloperToken(saved)) {
    cachedToken = saved;
    return saved;
  }
  return "";
}

async function fetchWebText(url, signal) {
  const res = await fetch(url, {
    headers: { "User-Agent": USER_AGENT },
    redirect: "follow",
    signal,
  });
  if (!res.ok) {
    throw new Error(`${t("Apple Podcasts web request failed.")} (HTTP ${res.status})`);
  }
  return res.text();
}

async function refreshDeveloperToken(rejected = "") {
  if (refreshPromise) return refreshPromise;
  refreshPromise = (async () => {
    const existing = getStoredDeveloperToken();
    if (existing && existing !== rejected) return existing;

    const signal = AbortSignal.timeout(15_000);
    const html = await fetchWebText(`${WEB_ORIGIN}/us/browse`, signal);
    const findToken = (text) =>
      (text.match(/eyJ[\w-]{10,}\.[\w-]+\.[\w-]+/g) ?? []).find(
        (candidate) => candidate !== rejected && isValidDeveloperToken(candidate),
      );

    let token = findToken(html);
    if (!token) {
      const scripts = [
        ...new Set(html.match(/\/assets\/index[~-][^"'\s<>]+\.js/g) ?? []),
      ].slice(0, 10);
      for (const scriptPath of scripts) {
        const script = await fetchWebText(`${WEB_ORIGIN}${scriptPath}`, signal).catch(() => "");
        token = findToken(script);
        if (token) break;
      }
    }
    if (!token) {
      throw error("failed", "Could not load the Apple Podcasts web token.");
    }
    cachedToken = token;
    host.storage.set(DEV_TOKEN_KEY, token);
    return token;
  })();

  try {
    return await refreshPromise;
  } finally {
    refreshPromise = null;
  }
}

export async function getDeveloperToken(forceRefresh = false, rejected = "") {
  if (!forceRefresh) {
    const existing = getStoredDeveloperToken();
    if (existing && existing !== rejected) return existing;
  }
  return refreshDeveloperToken(rejected);
}

export function checkedApiUrl(path, params) {
  const url = new URL(path, API_ORIGIN);
  if (
    url.origin !== API_ORIGIN ||
    url.username ||
    url.password ||
    !/^\/v1\/(?:me(?:\/|$)|catalog(?:\/|$)|editorial(?:\/|$)|storefronts$)/.test(url.pathname)
  ) {
    throw error("failed", "Apple Podcasts request failed.");
  }
  if (params) {
    for (const [k, v] of Object.entries(params)) {
      if (v !== undefined && v !== null && v !== "") {
        url.searchParams.set(k, String(v));
      }
    }
  }
  if (!url.searchParams.has("l") && !url.pathname.startsWith("/v1/me/storefront")) {
    url.searchParams.set("l", languageTag());
  }
  return url.href;
}

async function performRequest(url, devToken, userToken, options = {}) {
  const method = options.method ?? (options.body === undefined ? "GET" : "POST");
  const headers = {
    Authorization: `Bearer ${devToken}`,
    Origin: WEB_ORIGIN,
    Referer: `${WEB_ORIGIN}/`,
    "User-Agent": USER_AGENT,
    Accept: "application/json",
  };
  if (userToken) {
    headers["media-user-token"] = userToken;
  }
  if (options.body !== undefined) {
    headers["Content-Type"] = "application/json";
  }

  const res = await fetch(url, {
    method,
    headers,
    body: options.body === undefined ? undefined : JSON.stringify(options.body),
    redirect: "error",
    signal: options.signal ?? AbortSignal.timeout(15_000),
  });

  if (res.status === 401 || res.status === 403) {
    throw Object.assign(
      error("signIn", "Apple Podcasts authorization expired or was rejected. Please sign in again."),
      { status: res.status },
    );
  }
  if (res.status === 404) {
    throw Object.assign(error("unavailable", "This item is unavailable on Apple Podcasts."), {
      status: 404,
    });
  }
  if (!res.ok) {
    throw Object.assign(new Error(`${t("Apple Podcasts request failed.")} (HTTP ${res.status})`), {
      status: res.status,
    });
  }
  if (options.ignoreBody || res.status === 204 || res.status === 202) {
    return null;
  }
  const text = await res.text();
  if (!text) return null;
  return JSON.parse(text);
}

export async function requestApple(path, { params, userToken = "", check, ...options } = {}) {
  const url = checkedApiUrl(path, params);
  const token = await getDeveloperToken();
  check?.();
  try {
    const result = await performRequest(url, token, userToken, options);
    check?.();
    return result;
  } catch (err) {
    check?.();
    if (err?.status !== 401) throw err;
    const refreshed = await getDeveloperToken(true, token);
    check?.();
    const result = await performRequest(url, refreshed, userToken, options);
    check?.();
    return result;
  }
}

export function publicGet(path, params, options = {}) {
  return requestApple(path, { ...options, params, method: "GET" });
}
