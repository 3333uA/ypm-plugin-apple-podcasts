import { error, t } from "./api.mjs";
import { hasSession } from "./account.mjs";
import { catalogGet } from "./catalog.mjs";
import { fetchPersonalPage, savedAlbums } from "./library.mjs";
import { toAlbum, toTrack } from "./models.mjs";

let cachedGenres = null;
let cachedGenresStorefront = "";
let cachedGenresAt = 0;

async function fetchGenres() {
  const now = Date.now();
  const key = (typeof host?.language === "function" ? host.language() : "") + ":" + (host.setting("storefront") || "auto");
  if (cachedGenres && cachedGenresStorefront === key && now - cachedGenresAt < 30 * 60_000) {
    return cachedGenres;
  }
  try {
    const res = await catalogGet((sf) => `/v1/catalog/${sf}/genres`, {});
    const list = (res?.data || [])
      .filter((g) => g?.id && g?.attributes?.name)
      .map((g) => ({ id: String(g.id), name: g.attributes.name }));
    cachedGenres = list;
    cachedGenresStorefront = key;
    cachedGenresAt = now;
    return list;
  } catch {
    return [];
  }
}

async function fetchChartShows(genreId = "26", chart = "top", limit = 20) {
  const res = await catalogGet((sf) => `/v1/catalog/${sf}/charts`, {
    chart,
    genre: genreId,
    types: "podcasts",
    limit,
  });
  return (res?.results?.podcasts?.[0]?.data || []).map((sh) => toAlbum(sh)).filter(Boolean);
}

async function fetchChartEpisodes(genreId = "26", chart = "top", limit = 24) {
  const res = await catalogGet((sf) => `/v1/catalog/${sf}/charts`, {
    chart,
    genre: genreId,
    types: "podcast-episodes",
    limit,
    "include[podcast-episodes]": "podcast",
  });
  return (res?.results?.["podcast-episodes"]?.[0]?.data || [])
    .map((ep) => toTrack(ep))
    .filter(Boolean);
}

export async function home() {
  const signedIn = hasSession();
  const sections = [];

  const tasks = [
    fetchChartShows("26", "top", 20),
    fetchChartEpisodes("26", "top", 24),
    fetchChartShows("26", "top-subscriber", 12),
  ];

  if (signedIn) {
    tasks.push(
      fetchPersonalPage("/v1/me/continue-playing/podcast-episodes", { limit: 12, includePodcast: true }),
      fetchPersonalPage("/v1/me/library/latest-episodes", { limit: 12, includePodcast: true }),
      savedAlbums({ offset: 0 }),
    );
  }

  const results = await Promise.allSettled(tasks);
  const topShows = results[0].status === "fulfilled" ? results[0].value : [];
  const topEpisodes = results[1].status === "fulfilled" ? results[1].value : [];
  const topSubscriber = results[2].status === "fulfilled" ? results[2].value : [];

  if (signedIn) {
    const contTracks =
      results[3]?.status === "fulfilled"
        ? results[3].value.data.map((ep) => toTrack(ep)).filter(Boolean)
        : [];
    const latestTracks =
      results[4]?.status === "fulfilled"
        ? results[4].value.data.map((ep) => toTrack(ep)).filter(Boolean)
        : [];
    const followed =
      results[5]?.status === "fulfilled" ? results[5].value.albums || [] : [];

    const modes = [
      {
        title: t("Continue Playing"),
        subtitle: t("Pick up where you left off"),
        imageUrl: contTracks[0]?.album?.imageUrl || latestTracks[0]?.album?.imageUrl || topShows[0]?.imageUrl,
        playlist: "me:continue-playing",
      },
      {
        title: t("Latest Episodes"),
        subtitle: t("New releases from followed shows"),
        imageUrl: latestTracks[0]?.album?.imageUrl || followed[0]?.imageUrl || topShows[1]?.imageUrl,
        playlist: "me:latest-episodes",
      },
      {
        title: t("Saved Episodes"),
        subtitle: t("Episodes you saved in Apple Podcasts"),
        imageUrl: topEpisodes[0]?.album?.imageUrl,
        playlist: "me:saved-episodes",
      },
    ];
    sections.push({ style: "modes", modes });

    if (followed.length > 0) {
      sections.push({
        title: t("Followed Shows"),
        style: "shelf",
        albums: followed.slice(0, 20),
      });
    }
  }

  if (topShows.length > 0) {
    sections.push({
      title: t("Top Shows"),
      style: "shelf",
      albums: topShows,
    });
  }

  if (topEpisodes.length > 0) {
    sections.push({
      title: t("Top Episodes"),
      style: "songs",
      tracks: topEpisodes,
    });
  }

  if (topSubscriber.length > 0) {
    sections.push({
      title: t("Top Subscriber Shows"),
      style: "shelf",
      albums: topSubscriber,
    });
  }

  return { sections };
}

