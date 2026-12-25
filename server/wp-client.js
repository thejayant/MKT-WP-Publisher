'use strict';
// HTTP client for the WordPress REST API: auth, timeouts, retries, cancellation, error messages,
// the plain-permalink fallback and the optional debug log.

const {VERSION} = require('./constants.js');
const firewall = require('./firewall.js');

// Sent on every request. Cloudflare (Bot Fight Mode and similar rules) answers requests with no User-Agent from
// cloud servers with a 403 "Just a moment..." challenge page, so the REST API never sees them.
const USER_AGENT = 'WP-Publisher/' + VERSION + ' (WordPress REST API client)';

const DEFAULT_TIMEOUTS = {request: 60000, upload: 180000};
// Busy shared hosting briefly answers 429/502/503/504. Only reads are retried; a write may already have happened.
const RETRY_STATUSES = [429, 502, 503, 504];
const SAFE_METHODS = ['GET', 'OPTIONS'];
const RETRY_DELAYS_MS = [1000, 3000];
const MAX_RETRY_AFTER_MS = 10000;

// Public pages fetched to verify what visitors and crawlers receive (verify_live).
const MAX_PAGE_BYTES = 3 * 1024 * 1024;
const PAGE_USER_AGENT = 'Mozilla/5.0 (compatible; WP-Publisher-Verify/1.0; +https://thejayant.in/wp-publisher)';

// Extra guidance for WordPress error codes that have a clear fix.
const HINTS = {
  term_exists: 'A term with that name already exists on this site. Use list_categories or list_tags to find its ID.',
  rest_cannot_edit_others: 'This website\'s connected account cannot credit posts to another author. Connect it with an Editor or Administrator account, or leave author out.',
  rest_invalid_author: 'That author ID is not a user on this website. Use list_authors for this site.',
  rest_invalid_param: 'WordPress refused the request before saving anything.',
};

/** For rest_invalid_param, WordPress puts the reason per parameter in data.params (e.g. an SEO Bridge field check). */
function paramReasons(data) {
  const params = data?.data?.params;
  if (!params || typeof params !== 'object') return '';
  const reasons = Object.entries(params)
    .filter(([, reason]) => typeof reason === 'string')
    .map(([name, reason]) => name.replace(/[^a-zA-Z0-9_-]/g, '') + ': ' + reason.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 300));
  return reasons.length ? ' ' + reasons.join(' ').replace(/([^.])$/, '$1.') : '';
}

function checkCancelled(signal) {
  if (signal?.aborted) throw new Error('Request cancelled. Check the selected WordPress site before retrying a write; it may already have succeeded.');
}

/** Wait, but stop early (with the cancellation error) if the caller cancels. */
function abortableSleep(ms, signal) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(done, ms);
    function done() {
      signal?.removeEventListener('abort', done);
      clearTimeout(timer);
      if (signal?.aborted) {
        try {
          checkCancelled(signal);
        } catch (error) {
          reject(error);
        }
      } else {
        resolve();
      }
    }
    signal?.addEventListener('abort', done, {once: true});
  });
}

/** The ?rest_route= form of an endpoint, for sites using plain permalinks where /wp-json is not routed. */
function plainUrl(site, endpoint, namespace = 'wp/v2') {
  const [routePath, query] = endpoint.split(/\?(.*)/s);
  return site.site_url + '/?rest_route=' + encodeURIComponent('/' + namespace + routePath).replace(/%2F/g, '/') + (query ? '&' + query : '');
}

/** Pretty-permalink URL of an endpoint in any REST namespace (wp/v2 by default, wc/v3 for WooCommerce). */
function prettyUrl(site, endpoint, namespace = 'wp/v2') {
  return namespace === 'wp/v2' ? site.base + endpoint : site.site_url + '/wp-json/' + namespace + endpoint;
}

/**
 * The low-level reason a fetch failed (DNS, connect, TLS, redirect…), from the error's cause chain.
 * fetch's own message is just "fetch failed"; the cause holds the code. Request headers, and so credentials,
 * never appear in these messages.
 */
function describeCause(error) {
  const parts = [];
  for (let e = error?.cause ?? error, depth = 0; e && depth < 4; e = e.cause, depth++) {
    const nested = Array.isArray(e.errors) ? ' [' + e.errors.map(x => [x.code, x.address].filter(Boolean).join(' ')).join(', ') + ']' : '';
    parts.push([e.code, e.message].filter(Boolean).join(' ') + nested);
  }
  return parts.join(' <- ').replace(/\s+/g, ' ').slice(0, 300) || 'unknown error';
}

function httpError(status, data) {
  const code = typeof data?.code === 'string' ? data.code.replace(/[^a-zA-Z0-9_-]/g, '') : 'error';
  // WordPress's own message, HTML stripped and capped so a verbose page cannot flood the reply.
  const message = typeof data?.message === 'string' ? data.message.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 200).replace(/\.$/, '') : '';
  const error = new Error('WordPress HTTP ' + status + ' (' + code + ')' + (message ? ': ' + message : '') + '.' + paramReasons(data) + ' ' + (HINTS[code] || 'Check credentials, role, and security settings.'));
  return Object.assign(error, {status, code});
}

