'use strict';
// SEO audit fixes: what the site's SEO Bridge can edit (check_seo_support), what visitors and crawlers receive
// (verify_live), and a reviewable bulk workflow for an audit's fix list (plan_seo_fixes, then apply_seo_fixes).

const crypto = require('node:crypto');
const {inspectHtml, robotsDirectives, sameText} = require('../html.js');
const {raw, decode} = require('../util.js');
const {BRIDGE_LATEST, SINCE, UPDATE_STEPS, compareVersions, routeBridge, siteBridgeVersion, withPageVariable} = require('../bridge.js');

const MAX_REDIRECTS = 5;
const MAX_ARCHIVE_PAGES = 5;
const MAX_PLAN_ROWS = 200;
const MAX_APPLY_ITEMS = 10;
// apply_seo_fixes stops starting new items after this, so a hosted call ends inside its time budget.
const APPLY_BUDGET_MS = 40000;
const FIELD_NAMES = ['wordpress_title', 'seo_title', 'meta_description', 'header_title'];
const SEO_PLUGIN_NAMES = {yoast: 'Yoast SEO', 'rank-math': 'Rank Math', aioseo: 'All in One SEO', seopress: 'SEOPress'};
// Tags removed by the bridge before a heading or SEO text is stored; compare what WordPress will keep.
const plain = text => String(text ?? '').replace(/<[^>]*>/g, '').replace(/\s+/g, ' ').trim();
const hasVariables = text => /%%?[a-z_]+%%?/i.test(String(text ?? ''));

/* ---------- URLs ---------- */

const hostKey = host => String(host || '').toLowerCase().replace(/^www\./, '');

/** A URL on the selected site (same host, or its www / non-www twin), else an error. Never another host. */
function siteUrl(ctx, value, name = 'url') {
  let url;
  try {
    url = new URL(String(value).trim(), ctx.site.site_url + '/');
  } catch {
    throw new Error(name + ' must be a full URL on site ' + ctx.site.site_id + '.');
  }
  const site = new URL(ctx.site.site_url);
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) throw new Error(name + ' must be an http(s) URL without a user name or password.');
  if (hostKey(url.hostname) !== hostKey(site.hostname) || (url.port || '') !== (site.port || '')) {
    throw new Error(name + ' ' + url.href + ' is not on site ' + ctx.site.site_id + ' (' + site.host + '). Only the selected website\'s own pages are checked.');
  }
  url.hash = '';
  return url;
}

/** For matching a WordPress link with a URL from an audit export: scheme, www, trailing slash and case ignored. */
function matchKey(value) {
  try {
    const url = new URL(value);
    const path = decodeURIComponent(url.pathname).replace(/\/+$/, '').toLowerCase();
    return hostKey(url.hostname) + path + (url.search ? url.search : '');
  } catch {
    return String(value);
  }
}

/** Remove the cache-busting parameter from a URL we report. */
const clean = href => href.replace(/([?&])mkt_verify=[a-f0-9]+(&?)/, (m, lead, tail) => (tail ? lead : '')).replace(/[?&]$/, '');

/** Page n of an archive URL: /page/n/ with pretty permalinks, &paged=n otherwise. */
function pageUrl(base, n) {
  const url = new URL(base);
  if (n <= 1) return url.href;
  if (url.search) {
    url.searchParams.set('paged', String(n));
    return url.href;
  }
  url.pathname = url.pathname.replace(/\/?$/, '/') + 'page/' + n + '/';
  return url.href;
}

/* ---------- Live page checks ---------- */

/** Fetch a page as visitors get it, following up to 5 redirects on the same site. */
async function load(ctx, href, bypassCache) {
  const redirects = [];
  let current = href;
  for (let hop = 0; ; hop++) {
    let requested = current;
    if (bypassCache) {
      const url = new URL(current);
      url.searchParams.set('mkt_verify', crypto.randomBytes(4).toString('hex'));
      requested = url.href;
    }
    const page = await ctx.fetchPage(requested);
    const location = page.status >= 300 && page.status < 400 ? page.headers?.get?.('location') : null;
    if (!location) return {...page, url: current, redirects};
    const next = clean(new URL(location, requested).href);
    redirects.push({status: page.status, from: current, to: next});
    let onSite = true;
    try {
      siteUrl(ctx, next);
    } catch {
      onSite = false;
    }
    if (!onSite || hop >= MAX_REDIRECTS - 1) return {...page, url: current, redirects, stopped: onSite ? 'too_many_redirects' : 'offsite_redirect'};
    current = next;
  }
}

