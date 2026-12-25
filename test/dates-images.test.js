'use strict';
// Dates on drafts, dates in the website's timezone, back-dating scheduled posts, images inserted between blocks, and
// images from links. WordPress is a pretend site that records every request. Mostly the same tests as in WP Publisher
// for ChatGPT (test/dates-images.test.js), plus the desktop's own downloader.
const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const http = require('node:http');
const os = require('node:os');
const {makeService, tools} = require('../server/service.js');
const {directImageUrl, dispositionName} = require('../server/image-links.js');
const {createDownloader, isPublicAddress} = require('../server/download.js');
const {slot} = require('./helpers.js');

const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
const BLOCKS = '<!-- wp:paragraph -->\n<p>First.</p>\n<!-- /wp:paragraph -->\n\n<!-- wp:list -->\n<ul><!-- wp:list-item -->\n<li>One</li>\n<!-- /wp:list-item --></ul>\n<!-- /wp:list -->\n\n<!-- wp:html -->\n<script>if (a < b && c) {}</script>\n<!-- /wp:html -->';
const MEDIA = {
  70: {id: 70, media_type: 'image', alt_text: 'A red "barn"', source_url: 'https://blog.example.com/wp-content/uploads/barn.webp', media_details: {sizes: {large: {source_url: 'https://blog.example.com/wp-content/uploads/barn-1024x576.webp'}}}},
  71: {id: 71, media_type: 'file', source_url: 'https://blog.example.com/wp-content/uploads/plan.pdf'},
  72: {id: 72, media_type: 'image', alt_text: '', source_url: 'https://blog.example.com/wp-content/uploads/plain.png'},
};

function setup({post = {}, index = {timezone_string: 'America/New_York', gmt_offset: -5}, files = {}, site = {}} = {}) {
  const calls = [];
  const downloads = [];
  const state = {id: 10, type: 'post', status: 'draft', link: 'https://blog.example.com/p10', slug: 'p10', title: {raw: 'Post 10'}, author: 3, featured_media: 0, categories: [], content: {raw: BLOCKS}, date_gmt: '2026-01-05T00:00:00', modified_gmt: '2026-01-05T00:00:00', ...post};
  const reply = (status, value) => ({ok: status < 300, status, headers: {get: () => null}, json: async () => value});
  async function fetcher(url, options = {}) {
    const u = new URL(url);
    const method = options.method || 'GET';
    const body = typeof options.body === 'string' ? JSON.parse(options.body) : options.body;
    calls.push({url, method, path: u.pathname, body, headers: options.headers || {}});
    if (u.hostname !== 'blog.example.com') throw new Error('unexpected request to ' + url);
    if (u.pathname === '/wp-json/') return reply(200, index);
    const route = u.pathname.replace('/wp-json/wp/v2', '');
    if (route === '/posts/10') {
      if (method === 'POST') for (const [k, v] of Object.entries(body)) state[k] = ['content', 'title'].includes(k) ? {raw: v} : v;
      return reply(200, {...state});
    }
    if (route === '/posts') return method === 'POST' ? reply(201, {...state, ...body, id: 11, title: {raw: body.title}, content: {raw: body.content}}) : reply(200, []);
    if (route === '/media') return method === 'POST' ? reply(201, {id: 55, source_url: 'https://blog.example.com/wp-content/uploads/new.png'}) : reply(200, Object.values(MEDIA));
    const media = /^\/media\/(\d+)$/.exec(route);
    if (media && (MEDIA[media[1]] || media[1] === '55')) return reply(200, MEDIA[media[1]] || {id: 55});
    return reply(404, {code: 'rest_no_route', message: 'No route.'});
  }
  // Downloads never go through the WordPress client, so no credentials can be sent with them.
  const download = async url => {
    downloads.push(url);
    const file = files[url];
    if (!file) throw new Error('unexpected download of ' + url);
    return {status: file.status || 200, bytes: Buffer.from(file.body ?? PNG), url, disposition: file.disposition};
  };
  const settings = slot(1, os.tmpdir(), {URL: 'https://blog.example.com', ...site});
  const call = makeService(settings, fetcher, {download});
  return {calls, downloads, state, call: (name, args) => call(name, {site_id: 'website-1', ...args}), writes: () => calls.filter(c => c.method === 'POST')};
}
const title = {post_id: 10, confirm_title: 'Post 10'};
const daysAhead = n => new Date(Date.now() + n * 86400000).toISOString().slice(0, 10);

