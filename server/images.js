'use strict';
// Image markup for media library items, as the block editor saves it, and the insert_image change of edit_blocks.

const FIELDS = ['media_id', 'alt_text', 'caption', 'size'];
const escape = text => String(text).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const oneLine = text => String(text ?? '').replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();

/**
 * {html, block} for a WordPress media object. html is the bare figure (classic content); block is the same figure
 * as a core/image block. The wp-image class lets WordPress add srcset and link the image to its media item.
 */
function imageMarkup(media, {alt, caption = '', size = 'large'}) {
  const sized = media.media_details?.sizes?.[size]?.source_url;
  const slug = sized ? size : 'full';
  const figure = '<figure class="wp-block-image size-' + slug + '"><img src="' + escape(sized || media.source_url) + '" alt="' + escape(alt) + '" class="wp-image-' + media.id + '"/>'
    + (caption ? '<figcaption class="wp-element-caption">' + escape(caption) + '</figcaption>' : '') + '</figure>';
  return {
    html: figure,
    block: '<!-- wp:image {"id":' + media.id + ',"sizeSlug":"' + slug + '","linkDestination":"none"} -->\n' + figure + '\n<!-- /wp:image -->',
  };
}

const insertsImage = changes => Array.isArray(changes) && changes.some(change => change?.insert_image !== undefined);

/**
 * Look up the media item of every insert_image change on the selected site and attach its markup, so a wrong ID, a
 * file that is not an image or a missing alt text is refused before anything is written. Other changes pass through.
 */
async function resolveImages(ctx, changes) {
  if (!insertsImage(changes)) return changes;
  const out = [];
  for (const [i, change] of changes.entries()) {
    const spec = change.insert_image;
    if (spec === undefined) {
      out.push(change);
      continue;
    }
    const label = 'Change ' + (i + 1) + ': insert_image';
    if (!spec || typeof spec !== 'object' || Array.isArray(spec)) throw new Error(label + ' must be an object with media_id.');
    const unknown = Object.keys(spec).filter(key => !FIELDS.includes(key));
    if (unknown.length) throw new Error(label + ' has unknown keys: ' + unknown.join(', ') + '. It takes ' + FIELDS.join(', ') + '.' + (unknown.some(key => /url|src/i.test(key)) ? ' For an image address, call upload_image first and use the media_id it returns.' : ''));
    if (!Number.isSafeInteger(spec.media_id) || spec.media_id < 1) throw new Error(label + '.media_id must be a media ID on this site (upload_image returns one).');
    for (const key of ['alt_text', 'caption', 'size']) if (spec[key] !== undefined && typeof spec[key] !== 'string') throw new Error(label + '.' + key + ' must be text.');
    let media;
    try {
      media = await ctx.request('/media/' + spec.media_id + '?context=edit');
    } catch (error) {
      if (error.status !== 404) throw error;
      throw new Error(label + ': there is no media item ' + spec.media_id + ' on site ' + ctx.site.site_id + '. Upload the image to this site with upload_image. Nothing was changed.');
    }
    if (!media.source_url || (media.media_type !== undefined && media.media_type !== 'image')) throw new Error(label + ': media item ' + spec.media_id + ' is not an image. Nothing was changed.');
    const alt = oneLine(spec.alt_text ?? media.alt_text);
    if (!alt) throw new Error(label + ': media item ' + spec.media_id + ' has no alt text; pass alt_text. Nothing was changed.');
    if (spec.size !== undefined && spec.size !== 'full' && !media.media_details?.sizes?.[spec.size]) {
      throw new Error(label + ': media item ' + spec.media_id + ' has no size "' + spec.size + '". Available: ' + [...new Set([...Object.keys(media.media_details?.sizes || {}), 'full'])].join(', ') + '. Nothing was changed.');
    }
    out.push({...change, insert_image: {media_id: media.id, alt, ...imageMarkup(media, {alt, caption: oneLine(spec.caption), size: spec.size})}});
  }
  return out;
}

module.exports = {imageMarkup, insertsImage, resolveImages};
