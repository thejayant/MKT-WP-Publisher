'use strict';
// Posts, pages and other post types (WooCommerce products, custom post types): listing, reading, drafts, block-safe
// edits, publishing and scheduling.

const {markdownToHtml} = require('../markdown.js');
const {outline, applyChanges} = require('../blocks.js');
const {detectBuilder, requireNotBuilder} = require('../builders.js');
const {contentChange, contentLoss, requireNoContentLoss} = require('../content.js');
const {parseDate, toGmt, pastDateGmt, plannedDateGmt, MAX_AHEAD_MS} = require('../dates.js');
const {insertsImage, resolveImages} = require('../images.js');
const {raw, paged, checkText} = require('../util.js');
const {routeBridge, requireHeading, missingSeoReason} = require('../bridge.js');

const ALL_STATUSES = 'draft,pending,future,publish,private';
const EDITABLE_STATUSES = ['draft', 'pending', 'future', 'publish', 'private'];
const MIN_SCHEDULE_AHEAD_MS = 2 * 60 * 1000;
// WordPress internals that are not content and must never be edited through this tool.
const INTERNAL_TYPES = new Set(['attachment', 'nav_menu_item', 'wp_block', 'wp_template', 'wp_template_part', 'wp_global_styles', 'wp_navigation', 'wp_font_family', 'wp_font_face', 'revision', 'customize_changeset', 'oembed_cache', 'user_request', 'wp_changeset', 'custom_css']);

const normalize = text => String(text ?? '').replace(/\s+/g, ' ').trim();

/** Built-in types need no lookups, so existing calls make exactly the same requests as before. */
function builtInType(slug) {
  if (slug === 'page') return {slug: 'page', route: '/pages', kind: 'page', isPage: true, hierarchical: true};
  if (slug === 'post') return {slug: 'post', route: '/posts', kind: 'post', isPage: false, hierarchical: false, taxonomyMap: {categories: 'categories', tags: 'tags'}};
  return null;
}

/**
 * Other post types (product, locations, …): look up the REST route, the type's own taxonomies (so "categories" means
 * product_cat on products) and the fields its schema accepts. Cached per site for the life of the server.
 */
async function resolveType(ctx, slug) {
  const key = ctx.site.site_url + '|' + slug;
  if (ctx.state.postTypes.has(key)) return ctx.state.postTypes.get(key);
  if (INTERNAL_TYPES.has(slug)) throw new Error('"' + slug + '" is a WordPress internal type and cannot be edited with this tool.');
  let type;
  try {
    type = await ctx.request('/types/' + encodeURIComponent(slug) + '?context=edit');
  } catch (error) {
    if (error.status !== 404) throw error;
    const all = await ctx.request('/types?context=edit');
    const available = Object.values(all).filter(t => t.rest_base && !INTERNAL_TYPES.has(t.slug)).map(t => t.slug);
    throw new Error('Site ' + ctx.site.site_id + ' has no post type "' + slug + '" available over the REST API. Available: ' + available.join(', ') + '.');
  }
  if (!type.rest_base) throw new Error('Post type "' + slug + '" on site ' + ctx.site.site_id + ' is not available over the REST API.');
  const route = '/' + type.rest_base;
  const taxonomies = await ctx.request('/taxonomies?type=' + encodeURIComponent(slug) + '&context=edit');
  const list = Object.values(taxonomies || {}).filter(t => t.rest_base);
  // Prefer the well-known names: WooCommerce sites can list product_brand (also hierarchical) before product_cat,
  // so "first hierarchical taxonomy" would point categories at brands.
  const pick = hierarchical => {
    const kind = list.filter(t => !!t.hierarchical === hierarchical);
    const known = hierarchical ? ['product_cat', 'category'] : ['product_tag', 'post_tag'];
    const pattern = hierarchical ? /(?:^|_)(?:cat|category|categories)$/ : /(?:^|_)tags?$/;
    const best = kind.find(t => known.includes(t.slug)) || kind.find(t => pattern.test(t.slug || '')) || kind[0];
    return best && best.rest_base;
  };
  const schema = await ctx.request(route, {method: 'OPTIONS'});
  const resolved = {
    slug,
    route,
    kind: slug,
    isPage: false,
    hierarchical: !!type.hierarchical,
    taxonomyMap: {categories: pick(true), tags: pick(false)},
    props: new Set(Object.keys(schema?.schema?.properties || {})),
  };
  ctx.state.postTypes.set(key, resolved);
  return resolved;
}

/** The theme Header Title as read through the bridge: its text, and where the theme keeps it. */
function headingSummary(heading) {
  if (!heading || heading.source === 'none') return {supported: false};
  return {supported: true, value: heading.header_title ?? '', source: heading.source, storage: heading.storage || null};
}