test('a draft can carry a back date or a planned date and stays a draft', async () => {
  const wp = setup();
  const made = (await wp.call('create_draft', {title: 'T', slug: 't', content: '<p>x</p>', publish_date: '2025-03-01T10:00:00+05:30'})).data;
  assert.deepEqual([wp.writes()[0].body.date_gmt, wp.writes()[0].body.status], ['2025-03-01T04:30:00', 'draft']);
  assert.ok(!('publish_date' in wp.writes()[0].body));
  assert.equal(made.publish_date_gmt, '2025-03-01T04:30:00Z');
  assert.match(made.next, /publish_post/);

  const planned = (await wp.call('update_draft', {post_id: 10, publish_date: daysAhead(30) + 'T10:00:00Z'})).data;
  assert.deepEqual(wp.writes()[1].body, {date_gmt: daysAhead(30) + 'T10:00:00'});
  assert.match(planned.next, /Still a draft.*schedule_post/);
  await assert.rejects(wp.call('update_draft', {post_id: 10, publish_date: '2099-01-01'}), /within 2 years/);
  // publish_post must not schedule it silently.
  await assert.rejects(wp.call('publish_post', {...title, confirm_publish: true}), /future date/);
});

test('a date without a timezone is read in the website\'s timezone, with daylight saving', async () => {
  const cases = [
    ['2025-07-04T10:00:00', '2025-07-04T14:00:00'],
    ['2025-12-11 10:00', '2025-12-11T15:00:00'],
    ['2025-12-11', '2025-12-11T14:00:00'],
    ['2025-03-09T03:30', '2025-03-09T07:30:00'],
    ['2025-11-02T00:30', '2025-11-02T04:30:00'],
  ];
  for (const [given, expected] of cases) {
    const wp = setup();
    await wp.call('publish_post', {...title, confirm_publish: true, publish_date: given});
    assert.deepEqual(wp.writes()[0].body, {status: 'publish', date_gmt: expected}, given);
  }
  const offset = setup({index: {timezone_string: '', gmt_offset: '5.5'}});
  await offset.call('publish_post', {...title, confirm_publish: true, publish_date: '2025-12-11T10:00'});
  assert.equal(offset.writes()[0].body.date_gmt, '2025-12-11T04:30:00');

  const unknown = setup({index: {}});
  await assert.rejects(unknown.call('publish_post', {...title, confirm_publish: true, publish_date: '2025-12-11'}), /timezone of site .* could not be read/);
  for (const bad of ['2025-02-30', '2025-13-01', '11/12/2025', 'yesterday', '2025-12-11T25:00Z']) {
    await assert.rejects(unknown.call('publish_post', {...title, confirm_publish: true, publish_date: bad}), /must be an ISO 8601/, bad);
  }
  assert.equal(unknown.writes().length, 0);
});

test('schedule_post takes site time but not a date without a time', async () => {
  const wp = setup({index: {timezone_string: 'Asia/Kolkata', gmt_offset: 5.5}});
  await wp.call('schedule_post', {...title, confirm_schedule: true, publish_at: daysAhead(5) + 'T10:00:00'});
  assert.deepEqual(wp.writes()[0].body, {status: 'future', date_gmt: daysAhead(5) + 'T04:30:00'});
  await assert.rejects(wp.call('schedule_post', {...title, confirm_schedule: true, publish_at: daysAhead(5)}), /needs a time/);
});

test('a scheduled post can be published now with a back date, but its date never changes without approval', async () => {
  const wp = setup({post: {status: 'future', date_gmt: daysAhead(9) + 'T10:00:00'}});
  for (const tool of ['update_draft', 'preview_edit']) await assert.rejects(wp.call(tool, {post_id: 10, publish_date: '2025-12-11'}), /is scheduled/);
  await assert.rejects(wp.call('publish_post', {...title, confirm_publish: true}), /pass publish_date/);
  assert.equal(wp.writes().length, 0);
  await wp.call('publish_post', {...title, confirm_publish: true, publish_date: '2025-12-11T10:00:00Z'});
  assert.deepEqual(wp.writes()[0].body, {status: 'publish', date_gmt: '2025-12-11T10:00:00'});
});

