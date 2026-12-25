'use strict';
// The tools this extension offers: the shared definitions (schema.js, the same file as in WP Publisher for ChatGPT)
// with the desktop's upload_image, which takes a file from the image folder or a link.

const {tools: shared} = require('./schema.js');

const tools = shared.map(definition => {
  if (definition.name !== 'upload_image') return definition;
  const {site_id, file_name, ...rest} = definition.inputSchema.properties;
  return {
    ...definition,
    description: 'Upload an image to the selected site: either a file from its image folder (file_name, see list_images) or an image link (image_url): the address of the file itself, or a public Google Drive, Dropbox or GitHub share link. An image already in this site\'s media library is found and reused, not uploaded again (reused: true). PNG, JPG, WebP, GIF or AVIF up to 20 MB. Returns media_id, url and ready-to-paste markup (block, or html for classic content). To put it in the body of an existing post, pass media_id to edit_blocks insert_image. featured_for_post_id also sets it as the featured image of that draft (with post_type for pages, products and other types). Save site_id with media_id; do not retry blindly after a timeout.',
    inputSchema: {
      ...definition.inputSchema,
      properties: {
        site_id,
        file_name: {...file_name, description: 'File name in this website\'s image folder. Pass this or image_url.'},
        image_url: {type: 'string', description: 'Link to an image that anyone can open. Pass this or file_name.'},
        ...rest,
      },
      required: definition.inputSchema.required.filter(key => key !== 'file_name'),
    },
  };
});

module.exports = {tools};
