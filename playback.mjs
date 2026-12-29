import { USER_AGENT, error } from "./api.mjs";
import { hasSession } from "./account.mjs";
import { catalogGet } from "./catalog.mjs";
import { inferAudioType } from "./models.mjs";

function pickStreamUrl(episode) {
  const attrs = episode?.attributes || {};
  const offers = Array.isArray(attrs.offers) ? attrs.offers : [];

  // 1. Standard direct audio file URL (most reliable for direct HTTP streaming)
  if (typeof attrs.assetUrl === "string" && /^https?:\/\//i.test(attrs.assetUrl)) {
    return attrs.assetUrl;
  }

  // 2. Alternate assets inside offers (free or subscriber audio enclosures)
  for (const offer of offers) {
    if (Array.isArray(offer?.alternateAssets)) {
      for (const alt of offer.alternateAssets) {
        if (typeof alt?.url === "string" && /^https?:\/\//i.test(alt.url)) {
          return alt.url;
        }
      }
    }
  }

  // 3. HLS stream URL (used by Apple Podcasts subscriber-only / video-audio episodes)
  for (const offer of offers) {
    if (typeof offer?.hlsUrl === "string" && /^https?:\/\//i.test(offer.hlsUrl)) {
      return offer.hlsUrl;
    }
  }

  return "";
}

export async function stream({ id } = {}) {
  const epId = String(id || "").trim();
  if (!/^\d+$/.test(epId)) {
    throw error("unavailable", "This item is unavailable on Apple Podcasts.");
  }

  const params = hasSession() ? { with: "entitlements" } : {};
  let res;
  try {
    res = await catalogGet((sf) => `/v1/catalog/${sf}/podcast-episodes/${epId}`, params);
  } catch (err) {
    if (hasSession() && err?.status === 400) {
      res = await catalogGet((sf) => `/v1/catalog/${sf}/podcast-episodes/${epId}`, {});
    } else {
      throw err;
    }
  }

  const episode = res?.data?.[0];
  const url = pickStreamUrl(episode);
  if (!url) {
    throw error(
      "unavailable",
      "This podcast episode is currently unavailable or requires an active Apple Podcasts subscription.",
    );
  }

  const type = inferAudioType(url);
  return {
    url,
    ...(type ? { type } : {}),
    headers: {
      "User-Agent": USER_AGENT,
    },
  };
}