/** One page: what visitors and crawlers receive, and the problems an SEO audit would flag. */
async function checkPage(ctx, href, {bypassCache = true, expect = {}} = {}) {
  const page = await load(ctx, href, bypassCache);
  const found = page.status >= 200 && page.status < 300 ? inspectHtml(page.html) : inspectHtml('');
  const xRobots = page.headers?.get?.('x-robots-tag') || null;
  const robots = robotsDirectives(found.robots, xRobots);
  const problems = [];
  const add = (severity, code, message) => problems.push({severity, code, message});
  if (page.stopped === 'offsite_redirect') add('error', 'offsite_redirect', 'Redirects to another website: ' + page.redirects[page.redirects.length - 1].to);
  else if (page.stopped) add('error', 'too_many_redirects', 'More than ' + MAX_REDIRECTS + ' redirects.');
  else if (page.status !== 200) add('error', 'http_status', 'HTTP ' + page.status + '.');
  if (page.redirects.length && !page.stopped) add('info', 'redirected', 'Reached after ' + page.redirects.length + ' redirect(s).');
  if (page.status === 200) {
    if (!found.title) add('error', 'missing_title', 'No <title>.');
    if (found.titles.length > 1) add('warning', 'multiple_titles', found.titles.length + ' <title> tags.');
    if (!found.h1.length) add('warning', 'missing_h1', 'No H1.');
    if (found.h1.length > 1) add('warning', 'multiple_h1', found.h1.length + ' H1 headings: ' + found.h1.map(h => '"' + h + '"').join(', ') + '.');
    if (found.title && found.h1.some(h => sameText(h, found.title))) add('warning', 'h1_same_as_title', 'An H1 repeats the <title> exactly.');
    if (!found.meta_description) add('warning', 'missing_description', 'No meta description.');
    if (found.descriptions.length > 1) add('warning', 'multiple_descriptions', found.descriptions.length + ' meta descriptions.');
    if (!found.canonical) add('warning', 'missing_canonical', 'No canonical link.');
    else if (found.canonical !== page.url) add('warning', 'canonical_elsewhere', 'Canonical points to ' + found.canonical + '.');
    if (found.canonicals.length > 1) add('warning', 'multiple_canonicals', found.canonicals.length + ' canonical links.');
    if (robots.includes('noindex') || robots.includes('none')) add('warning', 'noindex', 'Robots: ' + robots.join(', ') + '.');
    if (expect.title !== undefined && !hasVariables(expect.title) && !sameText(found.title, expect.title)) add('error', 'expected_title', 'Expected the title "' + expect.title + '", found "' + (found.title ?? '') + '".');
    if (expect.h1 !== undefined && plain(expect.h1) && !found.h1.some(h => sameText(h, plain(expect.h1)))) add('error', 'expected_h1', 'Expected an H1 "' + plain(expect.h1) + '", found ' + (found.h1.length ? found.h1.map(h => '"' + h + '"').join(', ') : 'none') + '.');
    if (expect.description !== undefined && !hasVariables(expect.description) && !sameText(found.meta_description, expect.description)) add('error', 'expected_description', 'Expected the meta description "' + expect.description + '", found "' + (found.meta_description ?? '') + '".');
  }
  return {
    url: page.url,
    status: page.status,
    ...(page.redirects.length ? {redirects: page.redirects} : {}),
    title: found.title,
    h1: found.h1,
    meta_description: found.meta_description,
    canonical: found.canonical,
    robots,
    ...(xRobots ? {x_robots_tag: xRobots} : {}),
    problems,
  };
}

/** The base page plus pages 2…n of an archive, with checks across pages (distinct titles, own canonicals). */
async function checkArchive(ctx, base, pages, options) {
  const results = [await checkPage(ctx, base, options)];
  for (let n = 2; n <= pages; n++) {
    const result = await checkPage(ctx, pageUrl(base, n), {...options, expect: {}});
    if (result.status === 404) {
      results.push({url: pageUrl(base, n), status: 404, note: 'No page ' + n + ': the archive has fewer pages.', problems: []});
      break;
    }
    const first = results[0];
    if (result.title && first.title && sameText(result.title, first.title)) result.problems.push({severity: 'warning', code: 'paginated_duplicate_title', message: 'Page ' + n + ' has the same <title> as page 1. Keep the SEO plugin\'s page variable (Yoast %%page%%) in the archive\'s SEO title.'});
    if (result.canonical && first.url && result.canonical === first.url) result.problems.push({severity: 'warning', code: 'paginated_canonical_to_first', message: 'Page ' + n + ' declares page 1 as canonical, so search engines may ignore the items listed on it.'});
    results.push(result);
  }
  return results;
}

/** A post or term's public link from its ID. */
async function targetLink(ctx, args) {
  if (args.post_id !== undefined) {
    const {postContext} = require('./posts.js');
    const pc = await postContext(ctx, args);
    const p = await ctx.request(pc.route + '/' + args.post_id + '?context=edit&_fields=id,link,status');
    if (p.status !== 'publish') throw new Error('Item ' + args.post_id + ' is ' + p.status + ', not published, so it has no public page to verify.');
    return {link: p.link, archive: false};
  }
  const {resolveTaxonomy} = require('./taxonomy.js');
  const tax = await resolveTaxonomy(ctx, args.taxonomy);
  const t = await ctx.request(tax.route + '/' + args.term_id + '?_fields=id,link,count');
  return {link: t.link, archive: true};
}

/* ---------- Capabilities ---------- */