/**
 * The three titles a page has, side by side: the WordPress title, the SEO title (the <title> tag, when an SEO plugin
 * sets one) and the theme Header Title (often the visible H1; when empty the theme falls back, usually to a title).
 */
function headingsOf(wordpressTitle, seo, heading) {
  const header = heading && heading.source !== 'none' ? heading.header_title ?? '' : null;
  const out = {
    wordpress_title: wordpressTitle,
    seo_title: seo ? seo.title ?? '' : null,
    header_title: header,
  };
  const notes = [];
  if (!seo) notes.push('seo_title is unknown: the SEO Bridge is not installed for this item.');
  if (!heading) notes.push('header_title is unknown: reading the theme Header Title needs SEO Bridge 1.6.0 or later.');
  else if (heading.source === 'none') notes.push('The SEO Bridge found no theme Header Title setting; the visible H1 is probably the WordPress title.');
  else if (header === '') notes.push('header_title is empty, so the theme shows its fallback as the H1 (often the WordPress or SEO title). Set header_title to give the page its own H1; check the result with verify_live.');
  return notes.length ? {...out, notes} : out;
}

/** Per-call helpers that depend on the selected site and post type. */
async function postContext(ctx, args) {
  const type = builtInType(args.post_type || 'post') || await resolveType(ctx, args.post_type);
  const {isPage, route, kind} = type;
  const custom = !builtInType(type.slug);
  const preview = p => {
    if (p.status === 'publish' || !Number.isSafeInteger(p.id)) return {};
    const query = custom ? 'post_type=' + type.slug + '&p=' + p.id : (p.type === 'page' || isPage ? 'page_id' : 'p') + '=' + p.id;
    return {preview_url: ctx.site.site_url + '/?' + query + '&preview=true'};
  };
  const taxonomyFields = p => {
    if (isPage) return {parent: p.parent};
    const map = type.taxonomyMap || {};
    const out = {};
    if (map.categories && p[map.categories] !== undefined) out.categories = p[map.categories];
    if (custom && map.tags && p[map.tags] !== undefined) out.tags = p[map.tags];
    if (custom && type.hierarchical) out.parent = p.parent;
    return out;
  };
  const summarize = p => ({
    post_id: p.id,
    ...(p.type ? {post_type: p.type} : {}),
    status: p.status,
    url: p.link,
    slug: p.slug,
    title: p.title,
    author: p.author,
    featured_media: p.featured_media,
    ...taxonomyFields(p),
    ...(p.mkt_seo ? {seo: p.mkt_seo} : {}),
    ...(p.mkt_heading ? {header_title: headingSummary(p.mkt_heading)} : {}),
    ...preview(p),
  });
  return {...type, custom, preview, summarize};
}

/**
 * The SEO Bridge plugin advertises the active SEO plugin (and, from 1.1.0, its version and fields) in the endpoint
 * schema (OPTIONS), so this runs before any write that includes seo. A found bridge is cached per site and route.
 */
async function requireSeoPlugin(ctx, route, seo, what = 'posts and pages') {
  const bridge = await routeBridge(ctx, route);
  const plugin = bridge.seo_plugin;
  if (!plugin) {
    const reason = await missingSeoReason(ctx, route, what);
    throw new Error('SEO fields for ' + what + ' need the MKT Publisher SEO Bridge plugin on site ' + ctx.site.site_id + (what === 'posts and pages' ? '' : ' (version 1.2.0 or later)') + '. ' + (reason ? reason + ' ' : 'Install or update it in WordPress (Plugins > Add New > Upload), then retry. ') + 'Nothing was saved.');
  }
  if (plugin === 'none') throw new Error('Site ' + ctx.site.site_id + ' has the SEO Bridge plugin but no supported SEO plugin is active for ' + what + ' (Yoast SEO or Rank Math; All in One SEO and SEOPress need SEO Bridge 1.4.0 or later, and All in One SEO covers posts and pages only). Nothing was saved.');
  const unsupported = Object.keys(seo).filter(field => !bridge.seo_fields.has(field));
  if (unsupported.length) {
    throw new Error('The SEO Bridge plugin on site ' + ctx.site.site_id + ' (version ' + bridge.version + ') does not support ' + unsupported.join(', ') + '. Update it to version 1.1.0 or later (upload the new zip and choose Replace current with uploaded). Nothing was saved.');
  }
  return plugin;
}

function checkSeoValues(seo) {
  if (seo.canonical !== undefined && seo.canonical !== '' && !/^https?:\/\/\S+$/i.test(seo.canonical)) {
    throw new Error('seo.canonical must be a full http:// or https:// URL, or empty to remove it.');
  }
}

