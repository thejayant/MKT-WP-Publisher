'use strict';
// Header Title fields, check_seo_support, verify_live, plan_seo_fixes and apply_seo_fixes, against a routed fake site.
const {test} = require('node:test');
const assert = require('node:assert/strict');
const {makeService} = require('../server/service.js');
const {inspectHtml} = require('../server/html.js');
const {env} = require('./helpers.js');

const SITE = 'https://a.example';

/** Bridge schema for a route: version, SEO plugin, and the heading source (null: no mkt_heading, older bridge). */
function bridgeSchema({version = '1.6.0', plugin = 'yoast', heading = 'bunch', seo = true} = {}) {
  const props = {};
  if (seo) props.mkt_seo = {properties: {plugin: {enum: [plugin]}, version: {enum: [version]}, title: {}, description: {}, focus_keyword: {}, canonical: {}}};
  if (heading) props.mkt_heading = {properties: {source: {enum: [heading]}, version: {enum: [version]}, storage: {}, header_title: {}}};
  return {schema: {properties: props}};
}

/**
 * A fake WordPress: handlers keyed by "METHOD path" (REST paths under /wp-json/wp/v2, or public page paths).
 * A handler is a value or a function (url, options) => value. Pages are {status, html, headers}.
 */
function site(routes) {
  const calls = [];
  const f = async (url, options = {}) => {
    const u = new URL(url);
    const method = options.method || 'GET';
    calls.push({url, method, body: options.body ? JSON.parse(options.body) : undefined, headers: options.headers});
    const rest = u.pathname.startsWith('/wp-json/wp/v2');
    const path = rest ? u.pathname.slice('/wp-json/wp/v2'.length) : u.pathname;
    const key = method + ' ' + path + (rest && u.search && routes[method + ' ' + path + u.search] !== undefined ? u.search : '');
    let value = routes[key] ?? routes[method + ' ' + path + '*'];
    if (typeof value === 'function') value = value(u, options);
    if (value === undefined) throw new Error('No fake route for ' + method + ' ' + url);
    if (!rest) {
      const headers = value.headers || {};
      return {ok: (value.status || 200) < 300, status: value.status || 200, headers: {get: n => headers[n.toLowerCase()] ?? null}, text: async () => value.html || ''};
    }
    return {ok: true, status: 200, headers: {get: () => null}, json: async () => value};
  };
  return {calls, f};
}

const page = ({title = 'T', h1 = ['H'], description = 'D', canonical, robots} = {}) => ({
  html: '<!doctype html><html lang="en"><head><title>' + title + '</title>' +
    (description !== null ? '<meta name="description" content="' + description + '">' : '') +
    (canonical ? '<link rel="canonical" href="' + canonical + '" />' : '') +
    (robots ? '<meta name="robots" content="' + robots + '">' : '') +
    '</head><body><svg><title>icon</title></svg>' + h1.map(h => '<h1 class="x">' + h + '</h1>').join('') + '</body></html>',
});

test('html: titles, every H1, description, canonical and robots; svg titles and scripts ignored', () => {
  const found = inspectHtml('<head><title>A &amp; B &#8211; Shop</title><meta content="Desc &quot;x&quot;" name=description><link rel="canonical" href="https://a.example/x/"><meta name="robots" content="noindex, follow"><script>var t="<h1>no</h1>";</script></head><body><h1>One <span>two</span></h1><!-- <h1>old</h1> --><h1>Three</h1></body>');
  assert.equal(found.title, 'A & B – Shop');
  assert.deepEqual(found.h1, ['One two', 'Three']);
  assert.equal(found.meta_description, 'Desc "x"');
  assert.equal(found.canonical, 'https://a.example/x/');
  assert.deepEqual(found.robots, ['noindex, follow']);
});

test('check_seo_support: SEO Bridge 1.1.0 explains what categories and the Header Title need, before any edit', async () => {
  const old = {schema: {properties: {mkt_seo: {properties: {plugin: {enum: ['yoast']}, version: {enum: ['1.1.0']}, title: {}, description: {}, focus_keyword: {}, canonical: {}}}}}};
  const s = site({'OPTIONS /posts': old, 'OPTIONS /pages': old, 'OPTIONS /categories': {schema: {properties: {}}}});
  const r = await makeService(env, s.f)('check_seo_support', {site_id: 'site-a'});
  const [posts, pages, categories] = r.data.targets;
  assert.equal(posts.fields.seo_title.editable, true);
  assert.equal(pages.fields.meta_description.editable, true);
  assert.equal(posts.fields.header_title.editable, false);
  assert.match(posts.fields.header_title.reason, /1\.6\.0 or later; the site runs 1\.1\.0/);
  assert.equal(categories.fields.seo_title.editable, false);
  assert.match(categories.fields.seo_title.reason, /1\.2\.0 or later for categories and tags; the site runs 1\.1\.0/);
  assert.equal(categories.fields.wordpress_title.editable, true);
  assert.equal(r.data.bridge.installed_version, '1.1.0');
  assert.match(r.data.bridge.update, /Replace current with uploaded/);
  assert(s.calls.every(c => c.method === 'OPTIONS'), 'nothing but schema reads');
});

