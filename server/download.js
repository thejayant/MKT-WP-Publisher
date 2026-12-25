'use strict';
// Downloads an image from a link for upload_image. This process runs on the user's own computer, so a link must
// never reach that computer or its network (router, NAS, printers, local servers): https only, and only public
// addresses. The address is checked inside the socket's own DNS lookup, so the one that was checked is the one that
// is used, and every redirect is checked again. No WordPress credentials are ever sent.

const dns = require('node:dns');
const https = require('node:https');
const net = require('node:net');
const {MAX_IMAGE_BYTES, VERSION} = require('./constants.js');
const {trustedCertificates} = require('./https-fetch.js');

const TIMEOUT_MS = 60000;
const MAX_REDIRECTS = 5;
const RESERVED = new net.BlockList();
for (const [address, bits] of [
  ['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16], ['172.16.0.0', 12], ['192.0.0.0', 24],
  ['192.0.2.0', 24], ['192.168.0.0', 16], ['198.18.0.0', 15], ['198.51.100.0', 24], ['203.0.113.0', 24], ['224.0.0.0', 3],
]) RESERVED.addSubnet(address, bits, 'ipv4');
// Public IPv6 is 2000::/3. Everything else (loopback, private, link-local, IPv4 written as IPv6) is refused, and so
// are the ranges inside it that are reserved or can carry an IPv4 address (Teredo, documentation, 6to4).
const GLOBAL_V6 = new net.BlockList();
GLOBAL_V6.addSubnet('2000::', 3, 'ipv6');
for (const [address, bits] of [['2001::', 32], ['2001:db8::', 32], ['2002::', 16]]) RESERVED.addSubnet(address, bits, 'ipv6');

/** True only for addresses on the public internet. */
function isPublicAddress(address) {
  if (net.isIPv4(address)) return !RESERVED.check(address, 'ipv4');
  return net.isIPv6(address) && GLOBAL_V6.check(address, 'ipv6') && !RESERVED.check(address, 'ipv6');
}

const LOCAL = 'the link points to a private or local network address';

function checkUrl(value) {
  const url = new URL(value);
  if (url.protocol !== 'https:') throw new Error('the link does not use https://');
  if (url.username || url.password) throw new Error('the link contains a username or password');
  const host = url.hostname.replace(/^\[|\]$/g, '');
  if (net.isIP(host) && !isPublicAddress(host)) throw new Error(LOCAL);
  return url;
}

/**
 * Create the downloader: (url, {signal}) => {status, bytes, url, disposition}, following up to 5 redirects.
 * @param options {resolve, request, timeout}: test hooks (dns.lookup, https.request)
 */
function createDownloader({resolve = dns.lookup, request = https.request, timeout = TIMEOUT_MS} = {}) {
  const ca = trustedCertificates();
  const lookup = (hostname, options, callback) => resolve(hostname, {...options, all: true}, (error, addresses) => {
    if (error) return callback(error);
    const open = addresses.filter(entry => isPublicAddress(entry.address));
    if (!open.length) return callback(new Error(LOCAL));
    return options.all ? callback(null, open) : callback(null, open[0].address, open[0].family);
  });

  const once = (url, signal) => new Promise((done, fail) => {
    const headers = {'User-Agent': 'WP-Publisher/' + VERSION, Accept: 'image/webp,image/png,image/jpeg,image/*;q=0.9,*/*;q=0.5'};
    const req = request(url, {method: 'GET', headers, lookup, signal, agent: false, ...(ca ? {ca} : {})}, response => {
      const {statusCode: status, headers: {location, 'content-disposition': disposition}} = response;
      if (status >= 300 && status < 400 && location) {
        response.destroy();
        return done({next: new URL(location, url).href});
      }
      const chunks = [];
      let size = 0;
      response.on('data', chunk => {
        size += chunk.length;
        chunks.push(chunk);
        if (size > MAX_IMAGE_BYTES) req.destroy(new Error('it is larger than 20 MB'));
      });
      response.on('error', fail);
      // A connection cut off half-way ends in 'close' without 'end'; a truncated image must not be uploaded.
      response.on('close', () => fail(new Error('the connection was cut off')));
      response.on('end', () => done({status, bytes: Buffer.concat(chunks), url: url.href, disposition}));
    });
    req.on('error', fail);
    req.end();
  });

  return async function download(link, {signal} = {}) {
    const controller = new AbortController();
    const abort = () => controller.abort();
    signal?.addEventListener('abort', abort, {once: true});
    if (signal?.aborted) abort();
    const timer = setTimeout(abort, timeout);
    try {
      let next = link;
      for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
        const result = await once(checkUrl(next), controller.signal);
        if (!result.next) return result;
        next = result.next;
      }
      throw new Error('too many redirects');
    } catch (error) {
      if (controller.signal.aborted && !signal?.aborted) throw new Error('the website took too long to answer');
      throw error;
    } finally {
      clearTimeout(timer);
      signal?.removeEventListener('abort', abort);
    }
  };
}

module.exports = {createDownloader, isPublicAddress};
