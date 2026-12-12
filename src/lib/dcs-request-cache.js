import { fetchWrapper } from "@/lib/fetch-wrapper";

// Short-lived GET cache for the DCS page. The page asks for the same URL more than
// once on load (main fetch, Cashbook month loop, SummaryPanel); identical requests
// inside the TTL share one network call. Failed responses are never kept.
// Call clearDcsCache() after anything that changes DCS data, before refetching.
const DEFAULT_TTL_MS = 5000;
const cache = new Map();

export const dcsGet = (url, { ttl = DEFAULT_TTL_MS } = {}) => {
  const hit = cache.get(url);

  if (hit && Date.now() - hit.at < ttl) {
    return hit.promise;
  }

  const entry = { at: Date.now(), promise: null };

  entry.promise = fetchWrapper.get(url).then(
    (response) => {
      if (response?.success === false && cache.get(url) === entry) {
        cache.delete(url);
      }
      return response;
    },
    (error) => {
      if (cache.get(url) === entry) {
        cache.delete(url);
      }
      throw error;
    }
  );

  cache.set(url, entry);

  return entry.promise;
};

export const clearDcsCache = () => cache.clear();
