import {
  USER_AGENT,
  WEB_ORIGIN,
  error,
  languageDefaultStorefront,
  publicGet,
  requestApple,
  t,
} from "./api.mjs";

const SESSION_KEY = "applePodcastsSession";
const STOREFRONT_PATH = "/v1/me/storefront";

let loginAttempt = 0;
let sessionGeneration = 0;
const sessionResetters = [];

export function onSessionReset(fn) {
  sessionResetters.push(fn);
}

function savedSession() {
  return host.storage.get(SESSION_KEY) || null;
}

function manualSettingToken(settings) {
  const raw =
    settings && typeof settings.mediaUserToken === "string"
      ? settings.mediaUserToken
      : host.setting("mediaUserToken");
  return typeof raw === "string" ? raw.trim() : "";
}

function isValidUserToken(token) {
  return typeof token === "string" && /^[\x21-\x7e]{10,8192}$/.test(token);
}

function cookieValue(cookieHeader, name) {
  if (typeof cookieHeader !== "string") return "";
  for (const part of cookieHeader.split(";")) {
    const eq = part.indexOf("=");
    if (eq <= 0) continue;
    if (part.slice(0, eq).trim() !== name) continue;
    const raw = part.slice(eq + 1).trim().replace(/^"(.*)"$/, "$1");
    try {
      return decodeURIComponent(raw);
    } catch {
      return raw;
    }
  }
  return "";
}

function parseStorefront(result) {
  const id = result?.data?.[0]?.id;
  if (typeof id !== "string" || !/^[a-z]{2}$/i.test(id)) {
    throw error("failed", "Apple Podcasts request failed.");
  }
  return id.toLowerCase();
}

function replaceSession(session) {
  sessionGeneration++;
  if (session) {
    host.storage.set(SESSION_KEY, session);
  } else {
    host.storage.remove(SESSION_KEY);
  }
  for (const reset of sessionResetters) {
    try {
      reset();
    } catch {}
  }
  try {
    host.cache?.invalidate?.(["home", "browse", "library", "profile"]);
  } catch {}
}

function commitSignIn(userToken, storefront) {
  const id = host.crypto.md5(userToken);
  const session = { id, storefront, userToken };
  if (savedSession()?.id === id) {
    host.storage.set(SESSION_KEY, session);
  } else {
    replaceSession(session);
  }
  return session;
}

function asAccount(session) {
  if (!session?.id) return null;
  const region = (session.storefront || "us").toUpperCase();
  return {
    id: session.id,
    name: `${t("Apple Podcasts")} (${region})`,
  };
}

function ensureSameSession(id, generation) {
  const current = savedSession();
  if (current?.id !== id || generation !== sessionGeneration) {
    throw error("signIn", "Apple Podcasts authorization expired or was rejected. Please sign in again.");
  }
  return current;
}

async function verifyUserToken(userToken) {
  const res = await requestApple(STOREFRONT_PATH, { userToken });
  return parseStorefront(res);
}

export function hasSession() {
  return Boolean(savedSession()?.userToken);
}

export function accountStorefront() {
  return savedSession()?.storefront || "";
}

export function activeStorefront(settingsOverride) {
  const raw =
    settingsOverride && typeof settingsOverride.storefront === "string"
      ? settingsOverride.storefront
      : host.setting("storefront");
  if (typeof raw === "string" && /^[a-z]{2}$/i.test(raw.trim())) {
    return raw.trim().toLowerCase();
  }
  return accountStorefront() || languageDefaultStorefront();
}

export function episodeLimitSetting() {
  const raw = parseInt(host.setting("episodeLimit") || "100", 10);
  if (!Number.isFinite(raw) || raw < 10) return 100;
  return Math.min(raw, 200);
}

export function makeClient(session, generation = sessionGeneration) {
  const check = () => ensureSameSession(session.id, generation);
  const request = (method, path, { params, body, ignoreBody, signal } = {}) =>
    requestApple(path, {
      method,
      params,
      body,
      ignoreBody,
      signal,
      userToken: session.userToken,
      check,
    });

  return {
    id: session.id,
    storefront: session.storefront,
    check,
    get: (path, params, opts) => request("GET", path, { ...opts, params }),
    post: (path, body, opts) => request("POST", path, { ...opts, body, ignoreBody: true }),
    put: (path, body, opts) => request("PUT", path, { ...opts, body, ignoreBody: true }),
    delete: (path, opts) => request("DELETE", path, { ...opts, ignoreBody: true }),
  };
}

export function personalClient(message = "Sign in to access your Apple Podcasts library.") {
  const session = savedSession();
  if (!session?.userToken) {
    throw error("signIn", message);
  }
  return makeClient(session, sessionGeneration);
}

