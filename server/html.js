'use strict';
// Reads the SEO-relevant parts of a public HTML page: <title>, every H1, meta description, canonical, robots
// directives. Dependency-free and tolerant of messy markup; it does not run scripts, so it reports what a crawler
// that does not render JavaScript receives.

const NAMED = {
  amp: '&', lt: '<', gt: '>', quot: '"', apos: '\'', nbsp: ' ', ndash: '–', mdash: '—', hellip: '…',
  lsquo: '‘', rsquo: '’', ldquo: '“', rdquo: '”', laquo: '«', raquo: '»', middot: '·',
  bull: '•', copy: '©', reg: '®', trade: '™', times: '×', vert: '|', verbar: '|', sol: '/',
};

/** Decode HTML entities (named ones in common use, and every numeric one). */
function decodeEntities(text) {
  return String(text ?? '').replace(/&(#x[0-9a-f]+|#\d+|[a-z][a-z0-9]*);/gi, (whole, code) => {
    if (code[0] === '#') {
      const n = code[1] === 'x' || code[1] === 'X' ? parseInt(code.slice(2), 16) : parseInt(code.slice(1), 10);
      return Number.isInteger(n) && n > 0 && n <= 0x10ffff ? String.fromCodePoint(n) : whole;
    }
    return Object.hasOwn(NAMED, code.toLowerCase()) ? NAMED[code.toLowerCase()] : whole;
  });
}

/** Visible text of an HTML fragment: tags removed, entities decoded, whitespace collapsed. */
function textOf(fragment) {
  return decodeEntities(String(fragment ?? '').replace(/<br\s*\/?>/gi, ' ').replace(/<[^>]*>/g, ' ')).replace(/\s+/g, ' ').trim();
}

/** Attributes of one start tag, names lowercased, values decoded. */
function attributes(tag) {
  const out = {};
  const body = tag.replace(/^<[a-z0-9]+/i, '').replace(/\/?>$/, '');
  for (const m of body.matchAll(/([^\s"'=<>`\/]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g)) {
    const name = m[1].toLowerCase();
    if (!Object.hasOwn(out, name)) out[name] = decodeEntities(m[2] ?? m[3] ?? m[4] ?? '');
  }
  return out;
}

/** Remove comments, scripts, styles, templates and inline SVG/MathML, whose <title> and text are not the page's. */
function stripInert(html) {
  return String(html ?? '')
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/<(script|style|template|noscript|svg|math)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, ' ');
}

/**
 * Parse a page. Returns {title, titles, h1, meta_description, descriptions, canonical, canonicals, robots,
 * og_title, lang}. Arrays hold every occurrence so duplicates can be reported.
 */
function inspectHtml(html) {
  const clean = stripInert(html);
  const headEnd = clean.search(/<\/head\s*>|<body\b/i);
  const head = headEnd > 0 ? clean.slice(0, headEnd) : clean;
  const titles = [...head.matchAll(/<title\b[^>]*>([\s\S]*?)<\/title\s*>/gi)].map(m => textOf(m[1]));
  const h1 = [...clean.matchAll(/<h1\b[^>]*>([\s\S]*?)<\/h1\s*>/gi)].map(m => textOf(m[1]));
  const metas = [...clean.matchAll(/<meta\b[^>]*>/gi)].map(m => attributes(m[0]));
  const links = [...clean.matchAll(/<link\b[^>]*>/gi)].map(m => attributes(m[0]));
  const named = name => metas.filter(a => (a.name || '').toLowerCase() === name).map(a => (a.content || '').trim());
  const descriptions = named('description');
  const canonicals = links.filter(a => (a.rel || '').toLowerCase().split(/\s+/).includes('canonical')).map(a => (a.href || '').trim());
  const robots = [...named('robots'), ...named('googlebot')].filter(Boolean);
  const og = metas.find(a => (a.property || '').toLowerCase() === 'og:title');
  const lang = /<html\b[^>]*\blang\s*=\s*["']?([a-z-]+)/i.exec(clean)?.[1] || null;
  return {
    title: titles[0] ?? null,
    titles,
    h1,
    meta_description: descriptions[0] ?? null,
    descriptions,
    canonical: canonicals[0] ?? null,
    canonicals,
    robots,
    og_title: og ? og.content : null,
    lang,
  };
}

/** Robots directives as one lowercase set, from meta tags and the X-Robots-Tag header. */
function robotsDirectives(meta, header) {
  const set = new Set();
  for (const value of [...meta, ...(header ? [header] : [])]) {
    for (const part of String(value).toLowerCase().split(',')) {
      // X-Robots-Tag may be prefixed with a user agent: "googlebot: noindex".
      const directive = part.replace(/^[a-z0-9_-]+\s*:\s*(?=[a-z])/, '').trim();
      if (directive) set.add(directive);
    }
  }
  return [...set].sort();
}

/** Text compared the way a person reads it: entities decoded, whitespace collapsed, case and dashes folded. */
function sameText(a, b) {
  const fold = text => decodeEntities(String(text ?? '')).replace(/[–—]/g, '-').replace(/[‘’]/g, '\'').replace(/[“”]/g, '"').replace(/\s+/g, ' ').trim().toLowerCase();
  return fold(a) === fold(b);
}

module.exports = {inspectHtml, robotsDirectives, decodeEntities, textOf, sameText};
