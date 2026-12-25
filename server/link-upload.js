'use strict';
// upload_image with image_url (desktop only; the hosted ChatGPT edition has its own version in lib/service.js).
// The image is downloaded to a private temporary folder for one call and handed to the shared upload_image, so every
// check there (20 MB, content must match the type, featured-image target checked first) still applies.

const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const {imageMarkup} = require('./images.js');
const {directImageUrl, decodeSafe, dispositionName, notAnImageReason} = require('./image-links.js');
const {checkCancelled} = require('./wp-client.js');
const {upload_image: uploadFile} = require('./tools/media.js');
const {update_draft: updateDraft} = require('./tools/posts.js');

/** The file extension for the image type found in the first bytes, or null. */
function extensionOf(bytes) {
  const ascii = (start, end) => bytes.subarray(start, end).toString('latin1');
  if (bytes.length >= 8 && bytes.readUInt32BE(0) === 0x89504e47) return '.png';
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return '.jpg';
  if (ascii(0, 4) === 'RIFF' && ascii(8, 12) === 'WEBP') return '.webp';
  if (/^GIF8[79]a$/.test(ascii(0, 6))) return '.gif';
  if (ascii(4, 8) === 'ftyp' && ['avif', 'avis'].includes(ascii(8, 12))) return '.avif';
  return null;
}

/** A safe file name: letters, digits, dot, dash and underscore, with the extension of the real content. */
function fileNameFor(name, extension) {
  const base = path.basename(String(name)).replace(/\.[a-z0-9]{2,5}$/i, '').replace(/[^a-zA-Z0-9._-]+/g, '-').replace(/^[-.]+|[-.]+$/g, '').slice(0, 80);
  return (base || 'image') + extension;
}

const bareHost = url => new URL(url).hostname.toLowerCase().replace(/^www\./, '');
const samePath = (a, b) => decodeSafe(new URL(a).pathname) === decodeSafe(new URL(b).pathname);

/** The media item behind a link to the selected website's own uploads, or null (then the image is uploaded as usual). */
async function findOwnMedia(ctx, link) {
  if (bareHost(link) !== bareHost(ctx.site.site_url)) return null;
  const file = decodeSafe(new URL(link).pathname.split('/').pop());
  // The library is searched by title, which starts as the file name without its size (-1024x576) and extension.
  const search = file.replace(/\.[a-z0-9]+$/i, '').replace(/-\d+x\d+$/, '').replace(/-scaled$/, '');
  if (!search) return null;
  try {
    const items = await ctx.request('/media?context=edit&media_type=image&per_page=100&search=' + encodeURIComponent(search));
    const addresses = item => [item.source_url, ...Object.values(item.media_details?.sizes || {}).map(size => size?.source_url)];
    return items.find(item => addresses(item).some(address => address && bareHost(address) === bareHost(link) && samePath(address, link))) || null;
  } catch {
    checkCancelled(ctx.signal);
    return null;
  }
}

async function fetchImage(ctx, args, link, download) {
  let result;
  try {
    result = await download(link.url, {signal: ctx.signal});
  } catch (error) {
    checkCancelled(ctx.signal);
    throw new Error('Could not download the image: ' + (error?.message || 'network error') + '. Nothing was uploaded.');
  }
  const {status, bytes, disposition} = result;
  if (status < 200 || status > 299) {
    const why = [401, 403].includes(status) ? ' The website holding the image refuses downloads (a private file or hotlink protection). Use a link anyone can open, or save the image to this website\'s image folder and use file_name.'
      : [404, 410].includes(status) ? ' There is no image at that address; check the link.' : '';
    throw new Error('Could not download the image (HTTP ' + status + ').' + why + ' Nothing was uploaded.');
  }
  const extension = extensionOf(bytes);
  if (!extension) throw new Error(notAnImageReason(bytes, link.shared) + ' Nothing was uploaded.');
  // Addresses without a file name (image CDNs, Drive) would give names like "uc.jpg"; the title or alt text says more.
  const last = decodeSafe(new URL(link.url).pathname.split('/').pop());
  const name = dispositionName(disposition) || (/\.(?:png|jpe?g|webp|gif|avif)$/i.test(last) ? last : args.title || args.alt_text);
  return {bytes, fileName: fileNameFor(name, extension)};
}

/** upload_image for the desktop: a file from the image folder (file_name) or a link (image_url). */
async function uploadImage(ctx, args, download) {
  if ((args.file_name === undefined) === (args.image_url === undefined)) {
    throw new Error('Pass exactly one of file_name (a file in this website\'s image folder) or image_url (a link to an image).');
  }
  if (args.image_url === undefined) return uploadFile(ctx, args);
  const {image_url, ...rest} = args;
  if (!args.alt_text.trim()) throw new Error('alt_text cannot be blank.');
  if (args.post_type !== undefined && args.featured_for_post_id === undefined) throw new Error('post_type is only used with featured_for_post_id.');

  const link = directImageUrl(image_url);
  const own = await findOwnMedia(ctx, link.url);
  if (own) {
    const data = {
      media_id: own.id,
      url: own.source_url,
      alt_text: args.alt_text,
      ...imageMarkup(own, {alt: args.alt_text}),
      reused: true,
      note: 'This image was already in the media library, so it was not uploaded again. Its stored title and alt text were left as they are; alt_text is used in the markup above.',
    };
    if (args.featured_for_post_id !== undefined) {
      await updateDraft(ctx, {site_id: args.site_id, post_id: args.featured_for_post_id, featured_media: own.id, ...(args.post_type !== undefined ? {post_type: args.post_type} : {})});
      data.featured_for_post_id = args.featured_for_post_id;
    }
    return ctx.result(data);
  }

  const {bytes, fileName} = await fetchImage(ctx, args, link, download);
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'mkt-wp-publisher-'));
  try {
    await fs.writeFile(path.join(dir, fileName), bytes);
    return await uploadFile({...ctx, site: {...ctx.site, image_dir: dir}}, {...rest, file_name: fileName});
  } finally {
    await fs.rm(dir, {recursive: true, force: true}).catch(() => {});
  }
}

module.exports = {uploadImage};