export async function browse({ page = "" } = {}) {
  const signedIn = hasSession();
  const normalized = String(page || "").trim();

  const isMy = normalized === "my" && signedIn;
  const isGenrePage = normalized.startsWith("genre:");
  const activeGenreId = isGenrePage ? normalized.slice("genre:".length) : "26";
  const isCategories = normalized === "categories" || isGenrePage;

  const tabs = [
    { title: t("Charts"), page: "", selected: !isCategories && !isMy },
    { title: t("Categories"), page: "categories", selected: isCategories },
  ];
  if (signedIn) {
    tabs.push({ title: t("My Podcasts"), page: "my", selected: isMy });
  }

  if (isMy) {
    const [contRes, latestRes, followedRes, savedRes] = await Promise.allSettled([
      fetchPersonalPage("/v1/me/continue-playing/podcast-episodes", { limit: 24, includePodcast: true }),
      fetchPersonalPage("/v1/me/library/latest-episodes", { limit: 24, includePodcast: true }),
      savedAlbums({ offset: 0 }),
      fetchPersonalPage("/v1/me/library/podcast-episodes", { limit: 24, includePodcast: true }),
    ]);

    const sections = [];
    const contTracks =
      contRes.status === "fulfilled" ? contRes.value.data.map((ep) => toTrack(ep)).filter(Boolean) : [];
    const latestTracks =
      latestRes.status === "fulfilled" ? latestRes.value.data.map((ep) => toTrack(ep)).filter(Boolean) : [];
    const followed = followedRes.status === "fulfilled" ? followedRes.value.albums || [] : [];
    const savedTracks =
      savedRes.status === "fulfilled" ? savedRes.value.data.map((ep) => toTrack(ep)).filter(Boolean) : [];

    if (followed.length > 0) {
      sections.push({ title: t("Followed Shows"), style: "grid", albums: followed });
    }
    if (contTracks.length > 0) {
      sections.push({ title: t("Continue Playing"), style: "songs", tracks: contTracks });
    }
    if (latestTracks.length > 0) {
      sections.push({ title: t("Latest Episodes"), style: "songs", tracks: latestTracks });
    }
    if (savedTracks.length > 0) {
      sections.push({ title: t("Saved Episodes"), style: "songs", tracks: savedTracks });
    }
    return { tabs, sections };
  }

  const genres = await fetchGenres();

  if (isCategories) {
    const selectedGenre = genres.find((g) => g.id === activeGenreId);
    const filterRow = [
      { title: t("All Categories"), page: "genre:26", selected: activeGenreId === "26" },
      ...genres.map((g) => ({
        title: g.name,
        page: `genre:${g.id}`,
        selected: g.id === activeGenreId,
      })),
    ];

    const [showsRes, epsRes] = await Promise.allSettled([
      fetchChartShows(activeGenreId, "top", 30),
      fetchChartEpisodes(activeGenreId, "top", 24),
    ]);
    const shows = showsRes.status === "fulfilled" ? showsRes.value : [];
    const eps = epsRes.status === "fulfilled" ? epsRes.value : [];
    const genreLabel = selectedGenre ? selectedGenre.name : t("All Categories");

    const sections = [];
    if (shows.length > 0) {
      sections.push({
        title: `${genreLabel} · ${t("Top Shows")}`,
        style: "grid",
        albums: shows,
      });
    }
    if (eps.length > 0) {
      sections.push({
        title: `${genreLabel} · ${t("Top Episodes")}`,
        style: "songs",
        tracks: eps,
      });
    }

    return { tabs, filters: [filterRow], sections };
  }

  // Default: Charts tab
  const [topShowsRes, topEpsRes, subShowsRes] = await Promise.allSettled([
    fetchChartShows("26", "top", 30),
    fetchChartEpisodes("26", "top", 36),
    fetchChartShows("26", "top-subscriber", 20),
  ]);

  const topShows = topShowsRes.status === "fulfilled" ? topShowsRes.value : [];
  const topEps = topEpsRes.status === "fulfilled" ? topEpsRes.value : [];
  const subShows = subShowsRes.status === "fulfilled" ? subShowsRes.value : [];

  const sections = [];
  if (topEps.length > 0) {
    sections.push({
      title: t("Charts"),
      style: "charts",
      playlists: [
        {
          id: "chart:top:26",
          name: t("Top Episodes"),
          subtitle: t("Apple Podcasts"),
          imageUrl: topEps[0]?.album?.imageUrl,
          images: topEps[0]?.album?.images,
          tracks: topEps.slice(0, 5),
        },
      ],
    });
  }
  if (topShows.length > 0) {
    sections.push({
      title: t("Top Shows"),
      style: "grid",
      albums: topShows,
    });
  }
  if (subShows.length > 0) {
    sections.push({
      title: t("Top Subscriber Shows"),
      style: "shelf",
      albums: subShows,
    });
  }
  if (topEps.length > 0) {
    sections.push({
      title: t("Top Episodes"),
      style: "songs",
      tracks: topEps,
    });
  }

  return { tabs, sections };
}