/** Field rules for one post type, then the WordPress body (with categories/tags mapped to the type's taxonomies). */
function mapFields(pc, args, body) {
  if (pc.isPage) {
    for (const key of ['categories', 'tags', 'excerpt']) {
      if (Object.hasOwn(args, key)) throw new Error(key + ' applies to posts only; pages do not have it.');
    }
    return;
  }
  if (!pc.custom) {
    if (Object.hasOwn(args, 'parent')) throw new Error('parent applies to pages only.');
    return;
  }
  for (const key of ['categories', 'tags']) {
    if (!Object.hasOwn(body, key)) continue;
    const field = pc.taxonomyMap[key];
    if (!field) throw new Error('Post type ' + pc.slug + ' has no ' + (key === 'categories' ? 'category-style (hierarchical)' : 'tag-style') + ' taxonomy.');
    body[field] = body[key];
    if (field !== key) delete body[key];
  }
  for (const key of ['excerpt', 'parent', 'author', 'featured_media', 'title', 'content', 'slug']) {
    if (Object.hasOwn(body, key) && !pc.props.has(key)) throw new Error(key + ' is not available for post type ' + pc.slug + '.');
  }
}

/**
 * Validate and prepare the WordPress body for create_draft/update_draft (and run the shared checks for
 * publish_post/schedule_post). Returns the body plus a function that summarises the write response.
 */
async function prepareWrite(ctx, args, pc) {
  checkText(args);
  const {site_id, post_id, post_type, confirm_title, confirm_publish, confirm_schedule, confirm_edit, confirm_unpublish, publish_at, publish_date, content_format, seo, header_title, expected_modified_gmt, changes, allow_page_builder, allow_content_loss, ...body} = args;
  mapFields(pc, args, body);
  if (content_format !== undefined && body.content === undefined) throw new Error('content_format needs content.');
  if (content_format === 'markdown') body.content = markdownToHtml(body.content);
  if (seo) {
    checkSeoValues(seo);
    await requireSeoPlugin(ctx, pc.route, seo, pc.custom ? pc.slug + ' items' : 'posts and pages');
    body.mkt_seo = seo;
  }
  if (header_title !== undefined) {
    await requireHeading(ctx, pc.route, pc.custom ? pc.slug + ' items' : 'posts and pages');
    body.mkt_heading = {header_title};
  }
  // Report SEO values from the write response; warn if WordPress did not return them.
  const written = p => {
    const out = pc.summarize(p);
    const warnings = [];
    if (seo && !p.mkt_seo) warnings.push('WordPress did not confirm the SEO fields. Check them in WordPress.');
    if (header_title !== undefined && (p.mkt_heading?.header_title ?? null) !== header_title.replace(/<[^>]*>/g, '').replace(/\s+/g, ' ').trim()) warnings.push('WordPress did not confirm the Header Title as sent. Check it with get_post.');
    return warnings.length ? {...out, warning: warnings.join(' ')} : out;
  };
  return {body, written};
}

/**
 * Read the post before a write. With expected_modified_gmt, refuse if someone changed it in WordPress since the
 * caller read it. This narrows (but cannot close) the gap between this read and the write that follows.
 */
async function readCurrent(ctx, args, pc) {
  const current = await ctx.request(pc.route + '/' + args.post_id + '?context=edit');
  if (args.expected_modified_gmt !== undefined) {
    const stamp = text => String(text ?? '').replace(/(?:\.\d+)?(?:Z|\+00:00)$/i, '');
    if (stamp(args.expected_modified_gmt) !== stamp(current.modified_gmt)) {
      throw new Error(pc.kind[0].toUpperCase() + pc.kind.slice(1) + ' ' + args.post_id + ' on site ' + ctx.site.site_id + ' changed since you read it (modified_gmt is now ' + current.modified_gmt + '). Read it again with get_post and check the changes with the user; nothing was written.');
    }
  }
  return current;
}

/** A requested slug must not belong to another post of the same type (WordPress would quietly add -2). */
async function requireFreeSlug(ctx, pc, slug, ownId) {
  const existing = await ctx.request(pc.route + '?context=edit&slug=' + encodeURIComponent(slug) + '&status=' + ALL_STATUSES);
  const other = existing.find(p => p.id !== ownId);
  if (other) throw new Error('Slug already exists on site ' + ctx.site.site_id + ' at ' + pc.kind + ' ID ' + other.id + '. ' + (ownId ? 'Choose another slug.' : 'Read or update that ' + pc.kind + ' instead.'));
}