/** What can be edited on one route, field by field, with the reason when something cannot. */
async function routeSupport(ctx, route, kind, label) {
  const bridge = await routeBridge(ctx, route);
  const installed = bridge.version || await siteBridgeVersion(ctx);
  const seoName = SEO_PLUGIN_NAMES[bridge.seo_plugin];
  const seoReason = () => {
    if (!bridge.installed && !installed) return 'Needs the MKT Publisher SEO Bridge plugin (not installed).';
    if (!bridge.seo_plugin) return kind === 'term' ? 'Needs SEO Bridge ' + SINCE.terms + ' or later for categories and tags; the site runs ' + installed + '.' : 'Needs a newer SEO Bridge.';
    if (bridge.seo_plugin === 'none') return 'No supported SEO plugin is active' + (kind === 'term' ? ' for categories and tags (All in One SEO keeps term SEO in its Pro version, which the bridge does not write).' : '.');
    return null;
  };
  const seoField = field => {
    const reason = seoReason() || (bridge.seo_fields.has(field) ? null : 'Not supported by SEO Bridge ' + installed + '.');
    return reason ? {editable: false, reason} : {editable: true, via: seoName + ' through SEO Bridge ' + bridge.version};
  };
  const heading = bridge.heading === null
    ? {editable: false, reason: 'Needs SEO Bridge ' + SINCE.header_title + ' or later' + (installed ? '; the site runs ' + installed : '') + '.'}
    : bridge.heading === 'none'
      ? {editable: false, reason: 'The SEO Bridge found no theme Header Title setting for these items (the visible H1 is probably the WordPress title).'}
      : {editable: true, via: 'theme setting (' + bridge.heading + ') through SEO Bridge ' + bridge.version};
  return {
    target: label,
    route,
    fields: {
      wordpress_title: {editable: true, via: 'WordPress'},
      seo_title: seoField('title'),
      meta_description: seoField('description'),
      header_title: heading,
      focus_keyword: seoField('focus_keyword'),
      canonical: seoField('canonical'),
    },
  };
}

/* ---------- Bulk plan ---------- */

/** Find the post, page, term or other item whose public link is this URL. */
async function resolveUrl(ctx, url, memo) {
  const want = matchKey(url.href);
  const segments = url.pathname.split('/').filter(Boolean);
  const slug = segments.length ? decodeURIComponent(segments[segments.length - 1]).toLowerCase() : '';
  if (!slug) {
    try {
      const settings = await ctx.request('/settings?_fields=show_on_front,page_on_front,page_for_posts');
      if (settings.show_on_front === 'page' && settings.page_on_front) return {kind: 'post', post_type: 'page', id: settings.page_on_front, route: '/pages'};
    } catch {
      // Reading settings needs an Administrator; fall through to "not found".
    }
    return {unresolved: 'This is the home page. If it is a static page, open that page\'s URL (or pass post_type page and post_id).'};
  }
  if (!memo.routes) {
    const routes = [
      {kind: 'post', post_type: 'post', route: '/posts'},
      {kind: 'post', post_type: 'page', route: '/pages'},
      {kind: 'term', taxonomy: 'category', route: '/categories'},
      {kind: 'term', taxonomy: 'post_tag', route: '/tags'},
    ];
    try {
      const types = await ctx.request('/types?context=edit');
      for (const t of Object.values(types || {})) {
        if (t.rest_base && t.viewable !== false && !['post', 'page', 'attachment', 'wp_block', 'wp_template', 'wp_template_part', 'wp_navigation', 'nav_menu_item', 'wp_global_styles', 'wp_font_family', 'wp_font_face'].includes(t.slug)) routes.push({kind: 'post', post_type: t.slug, route: '/' + t.rest_base});
      }
      const taxonomies = await ctx.request('/taxonomies?context=edit');
      for (const t of Object.values(taxonomies || {})) {
        if (t.rest_base && !['category', 'post_tag', 'nav_menu', 'link_category', 'post_format', 'wp_theme', 'wp_template_part_area', 'wp_pattern_category'].includes(t.slug)) routes.push({kind: 'term', taxonomy: t.slug, route: '/' + t.rest_base});
      }
    } catch {
      // Keep the built-in routes.
    }
    memo.routes = routes;
  }
  // Archive-looking URLs (…/category/x/) try terms first.
  const archive = segments.length > 1 && /^(category|tag|product-category|product-tag|topics?)$/i.test(segments[segments.length - 2]);
  const ordered = archive ? [...memo.routes.filter(r => r.kind === 'term'), ...memo.routes.filter(r => r.kind === 'post')] : memo.routes;
  const candidates = [];
  for (const r of ordered) {
    const query = r.kind === 'post' ? '?context=edit&status=publish,private,future,draft,pending&_fields=id,link,type,status&slug=' : '?_fields=id,link,taxonomy&slug=';
    let found;
    try {
      found = await ctx.request(r.route + query + encodeURIComponent(slug));
    } catch (error) {
      if ([400, 401, 403, 404].includes(error.status)) continue;
      throw error;
    }
    for (const item of Array.isArray(found) ? found : []) {
      if (matchKey(item.link) === want) return {...r, id: item.id};
      candidates.push(item.link);
    }
  }
  return {unresolved: 'No post, page, category, tag or other item on this site has this URL' + (candidates.length ? ' (same slug at: ' + candidates.slice(0, 3).join(', ') + ')' : '') + '.'};
}