export async function playlist({ id } = {}) {
  const pid = String(id || "").trim();

  const personalMap = {
    "me:continue-playing": {
      path: "/v1/me/continue-playing/podcast-episodes",
      name: t("Continue Playing"),
      desc: t("Pick up where you left off"),
    },
    "me:latest-episodes": {
      path: "/v1/me/library/latest-episodes",
      name: t("Latest Episodes"),
      desc: t("New releases from followed shows"),
    },
    "me:new-episodes": {
      path: "/v1/me/library/new-episodes",
      name: t("New Episodes"),
      desc: t("New releases from followed shows"),
    },
    "me:saved-episodes": {
      path: "/v1/me/library/podcast-episodes",
      name: t("Saved Episodes"),
      desc: t("Episodes you saved in Apple Podcasts"),
    },
  };

  if (personalMap[pid]) {
    const spec = personalMap[pid];
    const { data } = await fetchPersonalPage(spec.path, { limit: 50, includePodcast: true });
    const tracks = data.map((ep) => toTrack(ep)).filter(Boolean);
    return {
      id: pid,
      name: spec.name,
      description: spec.desc,
      subtitle: spec.desc,
      imageUrl: tracks[0]?.album?.imageUrl,
      images: tracks[0]?.album?.images,
      trackCount: tracks.length,
      mine: true,
      fixed: true,
      tracks,
    };
  }

  if (pid.startsWith("chart:")) {
    const parts = pid.split(":");
    const chartType = parts[1] || "top";
    const genreId = parts[2] || "26";
    const tracks = await fetchChartEpisodes(genreId, chartType, 50);
    return {
      id: pid,
      name: t("Top Episodes"),
      owner: t("Apple Podcasts"),
      imageUrl: tracks[0]?.album?.imageUrl,
      images: tracks[0]?.album?.images,
      trackCount: tracks.length,
      tracks,
    };
  }

  throw error("unavailable", "This item is unavailable on Apple Podcasts.");
}
