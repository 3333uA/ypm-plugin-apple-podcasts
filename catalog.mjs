import { error, publicGet, t } from "./api.mjs";
import { activeStorefront, episodeLimitSetting, optionalClient } from "./account.mjs";
import { isFollowedShow } from "./library.mjs";
import {
  parsePodcastLink,
  toAlbum,
  toChannelArtist,
  toCreatorArtist,
  toTrack,
} from "./models.mjs";

const SEARCH_PAGE_SIZE = 25;

export async function catalogGet(pathFn, params = {}, preferredStorefront = "") {
  const client = optionalClient();
  const primary = preferredStorefront || activeStorefront();
  const doGet = (sf) => {
    const path = pathFn(sf);
    return client ? client.get(path, params) : publicGet(path, params);
  };

  try {
    return await doGet(primary);
  } catch (err) {
    if (err?.status === 404 && primary !== "us") {
      return doGet("us");
    }
    throw err;
  }
}

async function resolveLinkSearch(link) {
  const sf = link.storefront || activeStorefront();
  const tracks = [];
  const albums = [];
  const artists = [];

  if (link.type === "episode" && link.episodeId) {
    const res = await catalogGet(
      (s) => `/v1/catalog/${s}/podcast-episodes/${link.episodeId}`,
      { include: "podcast" },
      sf,
    ).catch(() => null);
    const ep = res?.data?.[0];
    if (ep) {
      const tr = toTrack(ep);
      if (tr) tracks.push(tr);
      const show = ep.relationships?.podcast?.data?.[0];
      if (show) {
        const alb = toAlbum(show);
        if (alb) albums.push(alb);
      }
    }
  }

  if ((link.type === "podcast" || (link.type === "episode" && albums.length === 0)) && link.showId) {
    const res = await catalogGet(
      (s) => `/v1/catalog/${s}/podcasts/${link.showId}`,
      { include: "artists,channel" },
      sf,
    ).catch(() => null);
    const show = res?.data?.[0];
    if (show) {
      const alb = toAlbum(show);
      if (alb) albums.push(alb);
    }
  }

  if (link.type === "channel" && link.channelId) {
    const res = await catalogGet(
      (s) => `/v1/catalog/${s}/podcast-channels/${link.channelId}`,
      {},
      sf,
    ).catch(() => null);
    const ch = res?.data?.[0];
    if (ch) {
      const art = toChannelArtist(ch);
      if (art) artists.push(art);
    }
  }

  if (link.type === "artist" && link.artistId) {
    const res = await catalogGet(
      (s) => `/v1/catalog/${s}/artists/${link.artistId}`,
      {},
      sf,
    ).catch(() => null);
    const ar = res?.data?.[0];
    if (ar) {
      const art = toCreatorArtist(ar);
      if (art) artists.push(art);
    }
  }

  return { tracks, albums, artists, more: false };
}

export async function search({ query = "", kind = "", offset = 0 } = {}) {
  const trimmed = String(query || "").trim();
  if (!trimmed) return { tracks: [], albums: [], artists: [], more: false };

  const link = parsePodcastLink(trimmed);
  if (link && offset === 0) {
    return resolveLinkSearch(link);
  }

  let types = "podcasts,podcast-episodes,podcast-channels";
  if (kind === "tracks") types = "podcast-episodes";
  else if (kind === "albums") types = "podcasts";
  else if (kind === "artists") types = "podcast-channels,podcasts";

  const params = {
    term: trimmed,
    types,
    limit: SEARCH_PAGE_SIZE,
    "include[podcast-episodes]": "podcast",
    "include[podcasts]": "artists,channel",
  };
  if (offset > 0) params.offset = offset;

  const res = await catalogGet((sf) => `/v1/catalog/${sf}/search`, params);
  const results = res?.results || {};

  const epBucket = results["podcast-episodes"];
  const showBucket = results.podcasts;
  const chanBucket = results["podcast-channels"];

  const tracks = (epBucket?.data || []).map((ep) => toTrack(ep)).filter(Boolean);
  const albums = (showBucket?.data || []).map((sh) => toAlbum(sh)).filter(Boolean);

  const artists = [];
  const seenArtists = new Set();
  for (const ch of chanBucket?.data || []) {
    const art = toChannelArtist(ch);
    if (art && !seenArtists.has(art.id)) {
      seenArtists.add(art.id);
      artists.push(art);
    }
  }
  if (kind === "artists" || artists.length === 0) {
    for (const alb of albums) {
      const a = alb.artists?.[0];
      if (a && !seenArtists.has(a.id)) {
        seenArtists.add(a.id);
        artists.push({
          ...a,
          ...(a.imageUrl ? {} : alb.imageUrl ? { imageUrl: alb.imageUrl, images: alb.images } : {}),
        });
      }
    }
  }

  let more = false;
  if (kind === "tracks") more = Boolean(epBucket?.next);
  else if (kind === "albums") more = Boolean(showBucket?.next);
  else if (kind === "artists") more = Boolean(chanBucket?.next || showBucket?.next);
  else more = Boolean(epBucket?.next || showBucket?.next);

  return { tracks, albums, artists, more };
}