/** Read the current item for a plan or an apply. */
async function readTarget(ctx, target) {
  if (target.kind === 'post') {
    const {postContext} = require('./posts.js');
    const pc = await postContext(ctx, {post_type: target.post_type});
    const item = await ctx.request(pc.route + '/' + target.id + '?context=edit');
    return {route: pc.route, item, title: raw(item.title), label: pc.kind};
  }
  const {resolveTaxonomy} = require('./taxonomy.js');
  const tax = await resolveTaxonomy(ctx, target.taxonomy);
  const item = await ctx.request(tax.route + '/' + target.id + '?context=edit');
  return {route: tax.route, item, title: decode(item.name), label: tax.slug + ' term'};
}

/** The current value of a planned field, or undefined when the bridge does not expose it on this item. */
function currentValue(target, item, field) {
  if (field === 'wordpress_title') return target.kind === 'post' ? raw(item.title) : decode(item.name);
  if (field === 'seo_title') return item.mkt_seo ? item.mkt_seo.title ?? '' : undefined;
  if (field === 'meta_description') return item.mkt_seo ? item.mkt_seo.description ?? '' : undefined;
  return item.mkt_heading && item.mkt_heading.source !== 'none' ? item.mkt_heading.header_title ?? '' : undefined;
}

/** Why a field cannot be written on this item, or null. */
async function blockedReason(ctx, route, target, field) {
  if (field === 'wordpress_title') return null;
  const bridge = await routeBridge(ctx, route);
  const installed = bridge.version || await siteBridgeVersion(ctx);
  if (field === 'header_title') {
    if (bridge.heading === null) return 'header_title needs SEO Bridge ' + SINCE.header_title + ' or later (the site runs ' + (installed || 'no bridge') + '). ' + UPDATE_STEPS;
    if (bridge.heading === 'none') return 'header_title: the SEO Bridge found no theme Header Title setting for this item.';
    return null;
  }
  if (!bridge.seo_plugin) {
    if (target.kind === 'term') return 'SEO fields of categories and tags need SEO Bridge ' + SINCE.terms + ' or later (the site runs ' + (installed || 'no bridge') + '). ' + UPDATE_STEPS;
    return 'SEO fields need the MKT Publisher SEO Bridge plugin. ' + UPDATE_STEPS;
  }
  if (bridge.seo_plugin === 'none') return 'No supported SEO plugin is active for these items.';
  return null;
}

/** Advice on one planned change set: lengths, and an H1 that would repeat the <title>. */
function advise(after, current, kind) {
  const notes = [];
  const title = after.seo_title ?? current.seo_title;
  const h1 = after.header_title ?? current.header_title;
  if (after.seo_title !== undefined && !hasVariables(after.seo_title) && after.seo_title.length > 60) notes.push('SEO title is ' + after.seo_title.length + ' characters; search results usually show about 60.');
  if (after.meta_description !== undefined && after.meta_description.length > 160) notes.push('Meta description is ' + after.meta_description.length + ' characters; search results usually show about 155-160.');
  if (after.meta_description !== undefined && after.meta_description && after.meta_description.length < 70) notes.push('Meta description is short (' + after.meta_description.length + ' characters).');
  if (h1 && title && !hasVariables(title) && sameText(plain(h1), title)) notes.push('The Header Title (H1) would repeat the SEO title exactly; audits flag that as a duplicate.');
  if (current.header_title === '' && after.header_title === undefined && kind === 'post') notes.push('The Header Title is empty, so the theme shows its fallback as the H1. Set header_title to give it its own H1.');
  return notes;
}

/** One plan row: target, current and new values, and whether it can be applied as one change set. */
async function planRow(ctx, row, memo, options) {
  const url = siteUrl(ctx, row.url, 'rows[' + row.row + '].url');
  const target = row.target || await resolveUrl(ctx, url, memo);
  if (target.unresolved) return {status: 'unresolved', reason: target.unresolved};
  const {route, item, title, label} = await readTarget(ctx, target);
  const bridge = await routeBridge(ctx, route);
  const changes = [];
  const blocked = [];
  const after = {};
  const current = {};
  const notes = [];
  for (const field of FIELD_NAMES) current[field] = currentValue(target, item, field);
  for (const field of FIELD_NAMES) {
    if (row.fields[field] === undefined) continue;
    let value = field === 'wordpress_title' ? row.fields[field].trim() : row.fields[field];
    if (field === 'wordpress_title' && !value) {
      blocked.push('wordpress_title cannot be blank.');
      continue;
    }
    const reason = await blockedReason(ctx, route, target, field);
    if (reason) {
      blocked.push(reason);
      continue;
    }
    if (field === 'seo_title' && target.kind === 'term' && options.keep_page_variable !== false) {
      const kept = withPageVariable(value, bridge.seo_plugin);
      if (kept.added) {
        value = kept.title;
        notes.push('Added ' + kept.variable + ' to the SEO title so archive pages 2+ keep their own titles.');
      }
    }
    if (['header_title', 'seo_title', 'meta_description'].includes(field)) value = plain(value);
    after[field] = value;
    if (current[field] === undefined || current[field] !== value) changes.push({field, before: current[field] ?? null, after: value});
  }
  const base = {
    target: target.kind === 'post' ? {post_type: target.post_type, post_id: target.id} : {taxonomy: target.taxonomy, term_id: target.id},
    kind: label,
    title,
    ...(target.kind === 'post' ? {item_status: item.status} : {}),
    public_url: item.link,
  };
  if (blocked.length) return {...base, status: 'blocked', reason: blocked.join(' '), changes};
  if (!changes.length) return {...base, status: 'no_change', changes};
  const apply = {
    url: url.href,
    ...base.target,
    confirm_title: title,
    fields: Object.fromEntries(changes.map(c => [c.field, c.after])),
    expected: {
      ...(item.modified_gmt ? {modified_gmt: item.modified_gmt} : {}),
      before: Object.fromEntries(changes.map(c => [c.field, c.before])),
    },
  };
  return {...base, status: 'ready', changes, notes: [...notes, ...advise(after, current, target.kind)], apply};
}

