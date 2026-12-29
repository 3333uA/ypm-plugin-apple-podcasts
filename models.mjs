export function formatArtworkUrl(artwork, size = 600) {
  const template = artwork?.url;
  if (typeof template !== "string" || !template) return undefined;
  return template
    .replace(/\{w\}/g, String(size))
    .replace(/\{h\}/g, String(size))
    .replace(/\{c\}/g, "bb")
    .replace(/\{f\}/g, "jpg");
}

export function artworkImages(artwork) {
  const small = formatArtworkUrl(artwork, 256);
  const medium = formatArtworkUrl(artwork, 512);
  const large = formatArtworkUrl(artwork, 1024);
  if (!small && !medium && !large) return undefined;
  return { small, medium, large };
}

function normalizeRating(rating) {
  if (rating === "explicit") return "explicit";
  if (rating === "clean") return "clean";
  return undefined;
}

function isoDatePrefix(iso) {
  if (typeof iso !== "string" || !iso) return undefined;
  const m = iso.match(/^(\d{4}-\d{2}-\d{2})/);
  return m ? m[1] : undefined;
}

export function extractShowArtist(podcast) {
  const attrs = podcast?.attributes || {};
  const artistRef = podcast?.relationships?.artists?.data?.[0];
  const channelRef = podcast?.relationships?.channel?.data?.[0];
  const name = attrs.artistName || channelRef?.attributes?.name || "Apple Podcasts";

  if (artistRef?.id) {
    return { id: `artist:${artistRef.id}`, name };
  }
  if (channelRef?.id) {
    return {
      id: `channel:${channelRef.id}`,
      name: channelRef.attributes?.name || name,
      imageUrl: formatArtworkUrl(channelRef.attributes?.artwork, 600),
      images: artworkImages(channelRef.attributes?.artwork),
    };
  }
  return { id: `creator:${encodeURIComponent(name)}`, name };
}

export function toAlbum(podcast, options = {}) {
  if (!podcast?.id) return null;
  const attrs = podcast.attributes || {};
  const artwork = attrs.artwork;
  const imageUrl = formatArtworkUrl(artwork, 600);
  const images = artworkImages(artwork);
  const artist = extractShowArtist(podcast);
  const contentRating = normalizeRating(attrs.contentRating);

  const album = {
    id: String(podcast.id),
    name: attrs.name || "Untitled Podcast",
    artists: [artist],
    kind: "album",
  };
  if (imageUrl) album.imageUrl = imageUrl;
  if (images) album.images = images;
  if (attrs.releaseDateTime) album.released = isoDatePrefix(attrs.releaseDateTime);
  if (Number.isFinite(attrs.trackCount)) album.trackCount = attrs.trackCount;
  if (contentRating) album.contentRating = contentRating;
  if (attrs.copyright) album.copyright = attrs.copyright;
  if (typeof options.saved === "boolean") album.saved = options.saved;
  return album;
}

export function toChannelArtist(channel) {
  if (!channel?.id) return null;
  const attrs = channel.attributes || {};
  const artwork = attrs.artwork || attrs.logoArtwork;
  const imageUrl = formatArtworkUrl(artwork, 600);
  const images = artworkImages(artwork);
  const artist = {
    id: `channel:${channel.id}`,
    name: attrs.name || "Podcast Channel",
  };
  if (imageUrl) artist.imageUrl = imageUrl;
  if (images) artist.images = images;
  return artist;
}

export function toCreatorArtist(artistObj) {
  if (!artistObj?.id) return null;
  const attrs = artistObj.attributes || {};
  const artwork = attrs.artwork || attrs.editorialArtwork?.storeFlowcase;
  const imageUrl = formatArtworkUrl(artwork, 600);
  const images = artworkImages(artwork);
  const artist = {
    id: `artist:${artistObj.id}`,
    name: attrs.name || "Podcast Creator",
  };
  if (imageUrl) artist.imageUrl = imageUrl;
  if (images) artist.images = images;
  return artist;
}