/** Moving the date of a scheduled post publishes it at another time (or at once), so it needs schedule_post's approval. */
function requireNotScheduled(pc, current) {
  if (current.status === 'future') throw new Error('This ' + pc.kind + ' is scheduled, so changing its date changes when it goes public. Use schedule_post for another future time, or publish_post with publish_date to publish it now with a back date. Nothing was saved.');
}

/** What the caller should know about a date saved on a draft: the date itself, and that it publishes nothing. */
function plannedDate(p, date_gmt) {
  if (p.date_gmt !== undefined && p.date_gmt !== date_gmt) return {publish_date_gmt: p.date_gmt, warning: 'WordPress saved the date as ' + p.date_gmt + ' GMT instead of ' + date_gmt + ' GMT.'};
  const future = Date.parse(date_gmt + 'Z') > Date.now();
  return {publish_date_gmt: date_gmt + 'Z', next: 'Still a draft. After approval, ' + (future ? 'schedule_post with this time publishes it then.' : 'publish_post publishes it with this back date.')};
}

/** Images can be placed between blocks, but not inside a layout made of a page builder's shortcodes. */
function requireImagePlace(ctx, current, pc, args) {
  const builder = detectBuilder(current);
  if (builder && insertsImage(args.changes) && args.allow_page_builder !== true) {
    throw new Error('This ' + pc.kind + ' on site ' + ctx.site.site_id + ' is built with ' + builder.name + ', so an inserted image would land outside its layout. Add the image in ' + builder.name + ' (upload_image puts it in the media library). Pass allow_page_builder: true only if the user explicitly wants this anyway. Nothing was saved.');
  }
}

/** Shared by update_draft and edit_published_post: validate, check status and slug, write, report. */
async function updateExisting(ctx, args, {statuses, toolName, live}) {
  const pc = await postContext(ctx, args);
  const {body, written} = await prepareWrite(ctx, args, pc);
  if (args.publish_date !== undefined) body.date_gmt = await (live ? pastDateGmt : plannedDateGmt)(ctx, args.publish_date);
  if (!Object.keys(body).length) {
    throw new Error(toolName + ' needs at least one field to change (title, content, slug, excerpt, categories, tags, featured_media, author, parent, seo, header_title, publish_date).');
  }
  const current = await readCurrent(ctx, args, pc);
  if (!statuses.includes(current.status)) {
    const hint = live ? ' Use update_draft for drafts, pending and scheduled ' + pc.kind + 's.' : ' To change a published ' + pc.kind + ', use edit_published_post.';
    throw new Error(toolName + ' works on ' + statuses.join('/') + ' ' + pc.kind + 's only; this one is ' + current.status + '.' + hint);
  }
  if (live) requireTitle(ctx, args, pc, current);
  if (body.date_gmt !== undefined) requireNotScheduled(pc, current);
  if (body.content !== undefined) {
    requireNotBuilder(ctx, current, pc.kind, {wholeContent: true, allow: args.allow_page_builder === true});
    requireNoContentLoss(ctx, pc.kind, args.post_id, current.content?.raw, body.content, args.allow_content_loss === true);
  }
  if (body.slug !== undefined && body.slug !== current.slug) await requireFreeSlug(ctx, pc, body.slug, current.id);
  const saved = await ctx.request(pc.route + '/' + args.post_id, {method: 'POST', body});
  const out = written(saved);
  const warnings = [out.warning];
  if (body.date_gmt !== undefined) {
    const {warning, ...date} = live ? {published_at_gmt: body.date_gmt + 'Z'} : plannedDate(saved, body.date_gmt);
    Object.assign(out, date);
    warnings.push(warning);
  }
  if (body.slug !== undefined && out.slug !== undefined && out.slug !== body.slug) warnings.push('WordPress saved the slug as ' + out.slug + ' instead of ' + body.slug + '.');
  if (out.status !== undefined && out.status !== current.status) warnings.push('Its status changed from ' + current.status + ' to ' + out.status + '. Check the ' + pc.kind + ' in WordPress.');
  if (live && body.slug !== undefined && body.slug !== current.slug) warnings.push('The public URL changed; old links to it may break unless the site redirects them.');
  const warning = warnings.filter(Boolean).join(' ');
  return ctx.result(warning ? {...out, warning} : out);
}

function requireTitle(ctx, args, pc, current) {
  if (normalize(args.confirm_title) !== normalize(raw(current.title))) {
    throw new Error('confirm_title does not match the current title of ' + pc.kind + ' ' + args.post_id + ' on site ' + ctx.site.site_id + '. Read the ' + pc.kind + ' with get_post and confirm the right site and ' + pc.kind + ' with the user.');
  }
}