/* ---------- Apply ---------- */

const sha = text => crypto.createHash('sha256').update(String(text ?? '')).digest('hex').slice(0, 16);

/** Everything a SEO fix must leave alone, to compare before and after the write. */
function snapshot(target, item, changing) {
  const keep = target.kind === 'post'
    ? {content: sha(item.content?.raw ?? raw(item.content)), excerpt: sha(raw(item.excerpt)), slug: item.slug, link: item.link, status: item.status, parent: item.parent, author: item.author, featured_media: item.featured_media, categories: item.categories, tags: item.tags, template: item.template}
    : {slug: item.slug, link: item.link, description: sha(item.description), parent: item.parent};
  if (!changing.has('wordpress_title')) keep[target.kind === 'post' ? 'title' : 'name'] = target.kind === 'post' ? raw(item.title) : decode(item.name);
  if (item.mkt_seo) {
    keep.seo_focus_keyword = item.mkt_seo.focus_keyword;
    keep.seo_canonical = item.mkt_seo.canonical;
    if (!changing.has('seo_title')) keep.seo_title = item.mkt_seo.title;
    if (!changing.has('meta_description')) keep.seo_description = item.mkt_seo.description;
  }
  if (item.mkt_heading && !changing.has('header_title')) keep.header_title = item.mkt_heading.header_title;
  return keep;
}

function differences(before, after) {
  return Object.keys(before).filter(key => JSON.stringify(before[key] ?? null) !== JSON.stringify(after[key] ?? null)).map(key => ({field: key, before: before[key] ?? null, after: after[key] ?? null}));
}

/** Validate one apply item from plan_seo_fixes. */
function checkItem(item, index) {
  const where = 'items[' + index + ']';
  const isPost = Number.isSafeInteger(item.post_id) && item.post_id > 0;
  const isTerm = Number.isSafeInteger(item.term_id) && item.term_id > 0;
  if (isPost === isTerm) throw new Error(where + ' needs post_id (with post_type) or term_id (with taxonomy), as given in the plan\'s apply object.');
  if (isPost && item.post_type !== undefined && !/^[a-z0-9_-]{1,40}$/.test(item.post_type)) throw new Error(where + '.post_type is not a post type slug.');
  if (isTerm && !/^[a-z0-9_-]{1,40}$/.test(String(item.taxonomy || ''))) throw new Error(where + '.taxonomy is required for a term.');
  if (typeof item.confirm_title !== 'string' || !item.confirm_title.trim()) throw new Error(where + '.confirm_title is required (the current title or name, from the plan).');
  if (!item.fields || typeof item.fields !== 'object' || !Object.keys(item.fields).length) throw new Error(where + '.fields is required.');
  for (const [field, value] of Object.entries(item.fields)) {
    if (!FIELD_NAMES.includes(field)) throw new Error(where + '.fields.' + field + ' is not a field this workflow changes (' + FIELD_NAMES.join(', ') + ').');
    if (typeof value !== 'string') throw new Error(where + '.fields.' + field + ' must be text.');
  }
  return {kind: isPost ? 'post' : 'term', post_type: item.post_type || 'post', taxonomy: item.taxonomy, id: isPost ? item.post_id : item.term_id};
}

/** The live checks of one item: base URL, plus page 2 for archives. */
function liveState(ctx, link, archive, expect) {
  return archive ? checkArchive(ctx, link, 2, {expect}) : Promise.all([checkPage(ctx, link, {expect})]);
}