test('update_term on SEO Bridge 1.1.0 names the installed version; nothing is written', async () => {
  const old = {schema: {properties: {mkt_seo: {properties: {plugin: {enum: ['yoast']}, version: {enum: ['1.1.0']}, title: {}}}}}};
  const s = site({'OPTIONS /categories': {schema: {properties: {}}}, 'OPTIONS /posts': old});
  await assert.rejects(makeService(env, s.f)('update_term', {site_id: 'site-a', taxonomy: 'category', term_id: 5, seo: {title: 'X'}, confirm_name: 'Sheds', confirm_edit: true}),
    /runs SEO Bridge 1\.1\.0, which handles posts and pages only.*Nothing was saved/);
  assert(s.calls.every(c => c.method === 'OPTIONS'));
  const heading = site({'OPTIONS /categories': bridgeSchema({heading: null, version: '1.5.0'}), 'OPTIONS /posts': bridgeSchema({heading: null, version: '1.5.0'})});
  await assert.rejects(makeService(env, heading.f)('update_term', {site_id: 'site-a', taxonomy: 'category', term_id: 5, header_title: 'Sheds', confirm_name: 'Sheds', confirm_edit: true}),
    /Header Title of categories and tags needs MKT Publisher SEO Bridge 1\.6\.0 or later.*runs 1\.5\.0/);
});

const post = (extra = {}) => ({
  id: 7, type: 'post', status: 'publish', link: SITE + '/sheds-guide/', slug: 'sheds-guide', title: {raw: 'Sheds Guide'}, content: {raw: '<p>Body</p>'}, excerpt: {raw: ''},
  author: 1, featured_media: 0, categories: [3], tags: [], modified_gmt: '2026-12-01T10:00:00',
  mkt_seo: {plugin: 'yoast', version: '1.6.0', title: 'Sheds Guide', description: '', focus_keyword: 'sheds', canonical: ''},
  mkt_heading: {source: 'bunch', version: '1.6.0', storage: '_bunch_header_settings[header_title]', header_title: ''},
  ...extra,
});

test('get_post shows WordPress title, SEO title and Header Title separately; edits send only the heading', async () => {
  const s = site({'GET /posts/7': post()});
  const r = await makeService(env, s.f)('get_post', {site_id: 'site-a', post_id: 7});
  assert.equal(r.data.headings.wordpress_title, 'Sheds Guide');
  assert.equal(r.data.headings.seo_title, 'Sheds Guide');
  assert.equal(r.data.headings.header_title, '');
  assert.match(r.data.headings.notes.join(' '), /header_title is empty/);
  assert.deepEqual(r.data.header_title, {supported: true, value: '', source: 'bunch', storage: '_bunch_header_settings[header_title]'});

  const saved = post({mkt_heading: {...post().mkt_heading, header_title: 'Storage Shed Buying Guide'}});
  const e = site({'OPTIONS /posts': bridgeSchema(), 'GET /posts/7': post(), 'POST /posts/7': saved});
  const out = await makeService(env, e.f)('edit_published_post', {site_id: 'site-a', post_id: 7, header_title: 'Storage Shed Buying Guide', confirm_title: 'Sheds Guide', confirm_edit: true});
  const write = e.calls.find(c => c.method === 'POST');
  assert.deepEqual(write.body, {mkt_heading: {header_title: 'Storage Shed Buying Guide'}}, 'no title, content or SEO sent');
  assert.equal(out.data.header_title.value, 'Storage Shed Buying Guide');
  assert.equal(out.data.warning, undefined);

  const p = site({'OPTIONS /posts': bridgeSchema(), 'GET /posts/7': post()});
  const preview = await makeService(env, p.f)('preview_edit', {site_id: 'site-a', post_id: 7, header_title: 'New H1', seo: {title: 'New title'}});
  assert.deepEqual(preview.data.fields, [{field: 'seo.title', before: 'Sheds Guide', after: 'New title'}, {field: 'header_title', before: '', after: 'New H1'}]);
  assert(p.calls.every(c => c.method !== 'POST'));

  const none = site({'OPTIONS /posts': bridgeSchema({heading: 'none'})});
  await assert.rejects(makeService(env, none.f)('update_draft', {site_id: 'site-a', post_id: 7, header_title: 'X'}), /found no theme Header Title setting/);
});

