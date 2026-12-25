'use strict';
// Image links as people paste them. A "direct link" is often a share page (Google Drive, Dropbox, GitHub) or a
// Google Images result; these are turned into the address of the file itself. Nothing here sends a request.

/** The address to download for a pasted link: {url, shared} where shared names the service whose link was rewritten. */
function directImageUrl(value) {
  let url;
  try {
    url = new URL(String(value).trim());
  } catch {
    throw new Error('image_url is not a valid web address. Pass the full address of the image, starting with https://.');
  }
  // Never fetched over plain http; nearly every host serves the same file over https.
  if (url.protocol === 'http:') url.protocol = 'https:';
  const host = url.hostname.toLowerCase();

  if (/^(?:www\.)?google\.[a-z.]+$/.test(host) && url.pathname === '/imgres' && url.searchParams.get('imgurl')) {
    return {url: directImageUrl(url.searchParams.get('imgurl')).url, shared: 'Google Images'};
  }
  if (host === 'drive.google.com' || host === 'docs.google.com') {
    const id = /\/file\/(?:u\/\d+\/)?d\/([\w-]+)/.exec(url.pathname)?.[1] || (/^\/(?:open|uc|thumbnail)$/.test(url.pathname) ? url.searchParams.get('id') : null);
    if (id) {
      const direct = new URL('https://drive.google.com/uc');
      direct.searchParams.set('export', 'download');
      direct.searchParams.set('id', id);
      const key = url.searchParams.get('resourcekey');
      if (key) direct.searchParams.set('resourcekey', key);
      return {url: direct.href, shared: 'Google Drive'};
    }
  }
  if (host === 'dropbox.com' || host === 'www.dropbox.com') {
    url.searchParams.delete('dl');
    url.searchParams.set('raw', '1');
    return {url: url.href, shared: 'Dropbox'};
  }
  if (host === 'github.com' && /^\/[^/]+\/[^/]+\/blob\//.test(url.pathname)) {
    url.pathname = url.pathname.replace('/blob/', '/raw/');
    return {url: url.href, shared: 'GitHub'};
  }
  return {url: url.href, shared: null};
}

/** decodeURIComponent that keeps text it cannot decode ("50%-off.jpg"). */
function decodeSafe(text) {
  try {
    return decodeURIComponent(text);
  } catch {
    return text;
  }
}

/** The file name in a Content-Disposition header, or null. */
function dispositionName(header) {
  const text = String(header || '');
  const encoded = /filename\*\s*=\s*(?:UTF-8|ISO-8859-1)?'[^']*'([^;]+)/i.exec(text);
  if (encoded) return decodeSafe(encoded[1].trim());
  const plain = /filename\s*=\s*(?:"([^"]*)"|([^;]+))/i.exec(text);
  return plain ? (plain[1] ?? plain[2]).trim() || null : null;
}

/** Why a link that answered did not give an image, in words the person who pasted it can act on. */
function notAnImageReason(bytes, shared) {
  const head = bytes.subarray(0, 256 * 1024).toString('utf8');
  if (/^\s*(?:<\?xml[^>]*>\s*)?(?:<!--[\s\S]*?-->\s*)?<svg\b/i.test(head)) return 'That link is an SVG, which WordPress does not accept by default. Use a PNG, JPG or WebP version.';
  if (!/<(?:!doctype html|html|head|body)\b/i.test(head)) return 'That file is not a PNG, JPG, WebP, GIF or AVIF image.';
  if (shared) return shared + ' answered with a web page instead of the image. Share the file so that anyone with the link can view it, or save it to this website\'s image folder and use file_name.';
  const meta = (head.match(/<meta\b[^>]*>/gi) || []).find(tag => /(?:property|name)\s*=\s*["']?og:image(?::secure_url)?["'\s>]/i.test(tag));
  const found = meta && /content\s*=\s*(?:"([^"]+)"|'([^']+)')/i.exec(meta);
  const candidate = found && (found[1] ?? found[2]).replace(/&amp;/g, '&');
  return 'That link opens a web page, not an image file. Open the image itself (right-click > Copy image address) and use that link, or save it to this website\'s image folder and use file_name.'
    + (candidate && /^https:\/\/\S{1,500}$/.test(candidate) ? ' The page names this as its main image; check with the user before using it: ' + candidate : '');
}

module.exports = {directImageUrl, decodeSafe, dispositionName, notAnImageReason};
