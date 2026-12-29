import { t } from "./api.mjs";
import { parsePodcastLink } from "./models.mjs";

export { account, profile, signIn, signOut, testConnection } from "./account.mjs";
export { browse, home, playlist } from "./browse.mjs";
export { album, artist, hotSearches, lyrics, search, similar, suggest } from "./catalog.mjs";
export { isLiked, like, liked, played, playlists, recent, saveAlbum, savedAlbums } from "./library.mjs";
export { stream } from "./playback.mjs";

const OPEN_URL_ACTION = "open-apple-podcasts";
const OPEN_SHOW_ACTION = "open-podcast-show";

export function trackMenu({ track } = {}) {
  const items = [];
  if (track?.album?.id && /^\d+$/.test(String(track.album.id))) {
    items.push({ id: OPEN_SHOW_ACTION, title: t("Open Show") });
  }
  const link = parsePodcastLink(track?.url);
  if (link) {
    items.push({ id: OPEN_URL_ACTION, title: t("Open in Apple Podcasts") });
  }
  return items;
}

export async function menuAction({ id, track } = {}) {
  if (id === OPEN_SHOW_ACTION && track?.album?.id && /^\d+$/.test(String(track.album.id))) {
    return { open: { kind: "album", id: String(track.album.id) } };
  }
  if (id === OPEN_URL_ACTION) {
    const link = parsePodcastLink(track?.url);
    if (link) {
      host.openURL(link.url);
      return {};
    }
  }
  return {};
}