/** The stored content with block markup. Needs an account that can edit the post (context=edit). */
function rawContent(ctx, pc, post) {
  const content = post?.content?.raw;
  if (typeof content !== 'string') {
    throw new Error('WordPress did not return the stored content of ' + pc.kind + ' ' + post?.id + ' on site ' + ctx.site.site_id + '. The connected account needs permission to edit it.');
  }
  return content;
}

const sameValue = (a, b) => {
  const plain = v => (Array.isArray(v) ? [...v].sort((x, y) => x - y) : v ?? null);
  return JSON.stringify(plain(a)) === JSON.stringify(plain(b));
};

/**
 * Work out what an edit would change, without writing anything: field by field, and for content the text, media and
 * paragraphs before and after. args are those of update_draft / edit_published_post (fields) or edit_blocks (changes).
 * Shared by preview_edit and stage_edit.
 */
async function proposeEdit(ctx, args, pc) {
  const blockMode = args.changes !== undefined;
  const {body} = await prepareWrite(ctx, args, pc);
  if (blockMode && (Object.keys(body).length || args.publish_date !== undefined)) throw new Error('Pass either changes (block edits, as for edit_blocks) or fields to change (as for update_draft and edit_published_post), not both.');
  if (!blockMode && !Object.keys(body).length && args.publish_date === undefined) throw new Error('Pass the fields to change (title, content, slug, excerpt, categories, tags, featured_media, author, parent, seo, header_title, publish_date), or changes as for edit_blocks.');
  const current = await readCurrent(ctx, args, pc);
  if (!EDITABLE_STATUSES.includes(current.status)) throw new Error('Only draft, pending, scheduled, published or private ' + pc.kind + 's can be edited; this one is ' + current.status + '.');
  const live = ['publish', 'private'].includes(current.status);
  if (args.publish_date !== undefined) {
    requireNotScheduled(pc, current);
    body.date_gmt = await (live ? pastDateGmt : plannedDateGmt)(ctx, args.publish_date);
  }
  const warnings = [];

  let before;
  let after;
  let blockChanges;
  if (blockMode) {
    before = rawContent(ctx, pc, current);
    requireImagePlace(ctx, current, pc, args);
    const applied = applyChanges(before, await resolveImages(ctx, args.changes));
    if (applied.content === before) throw new Error('The changes leave the content exactly as it is.');
    ({content: after, diff: blockChanges} = applied);
  } else if (body.content !== undefined) {
    before = rawContent(ctx, pc, current);
    after = body.content;
  }

  const fields = [];
  for (const [key, value] of Object.entries(body)) {
    if (key === 'content') continue;
    if (key === 'mkt_seo') {
      for (const [field, text] of Object.entries(value)) {
        if (!sameValue(current.mkt_seo?.[field], text)) fields.push({field: 'seo.' + field, before: current.mkt_seo?.[field] ?? null, after: text});
      }
      continue;
    }
    if (key === 'mkt_heading') {
      const was = current.mkt_heading?.header_title ?? null;
      if (!sameValue(was, value.header_title)) fields.push({field: 'header_title', before: was, after: value.header_title});
      continue;
    }
    const name = key === 'date_gmt' ? 'publish_date (GMT)' : key;
    const was = ['title', 'excerpt'].includes(key) ? raw(current[key]) : current[key];
    if (!sameValue(was, value)) fields.push({field: name, before: was ?? null, after: value});
  }

  const loss = after !== undefined ? contentLoss(before, after) : null;
  if (loss) warnings.push('This change looks like content was lost (' + loss.text_chars_after + ' of ' + loss.text_chars_before + ' text characters and ' + loss.media_after + ' of ' + loss.media_before + ' media kept' + (loss.reasons.includes('empty_media') ? ', and images or embeds without a source' : '') + '). Applying it will be refused unless the user explicitly wants that (allow_content_loss: true); if not intended, send the complete content.');
  const builder = detectBuilder(current);
  if (builder && after !== undefined && (builder.storage === 'meta' || !blockMode)) {
    warnings.push('This ' + pc.kind + ' is built with ' + builder.name + '. Applying this content change will be refused unless the user explicitly wants it anyway (allow_page_builder: true); ' + (builder.storage === 'meta' ? 'it would not change the page.' : 'it would remove the builder layout. Use edit_blocks with replace_text for text changes.'));
  }
  if (live && body.slug !== undefined && body.slug !== current.slug) warnings.push('Changing the slug changes the public URL; old links may break unless the site redirects them.');
  if (!fields.length && after === undefined) warnings.push('Every value given is already the current one; applying this changes nothing.');

  const tool = blockMode ? 'edit_blocks' : live ? 'edit_published_post' : 'update_draft';
  return {
    current,
    body,
    after,
    report: {
      ...pc.summarize(current),
      title: raw(current.title),
      live,
      modified_gmt: current.modified_gmt,
      fields,
      ...(after !== undefined ? {content: {...contentChange(before, after), ...(blockChanges ? {block_changes: blockChanges} : {})}} : {}),
      ...(loss ? {content_loss: loss} : {}),
      ...(builder ? {page_builder: builder} : {}),
      ...(warnings.length ? {warning: warnings.join(' ')} : {}),
      apply_with: {
        tool,
        expected_modified_gmt: current.modified_gmt,
        note: (tool === 'update_draft' ? 'Nothing is public yet; ' : 'Changes go live immediately, so apply only after the user approves this preview; pass confirm_title (the current title) and confirm_edit, and ') + 'pass expected_modified_gmt so the change is refused if the ' + pc.kind + ' is edited in WordPress in the meantime.',
      },
    },
  };
}

