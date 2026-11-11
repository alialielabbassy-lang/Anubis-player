const https = require('https');

function cleanMediaSearchQuery(rawTitle) {
  let s = String(rawTitle || '').trim();
  let year = '';
  const ym = /\b(19\d{2}|20[0-3]\d)\b/.exec(s);
  if (ym) year = ym[1];
  s = s
    .replace(/\[[^\]]*\]/g, ' ')
    .replace(/\([^)]*\)/g, ' ')
    .replace(/\b(4k|uhd|fhd|hd|sd|1080p|720p|480p|hevc|x264|x265|bluray|web-dl|webrip|hdtv|ar|en|multi|sub|dub)\b/gi, ' ')
    .replace(/\b(19\d{2}|20[0-3]\d)\b/g, ' ')
    .replace(/[._|:/-]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return { title: s || String(rawTitle || '').trim(), year };
}

function tmdbRequest(apiPath, apiKeyOrToken) {
  return new Promise((resolve, reject) => {
    const cred = String(apiKeyOrToken || '').trim();
    if (!cred) {
      reject(new Error('TMDB API Key is not configured'));
      return;
    }

    const isBearer = cred.length > 40 || cred.startsWith('eyJ');
    const sep = apiPath.includes('?') ? '&' : '?';
    const fullUrl = isBearer
      ? `https://api.themoviedb.org${apiPath}`
      : `https://api.themoviedb.org${apiPath}${sep}api_key=${encodeURIComponent(cred)}`;

    const headers = {
      'Accept': 'application/json',
      'User-Agent': 'StreamVault-IPTV-Player'
    };
    if (isBearer) {
      headers.Authorization = `Bearer ${cred}`;
    }

    const req = https.request(fullUrl, { method: 'GET', headers, timeout: 9000 }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => {
        const text = Buffer.concat(chunks).toString('utf8');
        try {
          const json = JSON.parse(text);
          if (res.statusCode >= 200 && res.statusCode < 300) {
            resolve(json);
          } else {
            reject(new Error(json?.status_message || `TMDB HTTP ${res.statusCode}`));
          }
        } catch {
          reject(new Error('Invalid TMDB JSON response'));
        }
      });
    });

    req.on('timeout', () => req.destroy(new Error('TMDB request timed out')));
    req.on('error', reject);
    req.end();
  });
}

async function fetchTmdbDetails(apiKeyOrToken, mediaType, rawTitle, explicitYear = '', requestFn = tmdbRequest) {
  const cred = String(apiKeyOrToken || '').trim();
  if (!cred || !rawTitle) return null;

  const { title, year } = cleanMediaSearchQuery(rawTitle);
  const useYear = explicitYear || year;
  const endpoint = mediaType === 'tv' ? 'tv' : 'movie';
  const yearParam = useYear ? (mediaType === 'tv' ? `&first_air_date_year=${useYear}` : `&year=${useYear}`) : '';

  const searchRes = await requestFn(
    `/3/search/${endpoint}?query=${encodeURIComponent(title)}${yearParam}`,
    cred
  );
  const first = Array.isArray(searchRes?.results) ? searchRes.results[0] : null;
  if (!first?.id) return null;

  const detail = await requestFn(
    `/3/${endpoint}/${first.id}?append_to_response=videos,credits,similar`,
    cred
  );

  const imgBase = 'https://image.tmdb.org/t/p';
  const videos = Array.isArray(detail?.videos?.results) ? detail.videos.results : [];
  const trailer =
    videos.find((v) => v.site === 'YouTube' && v.type === 'Trailer') ||
    videos.find((v) => v.site === 'YouTube');

  const castRaw = Array.isArray(detail?.credits?.cast) ? detail.credits.cast : [];
  const similarRaw = Array.isArray(detail?.similar?.results) ? detail.similar.results : [];

  return {
    tmdbId: detail.id,
    title: detail.title || detail.name || title,
    overview: detail.overview || '',
    backdropUrl: detail.backdrop_path ? `${imgBase}/w1280${detail.backdrop_path}` : '',
    posterUrl: detail.poster_path ? `${imgBase}/w500${detail.poster_path}` : '',
    voteAverage: typeof detail.vote_average === 'number' ? Number(detail.vote_average.toFixed(1)) : null,
    releaseDate: detail.release_date || detail.first_air_date || '',
    genres: Array.isArray(detail.genres) ? detail.genres.map((g) => g.name).filter(Boolean) : [],
    runtimeMin: detail.runtime || (Array.isArray(detail.episode_run_time) ? detail.episode_run_time[0] : null) || null,
    trailerKey: trailer?.key || '',
    trailerUrl: trailer?.key ? `https://www.youtube.com/watch?v=${trailer.key}` : '',
    cast: castRaw.slice(0, 10).map((c) => ({
      name: c.name,
      character: c.character || '',
      profileUrl: c.profile_path ? `${imgBase}/w185${c.profile_path}` : ''
    })),
    similar: similarRaw.slice(0, 8).map((s) => ({
      id: s.id,
      title: s.title || s.name || '',
      posterUrl: s.poster_path ? `${imgBase}/w342${s.poster_path}` : '',
      year: String(s.release_date || s.first_air_date || '').slice(0, 4),
      rating: typeof s.vote_average === 'number' ? Number(s.vote_average.toFixed(1)) : null
    }))
  };
}

module.exports = {
  cleanMediaSearchQuery,
  fetchTmdbDetails
};