/** Apply one item as one change set: re-check, write, re-read, compare, verify live. Never throws. */
async function applyItem(ctx, item, index, options) {
  const out = {item: index, url: item.url ?? null};
  let target;
  try {
    target = checkItem(item, index);
    const {route, item: current, title, label} = await readTarget(ctx, target);
    Object.assign(out, {kind: label, title});
    const norm = text => String(text ?? '').replace(/\s+/g, ' ').trim();
    if (norm(item.confirm_title) !== norm(title)) return {...out, status: 'skipped', reason: 'The title is now "' + title + '", not "' + item.confirm_title + '". Run plan_seo_fixes again for this URL.'};
    const stamp = text => String(text ?? '').replace(/(?:\.\d+)?(?:Z|\+00:00)$/i, '');
    if (item.expected?.modified_gmt && current.modified_gmt && stamp(item.expected.modified_gmt) !== stamp(current.modified_gmt)) {
      return {...out, status: 'skipped', reason: 'It was changed in WordPress since the plan (modified ' + current.modified_gmt + '). Run plan_seo_fixes again for this URL.'};
    }
    for (const [field, before] of Object.entries(item.expected?.before || {})) {
      const now = currentValue(target, current, field);
      if (before !== null && now !== undefined && now !== before) return {...out, status: 'skipped', reason: field + ' changed since the plan (now "' + now + '"). Run plan_seo_fixes again for this URL.'};
    }
    for (const field of Object.keys(item.fields)) {
      const reason = await blockedReason(ctx, route, target, field);
      if (reason) return {...out, status: 'blocked', reason};
    }
    const changing = new Set(Object.keys(item.fields));
    const before = snapshot(target, current, changing);
    const archive = target.kind === 'term';
    const expect = {
      ...(item.fields.seo_title !== undefined && item.fields.seo_title ? {title: item.fields.seo_title} : {}),
      ...(item.fields.header_title !== undefined && item.fields.header_title ? {h1: item.fields.header_title} : {}),
      ...(item.fields.meta_description !== undefined && item.fields.meta_description ? {description: item.fields.meta_description} : {}),
    };
    const isLive = target.kind === 'term' || current.status === 'publish';
    const liveBefore = options.verify && isLive ? await liveState(ctx, current.link, archive, {}) : null;

    const body = {};
    if (item.fields.wordpress_title !== undefined) body[target.kind === 'post' ? 'title' : 'name'] = item.fields.wordpress_title.trim();
    const seo = {};
    if (item.fields.seo_title !== undefined) seo.title = item.fields.seo_title;
    if (item.fields.meta_description !== undefined) seo.description = item.fields.meta_description;
    if (Object.keys(seo).length) body.mkt_seo = seo;
    if (item.fields.header_title !== undefined) body.mkt_heading = {header_title: item.fields.header_title};
    // A term save with its name makes WordPress run the normal term save, so SEO plugins refresh their cache.
    if (target.kind === 'term' && body.name === undefined) body.name = decode(current.name);
    try {
      await ctx.request(route + '/' + target.id, {method: 'POST', body});
    } catch (error) {
      return {...out, status: 'failed', reason: error.message, retry: /check the selected (WordPress )?site before retrying/i.test(error.message) ? 'The write may have happened. Run plan_seo_fixes for this URL to see the current values before retrying.' : 'Fix the cause, then run plan_seo_fixes for this URL and apply again.'};
    }

    const saved = (await readTarget(ctx, target)).item;
    const fields = Object.entries(item.fields).map(([field, value]) => {
      const now = currentValue(target, saved, field);
      const wanted = field === 'wordpress_title' ? value.trim() : plain(value);
      return {field, before: item.expected?.before?.[field] ?? null, after: now ?? null, saved: now === wanted};
    });
    const integrity = differences(before, snapshot(target, saved, changing));
    const result = {...out, status: 'applied', fields, integrity: {ok: !integrity.length, ...(integrity.length ? {changed: integrity} : {})}};
    if (fields.some(f => !f.saved)) {
      result.status = 'applied_with_problems';
      result.reason = 'WordPress did not keep every value as sent: ' + fields.filter(f => !f.saved).map(f => f.field).join(', ') + '.';
    }
    if (integrity.length) {
      result.status = 'applied_with_problems';
      result.reason = (result.reason ? result.reason + ' ' : '') + 'Other values changed too: ' + integrity.map(d => d.field).join(', ') + '. Review the item in WordPress (Revisions keeps the previous version of posts and pages).';
    }

    if (liveBefore) {
      const liveAfter = await liveState(ctx, saved.link, archive, expect);
      const drift = [];
      liveAfter.forEach((page, i) => {
        const was = liveBefore[i];
        if (!was) return;
        if (was.status !== page.status) drift.push(page.url + ': HTTP ' + was.status + ' → ' + page.status);
        if ((was.canonical ?? null) !== (page.canonical ?? null)) drift.push(page.url + ': canonical ' + was.canonical + ' → ' + page.canonical);
        if (JSON.stringify(was.robots) !== JSON.stringify(page.robots)) drift.push(page.url + ': robots ' + (was.robots.join(', ') || 'none') + ' → ' + (page.robots.join(', ') || 'none'));
      });
      const failed = liveAfter.flatMap(p => p.problems.filter(x => x.severity === 'error').map(x => p.url + ': ' + x.message));
      result.live = {
        before: liveBefore.map(p => ({url: p.url, status: p.status, title: p.title, h1: p.h1, meta_description: p.meta_description, canonical: p.canonical, robots: p.robots})),
        after: liveAfter,
        unchanged_status_canonical_robots: !drift.length,
        ...(drift.length ? {drift} : {}),
      };
      if (result.status === 'applied' && !drift.length && !failed.length) result.status = 'verified';
      else if (result.status === 'applied') {
        result.status = 'applied_with_problems';
        result.reason = [...drift, ...failed].join(' ') + ' If only the new values are missing, a page cache may still serve the old page: purge it and run verify_live.';
      }
    } else if (options.verify && !isLive) {
      result.note = 'Not published, so there is no public page to verify.';
    }
    return result;
  } catch (error) {
    return {...out, status: 'failed', reason: error.message, retry: 'Run plan_seo_fixes for this URL, then apply again.'};
  }
}