test('update_term: Header Title and SEO together, %%page%% kept for archive pages', async () => {
  const term = {id: 5, name: 'Sheds', slug: 'sheds', taxonomy: 'category', link: SITE + '/category/sheds/', mkt_seo: {plugin: 'yoast', title: ''}, mkt_heading: {source: 'bunch', header_title: ''}};
  const s = site({'OPTIONS /categories': bridgeSchema(), 'GET /categories/5': term, 'POST /categories/5': {...term, mkt_seo: {plugin: 'yoast', title: 'Storage Sheds %%page%% %%sep%% SBC'}, mkt_heading: {source: 'bunch', header_title: 'Storage Sheds'}}});
  const r = await makeService(env, s.f)('update_term', {site_id: 'site-a', taxonomy: 'category', term_id: 5, seo: {title: 'Storage Sheds %%sep%% SBC'}, header_title: 'Storage Sheds', confirm_name: 'Sheds', confirm_edit: true});
  const write = s.calls.find(c => c.method === 'POST');
  assert.deepEqual(write.body, {mkt_seo: {title: 'Storage Sheds %%page%% %%sep%% SBC'}, mkt_heading: {header_title: 'Storage Sheds'}, name: 'Sheds'});
  assert.match(r.data.warning, /Added %%page%%/);
  assert.equal(r.data.header_title.value, 'Storage Sheds');
  const g = await makeService(env, site({'GET /categories/5': term}).f)('get_term', {site_id: 'site-a', taxonomy: 'category', term_id: 5});
  assert.equal(g.data.headings.wordpress_title, 'Sheds');
});

test('verify_live: status, redirects, every H1, duplicate H1/title, canonical, robots and X-Robots-Tag', async () => {
  const s = site({
    'GET /old-sheds/': {status: 301, headers: {location: SITE + '/sheds-guide/'}},
    'GET /sheds-guide/': {...page({title: 'Sheds Guide', h1: ['Sheds Guide', 'Sidebar'], description: null, canonical: SITE + '/other/'}), headers: {'x-robots-tag': 'googlebot: noindex'}},
  });
  const r = await makeService(env, s.f)('verify_live', {site_id: 'site-a', url: SITE + '/old-sheds/', expect: {h1: 'Storage Shed Buying Guide'}});
  const [p] = r.data.pages;
  assert.equal(p.url, SITE + '/sheds-guide/');
  assert.deepEqual(p.redirects, [{status: 301, from: SITE + '/old-sheds/', to: SITE + '/sheds-guide/'}]);
  assert.deepEqual(p.h1, ['Sheds Guide', 'Sidebar']);
  assert.deepEqual(p.robots, ['noindex']);
  const codes = p.problems.map(x => x.code);
  for (const code of ['redirected', 'multiple_h1', 'h1_same_as_title', 'missing_description', 'canonical_elsewhere', 'noindex', 'expected_h1']) assert(codes.includes(code), code);
  assert.equal(r.data.ok, false);
  assert(s.calls.every(c => !c.headers.Authorization), 'public pages are fetched without credentials');
  assert(s.calls.every(c => /mkt_verify=[a-f0-9]{8}/.test(c.url)), 'cache-busting parameter');
  await assert.rejects(makeService(env, s.f)('verify_live', {site_id: 'site-a', url: 'https://evil.example/x'}), /not on site site-a/);
  await assert.rejects(makeService(env, s.f)('verify_live', {site_id: 'site-a', url: 'http://user:pw@a.example/x'}), /without a user name/);
});

test('verify_live: a category checks page 2 for its own title and canonical', async () => {
  const s = site({
    'GET /categories/5': {id: 5, link: SITE + '/category/sheds/', count: 30},
    'GET /category/sheds/': page({title: 'Sheds | SBC', h1: ['Storage Sheds'], canonical: SITE + '/category/sheds/'}),
    'GET /category/sheds/page/2/': page({title: 'Sheds | SBC', h1: ['Storage Sheds'], canonical: SITE + '/category/sheds/'}),
  });
  const r = await makeService(env, s.f)('verify_live', {site_id: 'site-a', taxonomy: 'category', term_id: 5});
  assert.equal(r.data.checked, 2);
  const codes = r.data.pages[1].problems.map(x => x.code);
  assert(codes.includes('paginated_duplicate_title') && codes.includes('paginated_canonical_to_first'));
  const one = site({
    'GET /categories/5': {id: 5, link: SITE + '/category/sheds/'},
    'GET /category/sheds/': page({canonical: SITE + '/category/sheds/'}),
    'GET /category/sheds/page/2/': {status: 404},
  });
  const single = await makeService(env, one.f)('verify_live', {site_id: 'site-a', taxonomy: 'category', term_id: 5});
  assert.match(single.data.pages[1].note, /fewer pages/);
  assert.equal(single.data.ok, true);
});

