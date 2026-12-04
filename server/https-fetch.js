'use strict';
// The small part of fetch() that wp-client.js uses, built on node:https with an explicit list of trusted
// certificates.
//
// Why: Claude Desktop's built-in Node replaces global fetch with its own wrapper, which verifies certificates
// against the Windows store only. A stale, expired "ISRG Root X2" cross-certificate in that store makes valid
// Let's Encrypt ECDSA chains (YE1 → Root YE → ISRG Root X2) fail with CERT_HAS_EXPIRED, because Windows' root
// store has no self-signed X2 to prefer. Trusting Node's bundled (Mozilla) roots as well, as Node itself does
// with NODE_USE_SYSTEM_CA, fixes that without removing any trust the runtime had.

const http = require('node:http');
const https = require('node:https');
const tls = require('node:tls');

/** Node's bundled roots plus the system's certificates, or undefined (Node's default) on older Node versions. */
function trustedCertificates() {
  if (typeof tls.getCACertificates !== 'function') return undefined;
  try {
    return [...new Set([...tls.getCACertificates('bundled'), ...tls.getCACertificates('system')])];
  } catch {
    return undefined;
  }
}

/**
 * Create a fetch-like function. Supports: method, headers, string/Buffer body, signal, redirect: 'error' (3xx
 * rejects) or 'follow'/'manual' (a 3xx is returned as it is; redirects are never followed here), maxBytes.
 * Resolves to {ok, status, headers: {get(name)}, json(), text(), arrayBuffer()}; rejects like fetch, with the reason
 * in error.cause.
 */
function createHttpsFetch({ca = trustedCertificates()} = {}) {
  const agent = new https.Agent({keepAlive: true, ...(ca ? {ca} : {})});
  return function httpsFetch(url, {method = 'GET', headers = {}, body, signal, redirect = 'follow', maxBytes = 50 * 1024 * 1024} = {}) {
    return new Promise((resolve, reject) => {
      const fail = cause => reject(Object.assign(new TypeError('fetch failed'), {cause}));
      if (signal?.aborted) return fail(Object.assign(new Error('This operation was aborted'), {name: 'AbortError', code: 'ABORT_ERR'}));
      const target = new URL(url);
      const transport = target.protocol === 'http:' ? http : https;
      const request = transport.request(target, {method, headers, ...(transport === https ? {agent} : {})}, response => {
        if (redirect === 'error' && response.statusCode >= 300 && response.statusCode < 400) {
          response.resume();
          return fail(new Error('unexpected redirect (HTTP ' + response.statusCode + ')'));
        }
        const chunks = [];
        let size = 0;
        let tooLarge = false;
        response.on('data', chunk => {
          if (tooLarge) return;
          size += chunk.length;
          if (size > maxBytes) {
            // Reject once, then stop reading quietly (destroying with an error would surface as an unhandled one).
            tooLarge = true;
            signal?.removeEventListener('abort', onAbort);
            fail(new Error('response too large'));
            response.destroy();
            return;
          }
          chunks.push(chunk);
        });
        response.on('error', error => {
          if (!tooLarge) fail(error);
        });
        response.on('end', () => {
          if (tooLarge) return;
          signal?.removeEventListener('abort', onAbort);
          const buffer = Buffer.concat(chunks);
          const text = buffer.toString('utf8');
          resolve({
            ok: response.statusCode >= 200 && response.statusCode < 300,
            status: response.statusCode,
            headers: {get: name => {
              const value = response.headers[String(name).toLowerCase()];
              return Array.isArray(value) ? value.join(', ') : value ?? null;
            }},
            json: async () => JSON.parse(text),
            text: async () => text,
            arrayBuffer: async () => buffer,
          });
        });
      });
      const onAbort = () => request.destroy(Object.assign(new Error('This operation was aborted'), {name: 'AbortError', code: 'ABORT_ERR'}));
      signal?.addEventListener('abort', onAbort, {once: true});
      request.on('error', error => {
        signal?.removeEventListener('abort', onAbort);
        fail(error);
      });
      // A rejected or resolved promise ignores later calls, so a late socket error after a cap is harmless.
      request.end(body);
    });
  };
}

module.exports = {createHttpsFetch, trustedCertificates};