module.exports = {
  // Shared helpers, exported for tests.
  pageUrl,
  matchKey,

  async check_seo_support(ctx, args) {
    const targets = [];
    if (args.post_type) {
      const {postContext} = require('./posts.js');
      const pc = await postContext(ctx, {post_type: args.post_type});
      targets.push([pc.route, 'post', pc.slug]);
    }
    if (args.taxonomy) {
      const {resolveTaxonomy} = require('./taxonomy.js');
      const tax = await resolveTaxonomy(ctx, args.taxonomy);
      targets.push([tax.route, 'term', tax.slug]);
    }
    if (!targets.length) targets.push(['/posts', 'post', 'post'], ['/pages', 'post', 'page'], ['/categories', 'term', 'category']);
    const report = [];
    for (const [route, kind, label] of targets) report.push(await routeSupport(ctx, route, kind, label));
    const installed = await siteBridgeVersion(ctx);
    const outdated = !installed || compareVersions(installed, BRIDGE_LATEST) < 0;
    const blockedAny = report.some(r => Object.values(r.fields).some(f => !f.editable));
    return ctx.result({
      bridge: {
        installed_version: installed,
        latest_version: BRIDGE_LATEST,
        ...(outdated ? {update: (installed ? 'SEO Bridge ' + installed + ' is installed; ' + BRIDGE_LATEST + ' adds ' : 'The SEO Bridge is not installed; it adds ') + 'SEO fields for categories and tags (1.2.0) and the theme Header Title (1.6.0). ' + UPDATE_STEPS} : {}),
      },
      targets: report,
      guidance: blockedAny ? 'Fields marked editable:false cannot be changed with this connection yet; the reason says what is needed. Nothing is written by this check.' : 'Every listed field can be changed. Nothing is written by this check.',
    });
  },

  async verify_live(ctx, args) {
    const byId = args.post_id !== undefined || args.term_id !== undefined;
    if (!args.url && !byId) throw new Error('Pass url, or post_id (with post_type), or taxonomy with term_id.');
    if (args.url && byId) throw new Error('Pass either url or an item ID, not both.');
    if (args.term_id !== undefined && !args.taxonomy) throw new Error('term_id needs taxonomy (for example category).');
    if (args.post_id !== undefined && args.term_id !== undefined) throw new Error('Pass post_id or term_id, not both.');
    let link;
    let archive = false;
    if (args.url) {
      const url = siteUrl(ctx, args.url);
      const paged = /\/page\/\d+\/?$/.test(url.pathname) || url.searchParams.has('paged');
      link = url.href;
      archive = !paged && /\/(category|tag|product-category|product-tag|author)\//i.test(url.pathname);
    } else {
      ({link, archive} = await targetLink(ctx, args));
      siteUrl(ctx, link);
    }
    const pages = Math.min(args.pages ?? (archive ? 2 : 1), MAX_ARCHIVE_PAGES);
    const options = {bypassCache: args.bypass_cache !== false, expect: args.expect || {}};
    const results = pages > 1 ? await checkArchive(ctx, link, pages, options) : [await checkPage(ctx, link, options)];
    const all = results.flatMap(r => r.problems);
    return ctx.result({
      checked: results.length,
      ok: !all.some(p => p.severity === 'error'),
      summary: {errors: all.filter(p => p.severity === 'error').length, warnings: all.filter(p => p.severity === 'warning').length},
      pages: results,
      note: 'Fetched without logging in, as visitors and crawlers get it' + (options.bypassCache ? ', with a cache-busting parameter (mkt_verify) so a page cache is less likely to serve an old copy' : '') + '. Scripts are not run.',
    });
  },

  async plan_seo_fixes(ctx, args) {
    if (args.rows.length > MAX_PLAN_ROWS) throw new Error('rows takes at most ' + MAX_PLAN_ROWS + ' URLs per plan.');
    // Merge rows per URL (audits list the same URL in several exports); conflicting values are not guessed.
    const groups = new Map();
    const invalid = [];
    args.rows.forEach((row, i) => {
      if (typeof row.url !== 'string' || !row.url.trim()) return invalid.push({row: i, status: 'invalid', reason: 'url is required.'});
      const unknown = Object.keys(row).filter(k => k !== 'url' && !FIELD_NAMES.includes(k) && !['source', 'note'].includes(k));
      if (unknown.length) return invalid.push({row: i, url: row.url, status: 'invalid', reason: 'Unknown column(s): ' + unknown.join(', ') + '. Use ' + FIELD_NAMES.join(', ') + '.'});
      const bad = FIELD_NAMES.filter(f => row[f] !== undefined && typeof row[f] !== 'string');
      if (bad.length) return invalid.push({row: i, url: row.url, status: 'invalid', reason: bad.join(', ') + ' must be text.'});
      let url;
      try {
        url = siteUrl(ctx, row.url, 'rows[' + i + '].url');
      } catch (error) {
        return invalid.push({row: i, url: row.url, status: 'invalid', reason: error.message});
      }
      // /page/2/ rows belong to their archive; the archive's settings apply to every page.
      const paged = /\/page\/\d+\/?$/.test(url.pathname);
      if (paged) url.pathname = url.pathname.replace(/page\/\d+\/?$/, '');
      url.searchParams.delete('paged');
      const key = matchKey(url.href);
      if (!groups.has(key)) groups.set(key, {url: url.href, rows: [], fields: {}, conflicts: {}, paginated_rows: 0});
      const g = groups.get(key);
      g.rows.push(i);
      if (paged) g.paginated_rows++;
      for (const f of FIELD_NAMES) {
        if (row[f] === undefined) continue;
        if (g.fields[f] === undefined || g.fields[f] === row[f]) g.fields[f] = row[f];
        else (g.conflicts[f] ||= new Set([g.fields[f]])).add(row[f]);
      }
    });
    const memo = {};
    const out = [...invalid];
    for (const g of groups.values()) {
      const head = {rows: g.rows, url: g.url, ...(g.rows.length > 1 ? {merged_rows: g.rows.length} : {}), ...(g.paginated_rows ? {note: g.paginated_rows + ' paginated URL(s) folded into their archive; its SEO title keeps the page variable so each page stays distinct.'} : {})};
      if (Object.keys(g.conflicts).length) {
        out.push({...head, status: 'conflict', reason: 'Different values for the same URL: ' + Object.entries(g.conflicts).map(([f, values]) => f + ' (' + [...values].map(v => '"' + v + '"').join(' / ') + ')').join('; ') + '. Keep one value per field and plan again.'});
        continue;
      }
      if (!Object.keys(g.fields).length) {
        out.push({...head, status: 'invalid', reason: 'No field to change. Give at least one of ' + FIELD_NAMES.join(', ') + '.'});
        continue;
      }
      try {
        out.push({...head, ...await planRow(ctx, {row: g.rows[0], url: g.url, fields: g.fields}, memo, args)});
      } catch (error) {
        out.push({...head, status: 'error', reason: error.message});
      }
    }
    const count = status => out.filter(r => r.status === status).length;
    const ready = out.filter(r => r.status === 'ready');
    const pilot = [ready.find(r => r.apply.post_id), ready.find(r => r.apply.term_id)].filter(Boolean).map(r => r.apply);
    const planId = sha(JSON.stringify(ready.map(r => r.apply)));
    return ctx.result({
      plan_id: planId,
      summary: {urls: groups.size, ready: ready.length, no_change: count('no_change'), blocked: count('blocked'), conflict: count('conflict'), unresolved: count('unresolved'), invalid: count('invalid'), error: count('error')},
      rows: out,
      next: ready.length
        ? 'Show this plan to the user. After approval, run apply_seo_fixes with a pilot first (pilot holds one post and one category when the plan has them), check its results, then the remaining apply objects in batches of up to ' + MAX_APPLY_ITEMS + '.'
        : 'Nothing is ready to apply.',
      pilot,
    });
  },

  async apply_seo_fixes(ctx, args) {
    if (args.items.length > MAX_APPLY_ITEMS) throw new Error('items takes at most ' + MAX_APPLY_ITEMS + ' per call; send the rest in another call.');
    args.items.forEach(checkItem);
    const started = Date.now();
    const results = [];
    for (let i = 0; i < args.items.length; i++) {
      if (Date.now() - started > APPLY_BUDGET_MS) {
        results.push({item: i, url: args.items[i].url ?? null, status: 'not_started', reason: 'Time budget for this call used up; nothing was written for this item.'});
        continue;
      }
      results.push(await applyItem(ctx, args.items[i], i, {verify: args.verify !== false}));
    }
    const count = status => results.filter(r => r.status === status).length;
    const retry = results.filter(r => ['failed', 'not_started', 'skipped'].includes(r.status)).map(r => args.items[r.item]);
    return ctx.result({
      summary: {items: results.length, verified: count('verified'), applied: count('applied'), applied_with_problems: count('applied_with_problems'), skipped: count('skipped'), blocked: count('blocked'), failed: count('failed'), not_started: count('not_started')},
      results,
      ...(retry.length ? {retry: {items: retry, how: 'not_started items can be sent again as they are. For failed or skipped items, run plan_seo_fixes for their URLs first so the expected values are current.'}} : {}),
    });
  },
};
