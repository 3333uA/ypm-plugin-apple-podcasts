import { error, t } from "./api.mjs";
import { hasSession, onSessionReset, optionalClient, personalClient } from "./account.mjs";
import { toAlbum, toTrack } from "./models.mjs";

const PAGE_SIZE = 30;
const CACHE_TTL = 5 * 60_000;

let savedEpisodeIds = null;
let savedEpisodesFetchedAt = 0;
let followedShowIds = null;
let followedShowsFetchedAt = 0;

onSessionReset(() => {
  savedEpisodeIds = null;
  savedEpisodesFetchedAt = 0;
  followedShowIds = null;
  followedShowsFetchedAt = 0;
});

function invalidateLibrary(extra = []) {
  try {
    host.cache?.invalidate?.(["library", "home", "profile", ...extra]);
  } catch {}
}

export async function fetchPersonalPage(path, { limit = PAGE_SIZE, offset = 0, includePodcast = false } = {}) {
  const client = personalClient();
  const params = { limit };
  if (offset > 0) params.offset = offset;
  if (includePodcast) params["include[podcast-episodes]"] = "podcast";
  try {
    const res = await client.get(path, params);
    return {
      data: Array.isArray(res?.data) ? res.data : [],
      next: res?.next || null,
    };
  } catch (err) {
    if (err?.status === 404) {
      return { data: [], next: null };
    }
    throw err;
  }
}

async function ensureSavedEpisodeIds() {
  if (!hasSession()) return new Set();
  if (savedEpisodeIds && Date.now() - savedEpisodesFetchedAt < CACHE_TTL) {
    return savedEpisodeIds;
  }
  const set = new Set();
  let offset = 0;
  for (let page = 0; page < 5; page++) {
    const { data, next } = await fetchPersonalPage("/v1/me/library/podcast-episodes", {
      limit: 100,
      offset,
    });
    for (const item of data) {
      if (item?.id) set.add(String(item.id));
    }
    if (!next || data.length === 0) break;
    offset += data.length;
  }
  savedEpisodeIds = set;
  savedEpisodesFetchedAt = Date.now();
  return set;
}

async function ensureFollowedShowIds() {
  if (!hasSession()) return new Set();
  if (followedShowIds && Date.now() - followedShowsFetchedAt < CACHE_TTL) {
    return followedShowIds;
  }
  const set = new Set();
  let offset = 0;
  for (let page = 0; page < 5; page++) {
    const { data, next } = await fetchPersonalPage("/v1/me/library/podcasts", {
      limit: 100,
      offset,
    });
    for (const item of data) {
      if (item?.id) set.add(String(item.id));
    }
    if (!next || data.length === 0) break;
    offset += data.length;
  }
  followedShowIds = set;
  followedShowsFetchedAt = Date.now();
  return set;
}

export async function isFollowedShow(id) {
  if (!hasSession()) return false;
  try {
    const set = await ensureFollowedShowIds();
    return set.has(String(id));
  } catch {
    return false;
  }
}

export async function savedAlbums({ offset = 0 } = {}) {
  if (!hasSession()) return { albums: [], more: false };
  const { data, next } = await fetchPersonalPage("/v1/me/library/podcasts", {
    limit: PAGE_SIZE,
    offset,
  });
  const albums = data.map((show) => toAlbum(show, { saved: true })).filter(Boolean);
  if (offset === 0 && !next) {
    followedShowIds = new Set(albums.map((a) => a.id));
    followedShowsFetchedAt = Date.now();
  }
  return { albums, more: Boolean(next) };
}

export async function saveAlbum({ id, on } = {}) {
  const client = personalClient("Sign in to follow shows or save episodes.");
  const showId = String(id || "").trim();
  if (!/^\d+$/.test(showId)) {
    throw error("unavailable", "This item is unavailable on Apple Podcasts.");
  }
  if (on) {
    await client.post(`/v1/me/library/podcasts/${showId}`);
    if (followedShowIds) followedShowIds.add(showId);
  } else {
    await client.delete(`/v1/me/library/podcasts/${showId}`);
    if (followedShowIds) followedShowIds.delete(showId);
  }
  invalidateLibrary([`album/${showId}`]);
}