export function optionalClient() {
  const session = savedSession();
  if (!session?.userToken) return null;
  return makeClient(session, sessionGeneration);
}

export async function account() {
  let session = savedSession();
  const generation = sessionGeneration;

  if (!session?.userToken) {
    const manual = manualSettingToken();
    if (!isValidUserToken(manual)) return null;
    try {
      const storefront = await verifyUserToken(manual);
      if (generation !== sessionGeneration) return null;
      session = commitSignIn(manual, storefront);
      return asAccount(session);
    } catch {
      return null;
    }
  }

  try {
    const client = makeClient(session, generation);
    const storefront = parseStorefront(await client.get(STOREFRONT_PATH));
    if (storefront !== session.storefront) {
      const updated = { ...ensureSameSession(session.id, generation), storefront };
      host.storage.set(SESSION_KEY, updated);
      session = updated;
    }
  } catch (err) {
    if (err?.code === "signIn" && generation === sessionGeneration) {
      replaceSession(null);
      return null;
    }
  }

  return generation === sessionGeneration ? asAccount(savedSession()) : null;
}

export async function signIn() {
  const attempt = ++loginAttempt;

  // Fallback path: if user pasted a manual media-user-token in plugin settings, verify it directly.
  const manual = manualSettingToken();
  if (isValidUserToken(manual)) {
    const storefront = await verifyUserToken(manual);
    if (attempt !== loginAttempt) return null;
    const session = commitSignIn(manual, storefront);
    return asAccount(session);
  }

  if (typeof host.webSignIn !== "function") {
    throw error(
      "setup",
      "This version of YesPlayMusic does not support web sign-in. Paste media-user-token in plugin settings instead.",
    );
  }

  const sf = activeStorefront();
  let cookie = "";
  try {
    ({ cookie } = await host.webSignIn({
      url: `${WEB_ORIGIN}/${sf}/browse`,
      cookiesOf: WEB_ORIGIN,
      until: ["media-user-token"],
      userAgent: USER_AGENT,
    }));
  } catch (cause) {
    if (attempt !== loginAttempt) return null;
    const msg = String(cause?.message ?? cause ?? "");
    if (/cancel|closed by|window.*clos/i.test(msg)) {
      throw error("signIn", "Apple Podcasts sign-in was cancelled.");
    }
    throw error(
      "setup",
      "Could not open the Apple Podcasts sign-in window. Check your system WebView, or paste media-user-token in plugin settings.",
    );
  }

  if (attempt !== loginAttempt) return null;

  const userToken = cookieValue(cookie, "media-user-token");
  if (!isValidUserToken(userToken)) {
    throw error(
      "signIn",
      "Apple Podcasts did not return a valid login token. Please sign in to your Apple Account in the window.",
    );
  }

  const storefront = await verifyUserToken(userToken);
  if (attempt !== loginAttempt) return null;

  const session = commitSignIn(userToken, storefront);
  return asAccount(session);
}

export function signOut() {
  loginAttempt++;
  replaceSession(null);
}

export async function testConnection({ settings = {} } = {}) {
  const manual = manualSettingToken(settings);
  if (isValidUserToken(manual)) {
    await verifyUserToken(manual);
    return t("Apple Podcasts account connection succeeded.");
  }

  const session = savedSession();
  if (session?.userToken) {
    await makeClient(session, sessionGeneration).get(STOREFRONT_PATH);
    return t("Apple Podcasts account connection succeeded.");
  }

  const sf = activeStorefront(settings);
  await publicGet(`/v1/catalog/${sf}/charts`, {
    chart: "top",
    genre: 26,
    types: "podcasts",
    limit: 1,
  });
  return t("Apple Podcasts catalog connection succeeded. Sign in for your personal library.");
}

export async function profile() {
  const client = personalClient();
  const session = savedSession();

  const [showsRes, episodesRes] = await Promise.allSettled([
    client.get("/v1/me/library/podcasts", { limit: 100 }),
    client.get("/v1/me/library/podcast-episodes", { limit: 100 }),
  ]);

  const showCount = showsRes.status === "fulfilled" ? (showsRes.value?.data?.length ?? 0) : 0;
  const savedEpCount =
    episodesRes.status === "fulfilled" ? (episodesRes.value?.data?.length ?? 0) : 0;

  return {
    name: `${t("Apple Podcasts")} (${session.storefront.toUpperCase()})`,
    facts: [
      { label: t("Account storefront"), value: session.storefront.toUpperCase() },
    ],
    stats: [
      { label: t("Followed Shows"), value: showCount, link: "albums" },
      { label: t("Saved Episodes"), value: savedEpCount, link: "songs" },
    ],
  };
}