const MAX_TEXT = 64 * 1024;

/**
 * Read a response once: as text when the fetch implementation offers it (so a firewall's HTML page can be
 * recognised), else as bytes, else through json(). Returns {data, parsed, text}; text is capped at 64 KB.
 */
async function readBody(response) {
  let text;
  try {
    if (typeof response.text === 'function') text = await response.text();
    else if (typeof response.arrayBuffer === 'function') text = Buffer.from(await response.arrayBuffer()).toString('utf8');
  } catch {
    return {data: undefined, parsed: false, text: ''};
  }
  if (text === undefined) {
    try {
      return {data: await response.json(), parsed: true, text: ''};
    } catch {
      return {data: undefined, parsed: false, text: ''};
    }
  }
  try {
    return {data: JSON.parse(text), parsed: true, text: ''};
  } catch {
    return {data: undefined, parsed: false, text: text.slice(0, MAX_TEXT)};
  }
}

function retryDelay(response, attempt) {
  const seconds = Number(response.headers?.get?.('Retry-After'));
  if (Number.isFinite(seconds) && seconds >= 0) return Math.min(seconds * 1000, MAX_RETRY_AFTER_MS);
  return RETRY_DELAYS_MS[attempt];
}

/**
 * Create the request function shared by all tool calls of one server process.
 * It remembers which sites need the plain-permalink URL form.
 * @param fetcher fetch implementation
 * @param options {timeouts: {request, upload}, sleep(ms, signal), log(line) or null}
 */
