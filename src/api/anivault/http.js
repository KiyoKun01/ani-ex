import axios from 'axios';

export const DEFAULT_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36';

export function makeClient(baseURL, referer, extra = {}) {
  let origin = baseURL;
  try {
    origin = new URL(referer).origin;
  } catch {}

  return axios.create({
    baseURL,
    timeout: 12000,
    headers: {
      'User-Agent': DEFAULT_UA,
      Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
      'Accept-Language': 'en-US,en;q=0.9',
      Referer: referer,
      Origin: origin,
      'X-Requested-With': 'XMLHttpRequest',
      ...extra,
    },
  });
}

export function makeAjaxClient(baseURL, referer, extra = {}) {
  return makeClient(baseURL, referer, {
    Accept: 'application/json, text/javascript, */*; q=0.01',
    ...extra,
  });
}

export const anilistClient = axios.create({
  baseURL: 'https://graphql.anilist.co',
  timeout: 10000,
  headers: {
    'Content-Type': 'application/json',
    Accept: 'application/json',
    'User-Agent': DEFAULT_UA,
    Origin: 'https://anilist.co',
    Referer: 'https://anilist.co/',
  },
});

export function errInfo(err) {
  if (err?.isAxiosError) {
    return {
      status: err.response?.status,
      url: err.config?.url,
      message: err.message,
    };
  }
  return err instanceof Error ? err.message : String(err);
}