module.exports = {
  postContext,

  async list_posts(ctx, args) {
    const pc = await postContext(ctx, args);
    const page = args.page || 1;
    const meta = {};
    const status = args.status === 'all' ? ALL_STATUSES : args.status || 'draft,pending';
    const posts = await ctx.request(pc.route + '?context=edit&per_page=50&page=' + page + '&status=' + status + '&orderby=modified&order=desc&search=' + encodeURIComponent(args.search || '') + '&_fields=id,type,status,link,slug,title,author,date_gmt,modified_gmt', {meta});
    const items = posts.map(p => ({
      post_id: p.id,
      ...(p.type ? {post_type: p.type} : {}),
      status: p.status,
      title: raw(p.title),
      slug: p.slug,
      url: p.link,
      author: p.author,
      date_gmt: p.date_gmt,
      modified_gmt: p.modified_gmt,
      ...pc.preview(p),
    }));
    return ctx.result(paged(items, page, meta, 50));
  },

  async get_post(ctx, args) {
    const pc = await postContext(ctx, args);
    const p = await ctx.request(pc.route + '/' + args.post_id + '?context=edit');
    if (args.full) return ctx.result(p);
    const hasExcerpt = pc.custom ? pc.props.has('excerpt') : !pc.isPage;
    const builder = detectBuilder(p);
    return ctx.result({
      ...(builder ? {page_builder: builder} : {}),
      ...pc.summarize(p),
      title: raw(p.title),
      ...(p.mkt_seo || p.mkt_heading ? {headings: headingsOf(raw(p.title), p.mkt_seo, p.mkt_heading)} : {}),
      ...(hasExcerpt ? {excerpt: raw(p.excerpt)} : {}),
      ...(!pc.isPage && !pc.custom ? {tags: p.tags} : {}),
      content: raw(p.content),
      date_gmt: p.date_gmt,
      modified_gmt: p.modified_gmt,
    });
  },

  async create_draft(ctx, args) {
    const pc = await postContext(ctx, args);
    if (pc.slug === 'product') throw new Error('Create new WooCommerce products in WordPress (Products > Add New), so price and stock are set up correctly; then edit them here with update_product, update_draft or edit_published_post.');
    const {body, written} = await prepareWrite(ctx, args, pc);
    await requireFreeSlug(ctx, pc, args.slug);
    if (args.publish_date !== undefined) body.date_gmt = await plannedDateGmt(ctx, args.publish_date);
    const saved = await ctx.request(pc.route, {method: 'POST', body: {...body, status: 'draft'}});
    const out = written(saved);
    if (body.date_gmt === undefined) return ctx.result(out);
    const date = plannedDate(saved, body.date_gmt);
    const warning = [out.warning, date.warning].filter(Boolean).join(' ');
    return ctx.result({...out, ...date, ...(warning ? {warning} : {})});
  },

  // Drafts, pending and scheduled posts. A scheduled post keeps its publish time.
  update_draft: (ctx, args) => updateExisting(ctx, args, {statuses: ['draft', 'pending', 'future'], toolName: 'update_draft', live: false}),

  // Live posts: changes are public at once, so the current title must be confirmed (like publish_post).
  edit_published_post: (ctx, args) => updateExisting(ctx, args, {statuses: ['publish', 'private'], toolName: 'edit_published_post', live: true}),

  /** Numbered outline of the blocks in a post, with each block's text or ACF fields. Read-only. */
  async list_blocks(ctx, args) {
    const pc = await postContext(ctx, args);
    const p = await ctx.request(pc.route + '/' + args.post_id + '?context=edit');
    const content = rawContent(ctx, pc, p);
    const builder = detectBuilder(p);
    return ctx.result({
      ...(builder ? {page_builder: builder} : {}),
      post_id: p.id,
      ...(p.type ? {post_type: p.type} : {}),
      status: p.status,
      title: raw(p.title),
      modified_gmt: p.modified_gmt,
      uses_blocks: content.includes('<!-- wp:'),
      ...outline(content),
    });
  },

  /** Change text inside specific blocks (or ACF block fields), keeping every other byte of the content. */
  async edit_blocks(ctx, args) {
    const pc = await postContext(ctx, args);
    checkText(args);
    const current = await readCurrent(ctx, args, pc);
    requireTitle(ctx, args, pc, current);
    if (!EDITABLE_STATUSES.includes(current.status)) throw new Error('edit_blocks works on draft, pending, scheduled, published or private ' + pc.kind + 's; this one is ' + current.status + '.');
    requireNotBuilder(ctx, current, pc.kind, {wholeContent: false, allow: args.allow_page_builder === true});
    const before = rawContent(ctx, pc, current);
    requireImagePlace(ctx, current, pc, args);
    const {content, diff, edits} = applyChanges(before, await resolveImages(ctx, args.changes));
    if (content === before) throw new Error('The changes leave the content exactly as it is. Nothing was saved.');
    requireNoContentLoss(ctx, pc.kind, args.post_id, before, content, args.allow_content_loss === true);
    const saved = await ctx.request(pc.route + '/' + args.post_id, {method: 'POST', body: {content}});
    const warnings = [];
    if (typeof saved?.content?.raw === 'string' && saved.content.raw !== content) {
      warnings.push('WordPress changed the content while saving (for example it removed HTML this account may not post). Review the ' + pc.kind + ' in WordPress.');
    }
    if (saved?.status && saved.status !== current.status) warnings.push('Its status changed from ' + current.status + ' to ' + saved.status + '.');
    return ctx.result({
      ...pc.summarize(saved),
      changes: diff,
      edits,
      live: current.status === 'publish',
      undo: 'WordPress keeps the previous version in Revisions (open the ' + pc.kind + ' in the editor > Revisions) for post types with revisions.',
      ...(warnings.length ? {warning: warnings.join(' ')} : {}),
    });
  },

  /** Show what an edit would change, field by field and paragraph by paragraph. Writes nothing. */
  async preview_edit(ctx, args) {
    const pc = await postContext(ctx, args);
    const {report} = await proposeEdit(ctx, args, pc);
    return ctx.result(report);
  },

  /**
   * Save a proposed edit of a live post as a WordPress autosave, so the user can review it in the editor before it
   * is applied. The live page does not change.
   */
  async stage_edit(ctx, args) {
    const pc = await postContext(ctx, args);
    const {current, body, after, report} = await proposeEdit(ctx, args, pc);
    if (!['publish', 'private'].includes(current.status)) {
      throw new Error('stage_edit is for published or private ' + pc.kind + 's; this one is ' + current.status + ' and nothing in it is public. Change it with update_draft and review it at its preview_url.');
    }
    const other = Object.keys(body).filter(key => !['title', 'content', 'excerpt'].includes(key));
    if (other.length) throw new Error('A WordPress autosave holds only the title, content and excerpt, not ' + other.join(', ') + '. Show those with preview_edit instead. Nothing was saved.');
    if (after !== undefined) {
      requireNotBuilder(ctx, current, pc.kind, {wholeContent: args.changes === undefined, allow: args.allow_page_builder === true});
      requireNoContentLoss(ctx, pc.kind, args.post_id, rawContent(ctx, pc, current), after, args.allow_content_loss === true);
    }
    // An autosave stores whatever it is given, so send the current values of the fields that do not change.
    const autosave = {title: body.title ?? raw(current.title), content: after ?? rawContent(ctx, pc, current)};
    const excerpt = body.excerpt ?? raw(current.excerpt);
    if (typeof excerpt === 'string') autosave.excerpt = excerpt;
    const saved = await ctx.request(pc.route + '/' + args.post_id + '/autosaves', {method: 'POST', body: autosave});
    return ctx.result({
      ...report,
      autosave_id: saved?.id,
      review: {
        editor_url: ctx.site.site_url + '/wp-admin/post.php?post=' + current.id + '&action=edit',
        steps: 'Open editor_url signed in to WordPress as the same user this website is connected with. The editor says there is an autosave more recent than the published version: choose "View the autosave" to load it, then Preview. The live page has not changed. After the user approves, apply it with ' + report.apply_with.tool + ' (or click Update in the editor). To discard it, ignore it; WordPress replaces it on the next save.',
      },
    });
  },

  async unpublish_post(ctx, args) {
    const pc = await postContext(ctx, args);
    await prepareWrite(ctx, args, pc);
    const current = await readCurrent(ctx, args, pc);
    requireTitle(ctx, args, pc, current);
    if (current.status === 'draft') return ctx.result(pc.summarize(current));
    if (!['publish', 'private', 'future', 'pending'].includes(current.status)) {
      throw new Error('unpublish_post works on published, private, scheduled or pending ' + pc.kind + 's; this one is ' + current.status + '.');
    }
    const out = pc.summarize(await ctx.request(pc.route + '/' + args.post_id, {method: 'POST', body: {status: 'draft'}}));
    const notes = [];
    if (out.status !== 'draft') notes.push('WordPress returned status ' + out.status + ', not draft. Check the ' + pc.kind + ' in WordPress.');
    if (current.status === 'future') notes.push('It keeps its future date: use schedule_post to schedule it again, or publish_post with publish_date to publish it now.');
    return ctx.result({...out, previous_status: current.status, ...(notes.length ? {warning: notes.join(' ')} : {})});
  },

  async publish_post(ctx, args) {
    const pc = await postContext(ctx, args);
    await prepareWrite(ctx, args, pc);
    const current = await readCurrent(ctx, args, pc);
    requireTitle(ctx, args, pc, current);
    if (current.status === 'publish') {
      if (args.publish_date !== undefined) throw new Error('This ' + pc.kind + ' is already published. To change its date, use edit_published_post with publish_date.');
      return ctx.result(pc.summarize(current));
    }
    if (current.status === 'future' && args.publish_date === undefined) throw new Error('This ' + pc.kind + ' is scheduled for ' + current.date_gmt + ' GMT. To publish it now instead, pass publish_date (now or a back date). Nothing was changed.');
    if (!['draft', 'pending', 'future'].includes(current.status)) throw new Error('Only draft, pending or scheduled ' + pc.kind + 's can be published with this tool.');
    // publish_date back-dates the post (or sets it to now); without it the post's own date must not be in the future.
    const date_gmt = args.publish_date !== undefined ? await pastDateGmt(ctx, args.publish_date) : undefined;
    const dateGmt = current.date_gmt;
    const when = typeof dateGmt === 'string' ? Date.parse(/(?:Z|[+-]\d\d:\d\d)$/.test(dateGmt) ? dateGmt : dateGmt + 'Z') : NaN;
    if (date_gmt === undefined && when > Date.now() + 60000) {
      throw new Error('Post ' + args.post_id + ' on site ' + ctx.site.site_id + ' has a future date (' + dateGmt + ' GMT), so WordPress would schedule it instead of publishing. Use schedule_post to schedule it for that time, or publish_post with publish_date (now or earlier) to publish it now.');
    }
    const published = pc.summarize(await ctx.request(pc.route + '/' + args.post_id, {method: 'POST', body: {status: 'publish', ...(date_gmt ? {date_gmt} : {})}}));
    const out = date_gmt ? {...published, published_at_gmt: date_gmt + 'Z'} : published;
    if (published.status === 'publish') return ctx.result(out);
    return ctx.result({...out, warning: 'WordPress returned status ' + published.status + ', not publish. Check the ' + pc.kind + ' in WordPress.'});
  },

  async schedule_post(ctx, args) {
    const pc = await postContext(ctx, args);
    await prepareWrite(ctx, args, pc);
    const current = await readCurrent(ctx, args, pc);
    requireTitle(ctx, args, pc, current);
    const when = await parseDate(ctx, args.publish_at, 'publish_at');
    if (when < Date.now() + MIN_SCHEDULE_AHEAD_MS) throw new Error('publish_at must be at least 2 minutes in the future. To publish now, use publish_post.');
    if (when > Date.now() + MAX_AHEAD_MS) throw new Error('publish_at must be within 2 years.');
    if (!['draft', 'pending', 'future'].includes(current.status)) {
      throw new Error('Only draft, pending or scheduled ' + pc.kind + 's can be scheduled with this tool (this one is ' + current.status + ').' + (current.status === 'publish' ? ' Take it back to draft with unpublish_post first.' : ''));
    }
    const date_gmt = toGmt(when);
    const scheduled = pc.summarize(await ctx.request(pc.route + '/' + args.post_id, {method: 'POST', body: {status: 'future', date_gmt}}));
    const out = {...scheduled, publish_at_gmt: date_gmt + 'Z'};
    if (scheduled.status === 'future') return ctx.result(out);
    return ctx.result({...out, warning: 'WordPress returned status ' + scheduled.status + ', not future. Check the ' + pc.kind + ' in WordPress.'});
  },

  // Shared with taxonomy.js (term SEO uses the same bridge check) and seo.js.
  requireSeoPlugin,
  headingsOf,
  headingSummary,
  readCurrent,
  requireTitle,
  checkSeoValues,
};
