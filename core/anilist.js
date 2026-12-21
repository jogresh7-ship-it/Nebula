import { IS_WORKER } from "./runtime.js";
const __name = (fn, _) => fn;

var resolved = new Map();
var inflight = new Map();
var UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36";
var ARM = "https://arm.haglund.dev/api/v2/ids";
var ANILIST_WEB = "https://anilist.co";

const AL_STATUS_MAP = {
  RELEASING: "RELEASING",
  FINISHED: "FINISHED",
  NOT_YET_RELEASED: "NOT_YET_RELEASED",
  CANCELLED: "FINISHED",
  HIATUS: "HIATUS",
};

function cookiesFromHeaders(headers) {
  const values = typeof headers.getSetCookie === "function" ? headers.getSetCookie() : [headers.get("set-cookie")].filter(Boolean);
  return values.map((value) => String(value).split(";")[0]).join("; ");
}

async function mediaFromResponse(res) {
  if (!res?.ok) return null;
  try {
    const json = await res.json();
    return json.data?.Media ?? null;
  } catch {
    return null;
  }
}

async function fetchFromAniListWeb(body) {
  const home = await fetch(`${ANILIST_WEB}/`, {
    headers: { "User-Agent": UA, Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8" },
  }).catch(() => null);
  if (!home?.ok) return null;
  const html = await home.text();
  const token = html.match(/window\.al_token\s*=\s*"([^"]+)"/)?.[1];
  const cookie = cookiesFromHeaders(home.headers);
  if (!token || !cookie) return null;
  const res = await fetch(`${ANILIST_WEB}/graphql`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Accept: "application/json",
      "User-Agent": UA,
      Referer: `${ANILIST_WEB}/home`,
      "x-csrf-token": token,
      schema: "default",
      Cookie: cookie,
    },
    body,
  }).catch(() => null);
  return mediaFromResponse(res);
}

// Used when AniList refuses the request (it can reject cloud hosts). Builds the same
// shape from ani.zip and Jikan (MyAnimeList).
async function fetchFallback(id, idMal) {
  const get = (url) => fetch(url, { headers: { Accept: "application/json" }, signal: AbortSignal.timeout(8000) })
    .then((r) => (r.ok ? r.json() : null)).catch(() => null);
  const zip = await get(`https://api.ani.zip/mappings?anilist_id=${id}`);
  const malId = idMal ?? zip?.mappings?.mal_id ?? null;
  const mal = malId ? (await get(`https://api.jikan.moe/v4/anime/${malId}`))?.data : null;
  const title = {
    english: mal?.title_english ?? zip?.titles?.en ?? null,
    romaji: mal?.title ?? zip?.titles?.["x-jat"] ?? null,
    native: mal?.title_japanese ?? zip?.titles?.ja ?? null,
  };
  if (!title.english && !title.romaji) return null;
  const year = mal?.year ?? mal?.aired?.prop?.from?.year ?? null;
  const format = { TV: "TV", Movie: "MOVIE", OVA: "OVA", ONA: "ONA", Special: "SPECIAL" };
  const status = { "Finished Airing": "FINISHED", "Currently Airing": "RELEASING", "Not yet aired": "NOT_YET_RELEASED" };
  const type = mal?.type ?? zip?.mappings?.type;
  return {
    idMal: malId,
    title,
    status: status[mal?.status],
    format: format[type] ?? type ?? null,
    episodes: mal?.episodes ?? zip?.episodeCount ?? null,
    seasonYear: year,
    startDate: year ? { year } : null,
    genres: (mal?.genres ?? []).map((g) => g.name),
    synonyms: mal?.title_synonyms ?? [],
  };
}

async function fetchFromAniList(id) {
  const fullQuery = `query($id:Int){Media(id:$id,type:ANIME){id idMal title{english romaji native} status format episodes seasonYear startDate{year} genres synonyms nextAiringEpisode{episode airingAt timeUntilAiring}}}`;
  const body = JSON.stringify({ query: fullQuery, variables: { id } });
  const res = await fetch("https://graphql.anilist.co", {
    method: "POST",
    headers: { "Content-Type": "application/json", "Accept": "application/json", "User-Agent": UA },
    body,
  }).catch(() => null);
  if (!res?.ok) console.error(`AniList API returned ${res?.status ?? "no response"}`);
  return await mediaFromResponse(res) ?? await fetchFromAniListWeb(body).catch(() => null);
}

async function getMedia(anilistId) {
  const id = Number(anilistId);
  if (resolved.has(id)) return resolved.get(id);
  if (!IS_WORKER && inflight.has(id)) return inflight.get(id);
  const promise = (async () => {
    const arm = await fetch(`${ARM}?source=anilist&id=${id}`, {
      headers: { "User-Agent": UA, "Accept": "application/json" }
    }).then((r) => {
      if (!r.ok) return null;
      return r.json();
    }).catch(() => null);

    const al = await fetchFromAniList(id) ?? await fetchFallback(id, arm?.myanimelist);
    if (!al) throw new Error(`No data found for AniList ID ${id}`);
    const media = {
      id,
      idMal: al.idMal ?? arm?.myanimelist ?? null,
      title: {
        english: al.title?.english ?? null,
        romaji: al.title?.romaji ?? null,
        native: al.title?.native ?? null,
      },
      status: AL_STATUS_MAP[al.status] ?? "RELEASING",
      format: al.format ?? null,
      episodes: al.episodes ?? null,
      seasonYear: al.seasonYear ?? null,
      startDate: al.startDate ?? null,
      genres: Array.isArray(al.genres) ? al.genres : [],
      nextAiringEpisode: al.nextAiringEpisode ?? null,
      synonyms: Array.isArray(al.synonyms) ? al.synonyms : [],
    };
    resolved.set(id, media);
    inflight.delete(id);
    return media;
  })().catch((e) => {
    inflight.delete(id);
    throw e;
  });
  inflight.set(id, promise);
  return promise;
}
__name(getMedia, "getMedia");

function forgetMedia(anilistId) {
  resolved.delete(Number(anilistId));
}

export { getMedia, forgetMedia };