const category = (extra = {}) => ({id: 5, name: 'Sheds', slug: 'sheds', taxonomy: 'category', link: SITE + '/category/sheds/', description: 'd', parent: 0, count: 30,
  mkt_seo: {plugin: 'yoast', title: '', description: '', focus_keyword: '', canonical: ''}, mkt_heading: {source: 'bunch', header_title: ''}, ...extra});

function planSite(extra = {}) {
  return {
    'OPTIONS /posts': bridgeSchema(),
    'OPTIONS /categories': bridgeSchema(),
    'GET /types': {},
    'GET /taxonomies': {},
    'GET /posts*': u => (u.searchParams.get('slug') === 'sheds-guide' ? [{id: 7, link: SITE + '/sheds-guide/', type: 'post', status: 'publish'}] : []),
    'GET /pages*': [],
    'GET /categories*': u => (u.searchParams.get('slug') === 'sheds' ? [{id: 5, link: SITE + '/category/sheds/'}] : []),
    'GET /tags*': [],
    'GET /posts/7': post(),
    'GET /categories/5': category(),
    ...extra,
  };
}

test('plan_seo_fixes: merges rows per URL, folds /page/2/, reports conflicts and unknown URLs, writes nothing', async () => {
  const s = site(planSite());
  const r = await makeService(env, s.f)('plan_seo_fixes', {site_id: 'site-a', rows: [
    {url: SITE + '/sheds-guide/', seo_title: 'Storage Shed Buying Guide | SBC'},
    {url: 'https://www.a.example/sheds-guide', meta_description: 'How to choose a storage shed: sizes, materials, foundations and prices explained.', header_title: 'Storage Shed Buying Guide | SBC'},
    {url: SITE + '/category/sheds/', meta_description: 'Storage sheds of every size, built to order and delivered.'},
    {url: SITE + '/category/sheds/page/2/', seo_title: 'Storage Sheds %%sep%% SBC'},
    {url: SITE + '/nowhere/', seo_title: 'x'},
    {url: SITE + '/c/', seo_title: 'A'},
    {url: SITE + '/c/', seo_title: 'B'},
    {url: 'https://other.example/x', seo_title: 'x'},
    {url: SITE + '/x', h1: 'nope'},
  ]});
  assert(s.calls.every(c => c.method === 'GET' || c.method === 'OPTIONS'), 'read-only');
  const byUrl = url => r.data.rows.find(x => x.url === url);
  const article = byUrl(SITE + '/sheds-guide/');
  assert.equal(article.status, 'ready');
  assert.equal(article.merged_rows, 2);
  assert.deepEqual(article.changes.map(c => c.field), ['seo_title', 'meta_description', 'header_title']);
  assert.match(article.notes.join(' '), /would repeat the SEO title/);
  assert.deepEqual(article.apply, {url: SITE + '/sheds-guide/', post_type: 'post', post_id: 7, confirm_title: 'Sheds Guide',
    fields: {seo_title: 'Storage Shed Buying Guide | SBC', meta_description: 'How to choose a storage shed: sizes, materials, foundations and prices explained.', header_title: 'Storage Shed Buying Guide | SBC'},
    expected: {modified_gmt: '2026-12-01T10:00:00', before: {seo_title: 'Sheds Guide', meta_description: '', header_title: ''}}});
  const cat = byUrl(SITE + '/category/sheds/');
  assert.equal(cat.status, 'ready');
  assert.match(cat.note, /paginated/);
  assert.equal(cat.apply.fields.seo_title, 'Storage Sheds %%page%% %%sep%% SBC', 'page variable kept');
  assert.equal(byUrl(SITE + '/nowhere/').status, 'unresolved');
  assert.equal(byUrl(SITE + '/c/').status, 'conflict');
  assert.equal(r.data.summary.invalid, 2);
  assert.deepEqual(r.data.pilot.map(p => p.post_id || p.term_id), [7, 5]);
  assert.match(r.data.plan_id, /^[a-f0-9]{16}$/);

  const old = site(planSite({'OPTIONS /categories': {schema: {properties: {}}}, 'OPTIONS /posts': bridgeSchema({version: '1.1.0', heading: null})}));
  const blocked = await makeService(env, old.f)('plan_seo_fixes', {site_id: 'site-a', rows: [{url: SITE + '/category/sheds/', seo_title: 'X'}, {url: SITE + '/sheds-guide/', header_title: 'Y'}]});
  assert.equal(blocked.data.rows[0].status, 'blocked');
  assert.match(blocked.data.rows[0].reason, /1\.2\.0 or later \(the site runs 1\.1\.0\)/);
  assert.match(blocked.data.rows[1].reason, /1\.6\.0 or later \(the site runs 1\.1\.0\)/);
});