export async function suggest({ query = "" } = {}) {
  const trimmed = String(query || "").trim();
  if (!trimmed || /^https?:\/\//i.test(trimmed)) return [];
  try {
    const res = await catalogGet((sf) => `/v1/catalog/${sf}/search/suggestions`, {
      term: trimmed,
      kinds: "terms",
      limit: 8,
    });
    const list = res?.results?.suggestions || [];
    return list
      .map((item) => item?.displayTerm || item?.searchTerm)
      .filter((s) => typeof s === "string" && s.length > 0);
  } catch {
    return [];
  }
}

export async function hotSearches() {
  try {
    const res = await catalogGet((sf) => `/v1/catalog/${sf}/charts`, {
      chart: "top",
      genre: 26,
      types: "podcasts",
      limit: 12,
    });
    const list = res?.results?.podcasts?.[0]?.data || [];
    return list
      .map((show) => {
        const name = show?.attributes?.name;
        const hint = show?.attributes?.artistName;
        return name ? { word: name, ...(hint ? { hint } : {}) } : null;
      })
      .filter(Boolean);
  } catch {
    return [];
  }
}

export async function album({ id } = {}) {
  const showId = String(id || "").trim();
  if (!/^\d+$/.test(showId)) {
    throw error("unavailable", "This item is unavailable on Apple Podcasts.");
  }

  const [showRes, saved] = await Promise.all([
    catalogGet((sf) => `/v1/catalog/${sf}/podcasts/${showId}`, {
      include: "episodes,artists,channel",
      extend: "editorialNotes,feedUrl",
    }),
    isFollowedShow(showId),
  ]);

  const show = showRes?.data?.[0];
  if (!show) {
    throw error("unavailable", "This item is unavailable on Apple Podcasts.");
  }

  const maxEpisodes = episodeLimitSetting();
  const rawEpisodes = [];
  const seenIds = new Set();

  const initial = show.relationships?.episodes?.data || [];
  for (const ep of initial) {
    if (ep?.id && !seenIds.has(ep.id)) {
      seenIds.add(ep.id);
      rawEpisodes.push(ep);
    }
  }

  let nextHref = show.relationships?.episodes?.next || "";
  const showStorefront =
    show.href?.match(/^\/v1\/catalog\/([a-z]{2})\//i)?.[1]?.toLowerCase() || activeStorefront();

  while (nextHref && rawEpisodes.length < maxEpisodes) {
    const remaining = maxEpisodes - rawEpisodes.length;
    const pageLimit = Math.min(50, remaining);
    const nextRes = await catalogGet(
      () => nextHref,
      { limit: pageLimit },
      showStorefront,
    ).catch(() => null);
    const items = nextRes?.data || [];
    if (items.length === 0) break;
    for (const ep of items) {
      if (ep?.id && !seenIds.has(ep.id)) {
        seenIds.add(ep.id);
        rawEpisodes.push(ep);
      }
    }
    nextHref = nextRes?.next || "";
  }

  const albumObj = toAlbum(show, { saved });
  const tracks = rawEpisodes.map((ep) => toTrack(ep, show)).filter(Boolean);
  return { album: albumObj, tracks };
}

export async function artist({ id } = {}) {
  const rawId = String(id || "").trim();
  if (!rawId) {
    throw error("unavailable", "This item is unavailable on Apple Podcasts.");
  }

  if (rawId.startsWith("channel:")) {
    const channelId = rawId.slice("channel:".length);
    const res = await catalogGet((sf) => `/v1/catalog/${sf}/podcast-channels/${channelId}`, {
      include: "podcasts",
    });
    const ch = res?.data?.[0];
    if (!ch) throw error("unavailable", "This item is unavailable on Apple Podcasts.");
    const albums = (ch.relationships?.podcasts?.data || []).map((sh) => toAlbum(sh)).filter(Boolean);
    return {
      artist: toChannelArtist(ch),
      tracks: [],
      albums,
      related: [],
    };
  }

  if (rawId.startsWith("artist:") || /^\d+$/.test(rawId)) {
    const artistId = rawId.startsWith("artist:") ? rawId.slice("artist:".length) : rawId;
    const res = await catalogGet((sf) => `/v1/catalog/${sf}/artists/${artistId}`, {
      include: "podcasts",
    });
    const ar = res?.data?.[0];
    if (!ar) throw error("unavailable", "This item is unavailable on Apple Podcasts.");
    const albums = (ar.relationships?.podcasts?.data || []).map((sh) => toAlbum(sh)).filter(Boolean);
    const artistObj = toCreatorArtist(ar);
    if (!artistObj.imageUrl && albums[0]?.imageUrl) {
      artistObj.imageUrl = albums[0].imageUrl;
      artistObj.images = albums[0].images;
    }
    return {
      artist: artistObj,
      tracks: [],
      albums,
      related: [],
    };
  }

  if (rawId.startsWith("creator:")) {
    const name = decodeURIComponent(rawId.slice("creator:".length));
    const found = await search({ query: name, kind: "albums", offset: 0 });
    const exact = found.albums.filter((a) =>
      (a.artists || []).some((ar) => ar.name.toLowerCase() === name.toLowerCase()),
    );
    const albums = exact.length > 0 ? exact : found.albums;
    return {
      artist: {
        id: rawId,
        name,
        ...(albums[0]?.imageUrl ? { imageUrl: albums[0].imageUrl, images: albums[0].images } : {}),
      },
      tracks: [],
      albums,
      related: [],
    };
  }

  throw error("unavailable", "This item is unavailable on Apple Podcasts.");
}

export async function similar({ id } = {}) {
  const epId = String(id || "").trim();
  if (!/^\d+$/.test(epId)) return [];
  try {
    const epRes = await catalogGet((sf) => `/v1/catalog/${sf}/podcast-episodes/${epId}`, {
      include: "podcast",
    });
    const show = epRes?.data?.[0]?.relationships?.podcast?.data?.[0];
    if (!show?.id) return [];
    const epsRes = await catalogGet((sf) => `/v1/catalog/${sf}/podcasts/${show.id}/episodes`, {
      limit: 15,
    });
    return (epsRes?.data || [])
      .filter((item) => String(item.id) !== epId)
      .slice(0, 12)
      .map((item) => toTrack(item, show))
      .filter(Boolean);
  } catch {
    return [];
  }
}

function stripHtml(text) {
  return String(text || "")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/p>/gi, "\n")
    .replace(/<[^>]+>/g, "")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'");
}

export async function lyrics({ id } = {}) {
  const epId = String(id || "").trim();
  if (!/^\d+$/.test(epId)) return { lrc: "" };

  const res = await catalogGet((sf) => `/v1/catalog/${sf}/podcast-episodes/${epId}`, {
    include: "podcast",
  });
  const ep = res?.data?.[0];
  if (!ep) return { lrc: "" };

  const attrs = ep.attributes || {};
  const showName = ep.relationships?.podcast?.data?.[0]?.attributes?.name || "";
  const rawDesc = attrs.description?.standard || attrs.description?.short || "";
  const cleanDesc = stripHtml(rawDesc).trim();

  const headerLines = [];
  if (attrs.name) headerLines.push(attrs.name);
  if (showName || attrs.artistName) {
    headerLines.push([showName, attrs.artistName].filter(Boolean).join(" · "));
  }
  if (attrs.releaseDateTime) {
    headerLines.push(`${t("Published")}: ${attrs.releaseDateTime.slice(0, 10)}`);
  }

  const bodyLines = cleanDesc
    ? cleanDesc
        .split(/\r?\n+/)
        .map((line) => line.trim())
        .filter(Boolean)
    : [t("No show notes available for this episode.")];

  const allLines = [...headerLines, "", ...bodyLines].slice(0, 300);
  const lrc = allLines.map((line) => `[00:00.00]${line}`).join("\n");
  return { lrc };
}