test('edit_blocks inserts images between blocks and keeps every other byte', async () => {
  const wp = setup({post: {status: 'publish'}});
  const changes = [
    {insert_image: {media_id: 70, caption: 'Barn & <b>shed</b>'}, after: 0},
    {insert_image: {media_id: 72, alt_text: 'Plain -->', size: 'full'}, before: '2'},
    {insert_image: {media_id: 70}, after: '2'},
    {block: '0', replace_text: {find: 'First', with: 'Opening'}},
  ];
  const preview = (await wp.call('preview_edit', {post_id: 10, changes})).data;
  assert.equal(preview.content.media_after, 3);
  assert.equal(preview.content.block_changes[0].position, 'after block 0');
  assert.match(preview.content.block_changes[0].after, /wp-image-70/);
  assert.equal(wp.writes().length, 0);
  await wp.call('edit_blocks', {...title, confirm_edit: true, changes});
  const saved = wp.writes()[0].body.content;
  const images = saved.match(/<!-- wp:image [\s\S]*?<!-- \/wp:image -->/g);
  assert.equal(images[0], '<!-- wp:image {"id":70,"sizeSlug":"large","linkDestination":"none"} -->\n<figure class="wp-block-image size-large"><img src="https://blog.example.com/wp-content/uploads/barn-1024x576.webp" alt="A red &quot;barn&quot;" class="wp-image-70"/><figcaption class="wp-element-caption">Barn &amp; shed</figcaption></figure>\n<!-- /wp:image -->');
  assert.match(images[1], /plain\.png" alt="Plain --&gt;"/);
  assert.equal(images.reduce((text, image) => text.replace('\n\n' + image, ''), saved), BLOCKS.replace('First', 'Opening'));
  assert.ok(saved.indexOf(images[0]) < saved.indexOf('wp:list') && saved.indexOf(images[1]) < saved.indexOf('wp:html') && saved.endsWith(images[2]));
});

test('insert_image refuses anything unclear before writing', async () => {
  const wp = setup();
  const go = change => wp.call('edit_blocks', {...title, confirm_edit: true, changes: [change]});
  await assert.rejects(go({insert_image: {media_id: 70}}), /exactly one of after or before/);
  await assert.rejects(go({insert_image: {media_id: 70}, after: '1.0'}), /top-level.*Use 1 instead/);
  await assert.rejects(go({insert_image: {media_id: 70}, after: '9'}), /no block 9/);
  await assert.rejects(go({insert_image: {media_id: 99}, after: '0'}), /no media item 99/);
  await assert.rejects(go({insert_image: {media_id: 71}, after: '0'}), /not an image/);
  await assert.rejects(go({insert_image: {media_id: 72}, after: '0'}), /no alt text/);
  await assert.rejects(go({insert_image: {media_id: 70, size: 'huge'}, after: '0'}), /no size "huge".*large, full/);
  await assert.rejects(go({insert_image: {image_url: 'https://x.example/a.png'}, after: '0'}), /call upload_image first/);
  await assert.rejects(go({block: '0', after: '0', replace_text: {find: 'First', with: 'x'}}), /only used with insert_image/);
  assert.equal(wp.writes().length, 0);
  const divi = setup({post: {content: {raw: '[et_pb_section][et_pb_text]Hi[/et_pb_text][/et_pb_section]'}}});
  await assert.rejects(divi.call('edit_blocks', {...title, confirm_edit: true, changes: [{insert_image: {media_id: 70}, after: '0'}]}), /outside its layout/);
  const classic = setup({post: {content: {raw: '<p>Classic</p>'}}});
  await classic.call('edit_blocks', {...title, confirm_edit: true, changes: [{insert_image: {media_id: 70}, after: '0'}]});
  assert.match(classic.writes()[0].body.content, /^<p>Classic<\/p>\n\n<figure (?!.*wp:image)/);
});

test('pasted links become the address of the file', () => {
  const url = value => directImageUrl(value).url;
  assert.equal(url(' https://drive.google.com/file/d/1AbC_d-9/view?usp=sharing '), 'https://drive.google.com/uc?export=download&id=1AbC_d-9');
  assert.equal(url('https://drive.google.com/open?id=1AbC'), 'https://drive.google.com/uc?export=download&id=1AbC');
  assert.equal(url('https://www.dropbox.com/scl/fi/x/a.png?rlkey=k&dl=0'), 'https://www.dropbox.com/scl/fi/x/a.png?rlkey=k&raw=1');
  assert.equal(url('https://github.com/o/r/blob/main/a.png'), 'https://github.com/o/r/raw/main/a.png');
  assert.equal(url('https://www.google.com/imgres?imgurl=http%3A%2F%2Fcdn.example.com%2Fa.png&x=1'), 'https://cdn.example.com/a.png');
  assert.equal(url('https://cdn.example.com/a.png?w=800&sig=x%2By'), 'https://cdn.example.com/a.png?w=800&sig=x%2By');
  assert.throws(() => url('a.png'), /valid web address/);
  assert.equal(dispositionName('attachment; filename="x.png"; filename*=UTF-8\'\'caf%C3%A9.png'), 'café.png');
  assert.equal(dispositionName(null), null);
});

test('upload_image names files from links sensibly and explains links that are not images', async () => {
  const cdn = 'https://cdn.example.com/';
  const wp = setup({files: {
    [cdn + '50%-off.png']: {},
    [cdn + 'photo-123?w=800']: {},
    'https://drive.google.com/uc?export=download&id=abc': {disposition: 'attachment; filename="Red Barn.png"'},
    'https://drive.google.com/uc?export=download&id=private': {body: '<!doctype html><html>Sign in</html>'},
    [cdn + 'page']: {body: '<html><head><meta property="og:image" content="https://cdn.example.com/a.png"></head></html>'},
    [cdn + 'logo.svg']: {body: '<svg xmlns="x"></svg>'},
    [cdn + 'locked.png']: {status: 403},
  }});
  const up = image_url => wp.call('upload_image', {image_url, alt_text: 'Metal garage, side view'});
  const names = [];
  for (const link of [cdn + '50%-off.png', cdn + 'photo-123?w=800', 'https://drive.google.com/file/d/abc/view']) {
    const {data} = await up(link);
    assert.match(data.block, /^<!-- wp:image \{"id":55/);
    names.push(/filename="([^"]+)"/.exec(wp.writes().filter(c => c.path.endsWith('/media')).at(-1).headers['Content-Disposition'])[1]);
  }
  assert.deepEqual(names, ['50--off.png', 'Metal-garage-side-view.png', 'Red-Barn.png']);
  const before = wp.writes().length;
  await assert.rejects(up('https://drive.google.com/file/d/private/view'), /anyone with the link/);
  await assert.rejects(up(cdn + 'page'), /opens a web page.*https:\/\/cdn\.example\.com\/a\.png/);
  await assert.rejects(up(cdn + 'logo.svg'), /SVG/);
  await assert.rejects(up(cdn + 'locked.png'), /HTTP 403.*hotlink/);
  assert.equal(wp.writes().length, before);
});

test('a link to the site\'s own media library reuses the image', async () => {
  const wp = setup({post: {status: 'future'}});
  const {data} = await wp.call('upload_image', {image_url: 'https://www.blog.example.com/wp-content/uploads/barn-1024x576.webp', alt_text: 'Barn', featured_for_post_id: 10});
  assert.deepEqual([data.media_id, data.reused, data.featured_for_post_id], [70, true, 10]);
  assert.deepEqual(wp.writes().map(c => [c.path, c.body]), [['/wp-json/wp/v2/posts/10', {featured_media: 70}]]);
  assert.equal(wp.downloads.length, 0);
});

test('upload_image takes a file name or a link, not both, and checks before downloading', async () => {
  const properties = tools.find(t => t.name === 'upload_image').inputSchema;
  assert.ok(properties.properties.image_url && properties.properties.file_name);
  assert.deepEqual(properties.required, ['site_id', 'alt_text']);
  const wp = setup();
  await assert.rejects(wp.call('upload_image', {alt_text: 'x'}), /exactly one of file_name/);
  await assert.rejects(wp.call('upload_image', {alt_text: 'x', file_name: 'a.png', image_url: 'https://cdn.example.com/a.png'}), /exactly one of file_name/);
  await assert.rejects(wp.call('upload_image', {alt_text: ' ', image_url: 'https://cdn.example.com/a.png'}), /alt_text cannot be blank/);
  const readOnly = setup({site: {READ_ONLY: 'true'}});
  await assert.rejects(readOnly.call('upload_image', {alt_text: 'x', image_url: 'https://cdn.example.com/a.png'}), /read-only/);
  assert.equal(wp.downloads.length + readOnly.downloads.length + wp.calls.length + readOnly.calls.length, 0);
});

test('a linked image can be the featured image, and the temporary copy is removed', async () => {
  const link = 'https://cdn.example.com/a.png';
  const left = async () => (await fs.readdir(os.tmpdir())).filter(name => name.startsWith('mkt-wp-publisher-')).length;
  const before = await left();
  const wp = setup({files: {[link]: {}}});
  const {data} = await wp.call('upload_image', {image_url: link, alt_text: 'x', featured_for_post_id: 10});
  assert.equal(data.featured_for_post_id, 10);
  assert.deepEqual(wp.writes().at(-1).body, {featured_media: 55});
  const live = setup({post: {status: 'publish'}, files: {[link]: {}}});
  await assert.rejects(live.call('upload_image', {image_url: link, alt_text: 'x', featured_for_post_id: 10}), /nothing was uploaded/);
  assert.equal(live.writes().length, 0);
  assert.equal(await left(), before);
});

test('only public internet addresses count as public', () => {
  for (const address of ['8.8.8.8', '192.0.78.9', '172.32.0.1', '2606:4700::6810:84e5']) assert.equal(isPublicAddress(address), true, address);
  for (const address of ['127.0.0.1', '10.0.0.1', '172.16.0.1', '192.168.1.1', '169.254.169.254', '100.64.0.1', '0.0.0.0', '224.0.0.1', '255.255.255.255',
    '::1', '::', 'fe80::1', 'fd00::1', '::ffff:127.0.0.1', '::ffff:7f00:1', '64:ff9b::7f00:1', '2002:7f00:1::', '2001:db8::1', 'example.com']) assert.equal(isPublicAddress(address), false, address);
});

test('the downloader never reaches the local network, not even through DNS or a redirect', async () => {
  const seen = [];
  const server = http.createServer((req, res) => {
    seen.push(req);
    if (req.url === '/image') return res.setHeader('Content-Disposition', 'attachment; filename="x.png"').end(PNG);
    if (req.url === '/hop') return res.writeHead(302, {Location: '/image'}).end();
    if (req.url === '/loop') return res.writeHead(302, {Location: '/loop'}).end();
    if (req.url === '/router') return res.writeHead(302, {Location: 'https://192.168.1.1/a.png'}).end();
    if (req.url === '/plain') return res.writeHead(302, {Location: 'http://cdn.example.com/a.png'}).end();
    if (req.url === '/cut') {
      res.writeHead(200, {'Content-Length': 1000});
      return res.write(PNG, () => res.destroy());
    }
    if (req.url === '/huge') {
      res.on('error', () => {});
      return res.end(Buffer.alloc(21 * 1024 * 1024));
    }
    return undefined; // /slow never answers
  });
  await new Promise(done => server.listen(0, '127.0.0.1', done));
  try {
    // The real downloader, with its https request sent to the local test server instead.
    const request = (url, {headers, signal}, onResponse) => http.request({host: '127.0.0.1', port: server.address().port, path: url.pathname, headers, signal, agent: false}, onResponse);
    const download = createDownloader({request, timeout: 300});
    const image = await download('https://cdn.example.com/hop');
    assert.deepEqual([image.status, image.bytes.equals(PNG), image.url, image.disposition], [200, true, 'https://cdn.example.com/image', 'attachment; filename="x.png"']);
    assert.ok(seen.every(req => !req.headers.authorization && !req.headers.cookie));
    await assert.rejects(download('https://cdn.example.com/loop'), /too many redirects/);
    await assert.rejects(download('https://cdn.example.com/router'), /private or local/);
    await assert.rejects(download('https://cdn.example.com/plain'), /does not use https/);
    await assert.rejects(download('https://cdn.example.com/cut'), /cut off|aborted/);
    await assert.rejects(download('https://cdn.example.com/slow'), /too long/);
    await assert.rejects(createDownloader({request})('https://cdn.example.com/huge'), /larger than 20 MB/);
    const count = seen.length;
    for (const link of ['https://127.0.0.1/a.png', 'https://[::ffff:127.0.0.1]/a.png', 'https://2130706433/a.png']) await assert.rejects(download(link), /private or local/, link);
    await assert.rejects(download('https://user:pw@cdn.example.com/image'), /username or password/);
    assert.equal(seen.length, count);
  } finally {
    server.closeAllConnections?.();
    await new Promise(done => server.close(done));
  }
  // A public-looking name whose DNS answer is a local address: refused inside the real https connection.
  const resolve = (name, options, callback) => callback(null, [{address: '192.168.1.1', family: 4}]);
  await assert.rejects(createDownloader({resolve})('https://photos.example.com/a.png'), /private or local/);
});