test('apply_seo_fixes: one change set per URL, integrity and live checks, verified; failures do not stop the batch', async () => {
  const after = post({mkt_seo: {...post().mkt_seo, title: 'Storage Shed Buying Guide | SBC', description: 'How to choose.'}, mkt_heading: {...post().mkt_heading, header_title: 'Choosing a Storage Shed'}});
  let reads = 0;
  const live = {before: page({title: 'Sheds Guide', h1: ['Sheds Guide'], description: '', canonical: SITE + '/sheds-guide/'}), after: page({title: 'Storage Shed Buying Guide | SBC', h1: ['Choosing a Storage Shed'], description: 'How to choose.', canonical: SITE + '/sheds-guide/'})};
  let written = false;
  const s = site({
    'OPTIONS /posts': bridgeSchema(),
    'GET /posts/7': () => (reads++ === 0 ? post() : after),
    'POST /posts/7': () => {
      written = true;
      return after;
    },
    'GET /sheds-guide/': () => (written ? live.after : live.before),
    'GET /posts/8': () => post({id: 8, title: {raw: 'Renamed'}}),
  });
  const item = {url: SITE + '/sheds-guide/', post_type: 'post', post_id: 7, confirm_title: 'Sheds Guide', fields: {seo_title: 'Storage Shed Buying Guide | SBC', meta_description: 'How to choose.', header_title: 'Choosing a Storage Shed'}, expected: {modified_gmt: '2026-12-01T10:00:00', before: {seo_title: 'Sheds Guide', meta_description: '', header_title: ''}}};
  const stale = {...item, url: SITE + '/other/', post_id: 8};
  const r = await makeService(env, s.f)('apply_seo_fixes', {site_id: 'site-a', items: [item, stale], confirm_edit: true});
  const [ok, skipped] = r.data.results;
  assert.equal(ok.status, 'verified', JSON.stringify(ok));
  assert.equal(ok.integrity.ok, true);
  assert(ok.fields.every(f => f.saved));
  assert.equal(ok.live.unchanged_status_canonical_robots, true);
  assert.deepEqual(s.calls.find(c => c.method === 'POST').body, {mkt_seo: {title: 'Storage Shed Buying Guide | SBC', description: 'How to choose.'}, mkt_heading: {header_title: 'Choosing a Storage Shed'}});
  assert.equal(skipped.status, 'skipped');
  assert.match(skipped.reason, /title is now "Renamed"/);
  assert.equal(r.data.summary.verified, 1);
  assert.equal(r.data.retry.items.length, 1);
});

test('apply_seo_fixes: reports other fields that changed, and a canonical that moved', async () => {
  let reads = 0;
  let written = false;
  const after = post({slug: 'sheds-guide-2', mkt_seo: {...post().mkt_seo, description: 'New.'}});
  const s = site({
    'OPTIONS /posts': bridgeSchema(),
    'GET /posts/7': () => (reads++ === 0 ? post() : after),
    'POST /posts/7': () => {
      written = true;
      return after;
    },
    'GET /sheds-guide/': () => page({description: written ? 'New.' : '', canonical: SITE + (written ? '/x/' : '/sheds-guide/')}),
  });
  const r = await makeService(env, s.f)('apply_seo_fixes', {site_id: 'site-a', confirm_edit: true, items: [{url: SITE + '/sheds-guide/', post_id: 7, confirm_title: 'Sheds Guide', fields: {meta_description: 'New.'}, expected: {before: {meta_description: ''}}}]});
  const [res] = r.data.results;
  assert.equal(res.status, 'applied_with_problems');
  assert.deepEqual(res.integrity.changed, [{field: 'slug', before: 'sheds-guide', after: 'sheds-guide-2'}]);
  assert.match(res.live.drift.join(' '), /canonical/);
  await assert.rejects(makeService(env, s.f)('apply_seo_fixes', {site_id: 'site-a', confirm_edit: true, items: [{post_id: 7, confirm_title: 'x', fields: {content: 'x'}}]}), /not a field this workflow changes/);
});
