'use strict';
// What the MKT Publisher SEO Bridge on a site supports, per REST route, from the route's schema (one OPTIONS request,
// cached once a bridge is found). Used before any write, so an unsupported field is refused with nothing saved.

/** The bridge release that ships with this version of the extension. */
const BRIDGE_LATEST = '1.6.0';
// Bridge version that first offered each capability.
const SINCE = {canonical: '1.1.0', terms: '1.2.0', header_title: '1.6.0'};
// Fields every bridge version supports; newer fields are listed in the bridge's schema.
const BASE_SEO_FIELDS = ['title', 'description', 'focus_keyword'];
const UPDATE_STEPS = 'Update it: download mkt-wp-publisher-seo-bridge.zip, then in WordPress go to Plugins > Add New > Upload Plugin, upload it and choose "Replace current with uploaded".';

/** Compare dotted versions: negative, zero or positive. */
function compareVersions(a, b) {
  const pa = String(a || '0').split('.').map(Number);
  const pb = String(b || '0').split('.').map(Number);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const d = (pa[i] || 0) - (pb[i] || 0);
    if (d) return d;
  }
  return 0;
}

/**
 * The bridge's capabilities on one route (/posts, /pages, /categories…):
 * {installed, version, seo_plugin, seo_fields: Set, heading: 'bunch'|'none'|null (null: bridge too old)}.
 */
async function routeBridge(ctx, route) {
  const key = 'bridge|' + ctx.site.site_url + route;
  if (ctx.state.seoPlugins.has(key)) return ctx.state.seoPlugins.get(key);
  const schema = await ctx.request(route, {method: 'OPTIONS'});
  const props = schema?.schema?.properties || {};
  const seo = props.mkt_seo?.properties;
  const heading = props.mkt_heading?.properties;
  const version = heading?.version?.enum?.[0] || seo?.version?.enum?.[0] || (seo ? '1.0.0' : null);
  const info = {
    installed: !!(seo || heading),
    version,
    seo_plugin: seo?.plugin?.enum?.[0] || null,
    seo_fields: new Set(seo ? [...BASE_SEO_FIELDS, ...Object.keys(seo).filter(f => !['plugin', 'version'].includes(f))] : []),
    heading: heading ? heading.source?.enum?.[0] || 'none' : null,
  };
  // Only a found bridge is cached, so installing or updating it mid-conversation is picked up on the next call.
  if (info.installed) ctx.state.seoPlugins.set(key, info);
  return info;
}

/** The bridge version installed on the site, read from /posts (every bridge version registers there). */
async function siteBridgeVersion(ctx) {
  try {
    return (await routeBridge(ctx, '/posts')).version;
  } catch {
    return null;
  }
}

/** Before writing a theme Header Title: the bridge on this route must be 1.6.0+ and have found the theme setting. */
async function requireHeading(ctx, route, what) {
  const bridge = await routeBridge(ctx, route);
  if (bridge.heading === null) {
    const installed = bridge.version || (route !== '/posts' ? await siteBridgeVersion(ctx) : null);
    throw new Error('Changing the theme Header Title of ' + what + ' needs MKT Publisher SEO Bridge ' + SINCE.header_title + ' or later on site ' + ctx.site.site_id + (installed ? ' (it runs ' + installed + ')' : ' (it is not installed)') + '. ' + UPDATE_STEPS + ' Nothing was saved.');
  }
  if (bridge.heading === 'none') {
    throw new Error('The SEO Bridge on site ' + ctx.site.site_id + ' found no theme Header Title setting for ' + what + '. Themes on the Bunch framework are detected once at least one item has header settings saved in WordPress; other themes can be added with the bridge\'s mkt_seo_bridge_heading_sources filter. Nothing was saved.');
  }
  return bridge;
}

/** Why SEO fields cannot be written on a route without a bridge field there, naming the installed version. */
async function missingSeoReason(ctx, route, what) {
  const installed = route !== '/posts' ? await siteBridgeVersion(ctx) : null;
  if (installed && compareVersions(installed, SINCE.terms) < 0 && what === 'categories and tags') {
    return 'Site ' + ctx.site.site_id + ' runs SEO Bridge ' + installed + ', which handles posts and pages only; SEO fields of categories and tags need ' + SINCE.terms + ' or later. ' + UPDATE_STEPS;
  }
  if (installed) return 'Site ' + ctx.site.site_id + ' runs SEO Bridge ' + installed + ', but it does not cover ' + what + '. ' + UPDATE_STEPS;
  return '';
}

// The SEO plugin's "page number" variable: empty on page 1, "Page 2 of 5" on later pages of an archive.
const PAGE_VARIABLE = {yoast: {variable: '%%page%%', sep: '%%sep%%'}, 'rank-math': {variable: '%page%', sep: '%sep%'}, seopress: {variable: '%%current_pagination%%', sep: '%%sep%%'}};

/**
 * Keep archive titles distinct on page 2, 3…: if a new SEO title for a category or tag has no page variable, add it
 * before the separator (or at the end). Returns {title, added}.
 */
function withPageVariable(title, plugin) {
  const spec = PAGE_VARIABLE[plugin];
  const text = String(title ?? '');
  if (!spec || !text.trim() || text.includes(spec.variable)) return {title: text, added: false};
  const at = text.indexOf(' ' + spec.sep);
  const next = at >= 0 ? text.slice(0, at) + ' ' + spec.variable + text.slice(at) : text.replace(/\s+$/, '') + ' ' + spec.variable;
  return {title: next, added: true, variable: spec.variable};
}

module.exports = {withPageVariable, PAGE_VARIABLE, BRIDGE_LATEST, SINCE, BASE_SEO_FIELDS, UPDATE_STEPS, compareVersions, routeBridge, siteBridgeVersion, requireHeading, missingSeoReason};