export async function liked({ offset = 0 } = {}) {
  if (!hasSession()) return { tracks: [], more: false };
  const { data, next } = await fetchPersonalPage("/v1/me/library/podcast-episodes", {
    limit: PAGE_SIZE,
    offset,
    includePodcast: true,
  });
  const tracks = data.map((ep) => toTrack(ep)).filter(Boolean);
  if (offset === 0 && !next) {
    savedEpisodeIds = new Set(tracks.map((tr) => tr.id));
    savedEpisodesFetchedAt = Date.now();
  }
  return { tracks, more: Boolean(next) };
}

export async function isLiked({ ids = [] } = {}) {
  const result = {};
  if (!hasSession() || !Array.isArray(ids) || ids.length === 0) {
    for (const id of ids) result[String(id)] = false;
    return result;
  }
  let set;
  try {
    set = await ensureSavedEpisodeIds();
  } catch {
    set = new Set();
  }
  for (const id of ids) {
    const key = String(id);
    result[key] = set.has(key);
  }
  return result;
}

export async function like({ id, on } = {}) {
  const client = personalClient("Sign in to follow shows or save episodes.");
  const epId = String(id || "").trim();
  if (!/^\d+$/.test(epId)) {
    throw error("unavailable", "This item is unavailable on Apple Podcasts.");
  }
  if (on) {
    await client.post(`/v1/me/library/podcast-episodes/${epId}`);
    if (savedEpisodeIds) savedEpisodeIds.add(epId);
  } else {
    await client.delete(`/v1/me/library/podcast-episodes/${epId}`);
    if (savedEpisodeIds) savedEpisodeIds.delete(epId);
  }
  invalidateLibrary(["playlist/me:saved-episodes"]);
}

export async function recent() {
  if (!hasSession()) return [];
  try {
    const { data } = await fetchPersonalPage("/v1/me/recent/played/podcast-episodes", {
      limit: 30,
      includePodcast: true,
    });
    return data.map((ep) => toTrack(ep)).filter(Boolean);
  } catch {
    return [];
  }
}

export async function played({ id } = {}) {
  if (host.setting("syncPlayback") !== "true") return;
  const client = optionalClient();
  if (!client) return;
  const epId = String(id || "").trim();
  if (!/^\d+$/.test(epId)) return;
  try {
    await client.put(`/v1/me/playback/positions/podcast-episodes/${epId}`, {
      type: "playback-positions",
      attributes: {
        completed: true,
        recordedAtTimestamp: Date.now(),
      },
    });
  } catch {}
}

export async function playlists() {
  if (!hasSession()) return [];

  const [contRes, latestRes, savedRes] = await Promise.allSettled([
    fetchPersonalPage("/v1/me/continue-playing/podcast-episodes", { limit: 1, includePodcast: true }),
    fetchPersonalPage("/v1/me/library/latest-episodes", { limit: 1, includePodcast: true }),
    fetchPersonalPage("/v1/me/library/podcast-episodes", { limit: 1, includePodcast: true }),
  ]);

  const coverOf = (res) => {
    if (res.status !== "fulfilled") return undefined;
    const tr = toTrack(res.value.data[0]);
    return tr?.album?.imageUrl;
  };

  return [
    {
      id: "me:continue-playing",
      name: t("Continue Playing"),
      subtitle: t("Pick up where you left off"),
      description: t("Pick up where you left off"),
      imageUrl: coverOf(contRes),
      mine: true,
      fixed: true,
    },
    {
      id: "me:latest-episodes",
      name: t("Latest Episodes"),
      subtitle: t("New releases from followed shows"),
      description: t("New releases from followed shows"),
      imageUrl: coverOf(latestRes),
      mine: true,
      fixed: true,
    },
    {
      id: "me:new-episodes",
      name: t("New Episodes"),
      subtitle: t("New releases from followed shows"),
      description: t("New releases from followed shows"),
      imageUrl: coverOf(latestRes),
      mine: true,
      fixed: true,
    },
    {
      id: "me:saved-episodes",
      name: t("Saved Episodes"),
      subtitle: t("Episodes you saved in Apple Podcasts"),
      description: t("Episodes you saved in Apple Podcasts"),
      imageUrl: coverOf(savedRes),
      mine: true,
      fixed: true,
    },
  ];
}