function createClient(fetcher, {timeouts = {}, sleep = abortableSleep, log = null} = {}) {
  const limits = {...DEFAULT_TIMEOUTS, ...timeouts};
  const plainSites = new Set();

  /**
   * Send one REST request to a site and return the parsed JSON.
   * @param site     connection from readSites
   * @param signal   caller's AbortSignal (tool-call cancellation)
   * @param endpoint path under /wp/v2, with an optional query string
   * @param options  {method, body (object or Buffer), headers, meta (receives total/total_pages), upload (longer timeout)}
   */
  async function request(site, signal, endpoint, {method = 'GET', body, headers = {}, meta, upload = false, namespace = 'wp/v2'} = {}) {
    checkCancelled(signal);
    const isJsonBody = body !== undefined && !Buffer.isBuffer(body);
    const timeoutMs = upload ? limits.upload : limits.request;

    // One HTTP attempt with its own timeout, linked to the caller's cancellation.
    const send = async url => {
      const controller = new AbortController();
      const abort = () => controller.abort();
      signal?.addEventListener('abort', abort, {once: true});
      let timedOut = false;
      const timeout = setTimeout(() => {
        timedOut = true;
        abort();
      }, timeoutMs);
      const started = Date.now();
      try {
        let response;
        try {
          response = await fetcher(url, {
            method,
            redirect: 'error',
            signal: controller.signal,
            headers: {'User-Agent': USER_AGENT, Accept: 'application/json', Authorization: site.auth, ...(isJsonBody ? {'Content-Type': 'application/json'} : {}), ...headers},
            body: body === undefined ? undefined : isJsonBody ? JSON.stringify(body) : body,
          });
        } catch (error) {
          checkCancelled(signal);
          const elapsed = Date.now() - started;
          const reason = timedOut ? 'timed out after ' + Math.round(timeoutMs / 1000) + ' s with no response' : 'failed after ' + elapsed + ' ms: ' + describeCause(error);
          log?.(site.site_id + ' ' + method + ' ' + endpoint.split('?')[0] + ' ' + reason);
          throw new Error('Network request ' + reason + ' [Node ' + process.version + ']. For a write, check the selected WordPress site before retrying; it may have succeeded. Check its canonical HTTPS URL.');
        }
        const {data, parsed, text} = await readBody(response);
        checkCancelled(signal);
        // Path only: query strings can hold search text, and headers/bodies can hold credentials or content.
        log?.(site.site_id + ' ' + method + ' ' + endpoint.split('?')[0] + ' ' + response.status + (parsed ? '' : ' non-JSON') + ' ' + (Date.now() - started) + 'ms');
        return {response, data, parsed, text};
      } finally {
        clearTimeout(timeout);
        signal?.removeEventListener('abort', abort);
      }
    };

    const sendWithRetry = async url => {
      let attempt = await send(url);
      for (let i = 0; i < RETRY_DELAYS_MS.length; i++) {
        if (!SAFE_METHODS.includes(method) || !RETRY_STATUSES.includes(attempt.response.status)) break;
        await sleep(retryDelay(attempt.response, i), signal);
        attempt = await send(url);
      }
      return attempt;
    };

    let {response, data, parsed, text} = await sendWithRetry(plainSites.has(site.site_url) ? plainUrl(site, endpoint, namespace) : prettyUrl(site, endpoint, namespace));
    // With plain permalinks /wp-json is not routed: WordPress answers with its HTML 404 page and processes nothing,
    // so retrying once via ?rest_route= is safe even for writes.
    if (!response.ok && !parsed && response.status === 404 && !plainSites.has(site.site_url)) {
      const retry = await sendWithRetry(plainUrl(site, endpoint, namespace));
      if (retry.parsed) {
        plainSites.add(site.site_url);
        ({response, data, parsed, text} = retry);
      }
    }
    // An HTML page instead of a REST answer: a firewall, CDN or security plugin answered, not WordPress.
    // A 2xx page (some challenges answer 200 or 202) or a 404 page is only reported when a known product matched.
    if (!parsed) {
      const diagnosis = firewall.diagnose({status: response.status, headers: response.headers, body: text});
      if (diagnosis.id !== 'unknown' || (!response.ok && response.status !== 404)) {
        const kind = diagnosis.id === 'unknown' ? '' : diagnosis.product + ' (' + diagnosis.kind + ') ';
        throw Object.assign(new Error('WordPress HTTP ' + response.status + ': ' + (kind ? kind + 'stopped the request before it reached WordPress. ' : '') + firewall.describe(diagnosis) + ' For a write, check the selected site before retrying; it may have succeeded.'), {status: response.status, diagnosis});
      }
    }
    if (!response.ok && !parsed) {
      throw Object.assign(new Error('WordPress HTTP ' + response.status + ' returned a non-JSON page instead of a REST API error. A firewall, CDN (such as Cloudflare), hosting security rule, or security plugin may be blocking the request. For a write, check the selected site before retrying; it may have succeeded.'), {status: response.status});
    }
    if (!parsed) {
      throw new Error('WordPress returned an unreadable response (HTTP ' + response.status + '). A firewall or security plugin may be altering REST API responses. For a write, check the selected site before retrying; it may have succeeded.');
    }
    if (!response.ok) {
      const error = httpError(response.status, data);
      const diagnosis = firewall.explainRestError(response.status, error.code, response.headers, !!site.auth);
      if (diagnosis) {
        error.message += ' ' + firewall.describe(diagnosis);
        error.diagnosis = diagnosis;
      }
      throw error;
    }
    if (meta) {
      for (const [key, header] of [['total', 'X-WP-Total'], ['total_pages', 'X-WP-TotalPages']]) {
        const n = Number(response.headers?.get?.(header));
        if (Number.isSafeInteger(n) && n >= 0) meta[key] = n;
      }
    }
    return data;
  }

  /**
   * GET one public page of a site as a visitor (and a crawler) gets it: no credentials, no retries, redirects not
   * followed (the caller reports and follows them). Resolves to {status, headers: {get}, html, ms}. html is capped.
   */
  async function fetchPage(site, signal, url) {
    checkCancelled(signal);
    const controller = new AbortController();
    const abort = () => controller.abort();
    signal?.addEventListener('abort', abort, {once: true});
    let timedOut = false;
    const timeout = setTimeout(() => {
      timedOut = true;
      abort();
    }, limits.request);
    const started = Date.now();
    try {
      let response;
      try {
        response = await fetcher(url, {
          method: 'GET',
          redirect: 'manual',
          signal: controller.signal,
          maxBytes: MAX_PAGE_BYTES,
          headers: {'User-Agent': PAGE_USER_AGENT, Accept: 'text/html,application/xhtml+xml', 'Cache-Control': 'no-cache', Pragma: 'no-cache'},
        });
      } catch (error) {
        checkCancelled(signal);
        const reason = timedOut ? 'timed out after ' + Math.round(limits.request / 1000) + ' s' : describeCause(error);
        log?.(site.site_id + ' PAGE ' + new URL(url).pathname + ' ' + reason);
        throw new Error('Could not load ' + url.split('?')[0] + ': ' + reason + '.');
      }
      let html = '';
      try {
        if (typeof response.text === 'function') html = await response.text();
        else if (typeof response.arrayBuffer === 'function') html = Buffer.from(await response.arrayBuffer()).toString('utf8');
      } catch {
        html = '';
      }
      checkCancelled(signal);
      log?.(site.site_id + ' PAGE ' + new URL(url).pathname + ' ' + response.status + ' ' + (Date.now() - started) + 'ms');
      return {status: response.status, headers: response.headers, html: String(html).slice(0, MAX_PAGE_BYTES), ms: Date.now() - started};
    } finally {
      clearTimeout(timeout);
      signal?.removeEventListener('abort', abort);
    }
  }

  return {request, fetchPage, usesPlainPermalinks: site => plainSites.has(site.site_url)};
}

module.exports = {createClient, checkCancelled, USER_AGENT};