export function toTrack(episode, parentPodcast = null) {
  if (!episode?.id) return null;
  const attrs = episode.attributes || {};
  const show = parentPodcast || episode.relationships?.podcast?.data?.[0] || null;
  const showAttrs = show?.attributes || {};

  const artwork = attrs.artwork || showAttrs.artwork;
  const imageUrl = formatArtworkUrl(artwork, 600);
  const images = artworkImages(artwork);

  const artistName = attrs.artistName || showAttrs.artistName || "Apple Podcasts";
  const artist = show ? extractShowArtist(show) : { id: `creator:${encodeURIComponent(artistName)}`, name: artistName };

  const album = show
    ? toAlbum(show)
    : {
        id: show?.id ? String(show.id) : `ep-show:${episode.id}`,
        name: showAttrs.name || artistName,
        ...(imageUrl ? { imageUrl } : {}),
        ...(images ? { images } : {}),
      };

  const track = {
    id: String(episode.id),
    name: attrs.name || attrs.itunesTitle || "Untitled Episode",
    artists: [artist],
    album,
  };

  if (Number.isFinite(attrs.durationInMilliseconds) && attrs.durationInMilliseconds > 0) {
    track.duration = Math.round(attrs.durationInMilliseconds);
  }
  const rating = normalizeRating(attrs.contentRating);
  if (rating) track.contentRating = rating;
  if (attrs.url) track.url = attrs.url;
  if (attrs.releaseDateTime) track.added = attrs.releaseDateTime;

  return track;
}

/**
 * Parse a pasted Apple Podcasts URL:
 *   https://podcasts.apple.com/cn/podcast/xxx/id1573189055
 *   https://podcasts.apple.com/us/podcast/xxx/id1573189055?i=1000809856996
 *   https://podcasts.apple.com/cn/channel/xxx/id6442523325
 */
export function parsePodcastLink(input) {
  if (typeof input !== "string") return null;
  const trimmed = input.trim();
  if (!/^https?:\/\/podcasts\.apple\.com\//i.test(trimmed)) return null;
  try {
    const url = new URL(trimmed);
    const parts = url.pathname.split("/").filter(Boolean);
    let storefront = "";
    let idx = 0;
    if (parts[0] && /^[a-z]{2}$/i.test(parts[0])) {
      storefront = parts[0].toLowerCase();
      idx = 1;
    }
    const kind = parts[idx];
    const idSeg = parts.find((p) => /^id\d+$/.test(p));
    const numericId = idSeg ? idSeg.slice(2) : "";
    const episodeId = url.searchParams.get("i") || "";

    if (kind === "podcast" && numericId) {
      return {
        type: episodeId && /^\d+$/.test(episodeId) ? "episode" : "podcast",
        storefront,
        showId: numericId,
        episodeId: /^\d+$/.test(episodeId) ? episodeId : "",
        url: url.href,
      };
    }
    if (kind === "channel" && numericId) {
      return { type: "channel", storefront, channelId: numericId, url: url.href };
    }
    if (kind === "artist") {
      const artistId = parts[parts.length - 1]?.replace(/^id/, "");
      if (artistId && /^\d+$/.test(artistId)) {
        return { type: "artist", storefront, artistId, url: url.href };
      }
    }
  } catch {}
  return null;
}

export function inferAudioType(urlString) {
  if (typeof urlString !== "string") return undefined;
  try {
    const pathname = new URL(urlString).pathname.toLowerCase();
    if (pathname.endsWith(".mp3")) return "mp3";
    if (pathname.endsWith(".m4a") || pathname.endsWith(".mp4")) return "m4a";
    if (pathname.endsWith(".aac")) return "aac";
    if (pathname.endsWith(".ogg")) return "ogg";
    if (pathname.endsWith(".opus")) return "opus";
    if (pathname.endsWith(".wav")) return "wav";
    if (pathname.endsWith(".flac")) return "flac";
    if (pathname.endsWith(".m3u8")) return "m3u8";
  } catch {}
  return undefined;
}
