'use strict';
// What blocked a request, and how the website owner fixes it.
//
// When a firewall, CDN or security plugin stops a REST API request, WordPress never sees it and the answer is an
// HTML page instead of a REST API error. diagnose() recognises the product from the response headers and page,
// and returns the steps for that product. explainRestError() covers WordPress-side causes that look like a block:
// the login header removed by the server, Application Passwords turned off, or REST API answers cached by a CDN.
//
// Result: {id, product, kind, summary, steps[], reference?, rule?}. `steps` are plain text; `code` spans are
// marked with backticks. `reference` is the product's own request ID (Cloudflare Ray ID, Sucuri block ID...),
// which the owner needs to find the event in their dashboard. Never includes credentials.

// The WordPress REST API, in both URL forms (pretty permalinks and ?rest_route=), as a Cloudflare rule expression.
const REST_API_EXPRESSION = '(starts_with(http.request.uri.path, "/wp-json/") or http.request.uri.query contains "rest_route=")';
// The skip rule only matches WP Publisher's own requests, and never skips managed WAF rules: the REST API of every
// other visitor keeps all of its protection. (Matching the User-Agent alone could be imitated, which is why the
// rule only skips bot checks and rate limits, not the managed rules that stop exploits.)
const CLOUDFLARE_RULE = REST_API_EXPRESSION + ' and http.user_agent contains "WP-Publisher/"';
const MAX_SCAN = 64 * 1024;

const header = (headers, name) => {
  const value = headers?.get?.(name);
  return typeof value === 'string' ? value : value == null ? '' : String(value);
};
const clean = value => String(value).replace(/[^A-Za-z0-9_=.:-]/g, '').slice(0, 80);

const CLOUDFLARE_STEPS = [
  'Open the Cloudflare dashboard for this domain, then Security → Events. Search for the Ray ID to see which feature blocked the request.',
  'If it was Bot Fight Mode (Security → Bots): turn it off, or on a Pro plan or higher use Super Bot Fight Mode and set Verified bots to Allow.',
  'Otherwise add a rule: Security → WAF → Custom rules → Create rule. Edit expression: `' + CLOUDFLARE_RULE + '`. Action: Skip. Tick "All remaining custom rules", "All rate limiting rules", "All Super Bot Fight Mode rules" (if offered), Browser Integrity Check, Security Level, User Agent Blocking, Zone Lockdown and Hotlink Protection. Leave managed rules on. Deploy it, first in the list.',
  'The rule only matches WP Publisher\'s requests to the REST API, and every request still needs a valid Application Password, so the website stays protected.',
];

// Order matters: the first product whose test matches wins (a CDN in front of a plugin is reported first).
const PRODUCTS = [
  {
    id: 'cloudflare-challenge',
    test: r => /challenge/i.test(header(r.headers, 'cf-mitigated')) || (r.isCloudflare && /<title>\s*Just a moment\.\.\./i.test(r.body)),
    product: 'Cloudflare',
    kind: 'bot challenge',
    summary: 'Cloudflare showed a bot challenge ("Just a moment...") instead of passing the request to WordPress.',
    steps: CLOUDFLARE_STEPS,
    rule: CLOUDFLARE_RULE,
  },
  {
    id: 'cloudflare-rate-limit',
    test: r => r.isCloudflare && (r.status === 429 || /error code:?\s*1015|you are being rate limited/i.test(r.body)),
    product: 'Cloudflare',
    kind: 'rate limit',
    summary: 'Cloudflare rate limiting (error 1015) stopped the request.',
    steps: [
      'Open the Cloudflare dashboard for this domain, then Security → Events, and search for the Ray ID to find the rate limiting rule.',
      'Security → WAF → Rate limiting rules: exclude requests where `' + CLOUDFLARE_RULE + '`, or raise the limit.',
      'Then try again in a minute.',
    ],
    rule: CLOUDFLARE_RULE,
  },
  {
    id: 'cloudflare-block',
    test: r => r.isCloudflare && (/error code:?\s*10(06|07|08|09|10|12|20)\b|sorry, you have been blocked|attention required! \| cloudflare|cf-error-details/i.test(r.body)),
    product: 'Cloudflare',
    kind: 'firewall block',
    summary: 'A Cloudflare firewall rule blocked the request ("Sorry, you have been blocked" / error 1020).',
    steps: CLOUDFLARE_STEPS,
    rule: CLOUDFLARE_RULE,
  },
  {
    id: 'sucuri',
    test: r => /sucuri/i.test(header(r.headers, 'server')) || header(r.headers, 'x-sucuri-id') || header(r.headers, 'x-sucuri-block') || /sucuri website firewall/i.test(r.body),
    product: 'Sucuri Website Firewall',
    kind: 'firewall block',
    summary: 'The Sucuri Website Firewall blocked the request.',
    steps: [
      'Sign in to the Sucuri dashboard → Firewall → this website → Audit Trails, and find the block (search for the Block ID).',
      'Firewall → Access Control → Allowlist URL Paths: add `/wp-json/` (and `rest_route` if the website has plain permalinks).',
      'If WP Publisher shows fixed IP addresses on its /bot page, you can allowlist those under Access Control → Allowlist IP Addresses instead.',
    ],
    referenceHeader: 'x-sucuri-id',
  },
  {
    id: 'wordfence',
    test: r => /wordfence/i.test(r.body),
    product: 'Wordfence',
    kind: 'firewall block',
    summary: 'The Wordfence security plugin blocked the request.',
    steps: [
      'In WordPress: Wordfence → Tools → Live Traffic. Find the blocked request to /wp-json/ and the rule that blocked it.',
      'From that entry choose to allowlist it (for example "Add param to firewall allowlist"), or under Wordfence → All Options → Firewall Options add the URL to the allowlist.',
      'If WP Publisher shows fixed IP addresses on its /bot page, add them to "Allowlisted IP addresses that bypass all rules" instead.',
      'Also check Wordfence → Login Security → Settings: "Disable WordPress application passwords" must be off.',
    ],
  },
  {
    id: 'imunify360',
    test: r => /imunify360/i.test(header(r.headers, 'server')) || /imunify360|imunify-?webshield/i.test(r.body),
    product: 'Imunify360',
    kind: 'firewall block',
    summary: 'The hosting server\'s Imunify360 firewall blocked the request.',
    steps: [
      'In cPanel or Plesk open Imunify360 → Firewall (or ask your hosting provider) and look up the blocked request.',
      'Add an exception for the website\'s `/wp-json/` path, or allowlist WP Publisher\'s fixed IP addresses if it shows them on its /bot page.',
      'If you cannot change Imunify360 yourself, send your host this message: "Please allow REST API requests to /wp-json/ from the WP Publisher agent (User-Agent WP-Publisher/, signed with Web Bot Auth)."',
    ],
  },
  {
    id: 'siteground',
    test: r => /sgcaptcha/i.test(r.body) || header(r.headers, 'sg-captcha'),
    product: 'SiteGround anti-bot',
    kind: 'bot challenge',
    summary: 'SiteGround\'s anti-bot system challenged the request.',
    steps: [
      'SiteGround\'s anti-bot protection cannot be switched off from Site Tools. Contact SiteGround support and ask them to allow REST API requests to `/wp-json/` from the WP Publisher agent.',
      'If WP Publisher shows fixed IP addresses on its /bot page, give support those addresses to allowlist.',
    ],
  },
  {
    id: 'modsecurity',
    test: r => /mod_?security|modsecurity|this error was generated by mod_security/i.test(r.body) || r.status === 406,
    product: 'ModSecurity (hosting firewall)',
    kind: 'firewall block',
    summary: 'The hosting server\'s ModSecurity firewall blocked the request.',
    steps: [
      'In cPanel → ModSecurity you can switch it off for this domain to test, but it is better to keep it on and ask your host to add an exception.',
      'Send your host the time of the failed attempt and ask them to allow REST API requests to `/wp-json/` (they can find the rule ID in the ModSecurity audit log).',
    ],
  },
  {
    id: 'litespeed',
    test: r => /litespeed/i.test(header(r.headers, 'server')) && /recaptcha|lsrecaptcha|bot protection/i.test(r.body),
    product: 'LiteSpeed bot protection',
    kind: 'bot challenge',
    summary: 'The LiteSpeed web server\'s bot protection (reCAPTCHA) challenged the request.',
    steps: [
      'Ask your hosting provider to exclude `/wp-json/` from LiteSpeed\'s reCAPTCHA bot protection, or to allowlist the WP Publisher agent.',
    ],
  },
  {
    id: 'akamai',
    test: r => /akamaighost/i.test(header(r.headers, 'server')),
    product: 'Akamai',
    kind: 'firewall block',
    summary: 'Akamai blocked the request.',
    steps: [
      'In Akamai Control Center, find the request by its reference number and add an exception for `/wp-json/` in the security configuration, or ask whoever manages Akamai for this website.',
    ],
  },
  {
    id: 'aws-waf',
    test: r => header(r.headers, 'x-amz-cf-id') && /request blocked|generated by cloudfront|the request could not be satisfied/i.test(r.body),
    product: 'AWS WAF / CloudFront',
    kind: 'firewall block',
    summary: 'AWS WAF on CloudFront blocked the request.',
    steps: [
      'In the AWS console, open the web ACL attached to this CloudFront distribution and check its sampled requests for /wp-json/.',
      'Add a rule that allows `/wp-json/` (above the blocking rules), or exclude the rule that matched.',
    ],
    referenceHeader: 'x-amz-cf-id',
  },
  {
    id: 'security-plugin',
    test: r => /ninjafirewall|solid security|ithemes security|all[- ]in[- ]one (wp )?security|aiowps|shield security|patchstack|bbq firewall/i.test(r.body),
    product: 'a WordPress security plugin',
    kind: 'firewall block',
    summary: 'A WordPress security plugin blocked the request.',
    steps: [
      'Open the security plugin named on the block page (NinjaFirewall, Solid Security, All-In-One Security, Shield, Patchstack...) and look at its firewall log.',
      'Allowlist the REST API path `/wp-json/` for authenticated requests, or allowlist WP Publisher\'s fixed IP addresses if it shows them on its /bot page.',
    ],
  },
];

const PRODUCT_NAMES = {
  'security-plugin': /ninjafirewall|solid security|ithemes security|all[- ]in[- ]one (?:wp )?security|aiowps|shield security|patchstack|bbq firewall/i,
};

/**
 * Recognise what blocked a request that got an HTML (non-JSON) answer.
 * @param response {status, headers: {get(name)}, body: string}
 * @returns a diagnosis (see the top of this file); id "unknown" when nothing specific matched.
 */
function diagnose({status, headers, body = ''}) {
  const text = String(body).slice(0, MAX_SCAN);
  const isCloudflare = /cloudflare/i.test(header(headers, 'server')) || !!header(headers, 'cf-ray');
  const r = {status, headers, body: text, isCloudflare};
  const match = PRODUCTS.find(p => p.test(r));
  if (!match) {
    return {
      id: 'unknown',
      product: isCloudflare ? 'Cloudflare or a firewall behind it' : 'a firewall or security plugin',
      kind: 'block',
      summary: 'Something between WP Publisher and WordPress answered with a web page (HTTP ' + status + ') instead of passing the request on.',
      steps: [
        'Check the website\'s security plugins (Wordfence, Solid Security, All-In-One Security, NinjaFirewall...), its hosting firewall and any CDN for a blocked request to /wp-json/ at the time you tried.',
        'Allowlist the REST API path `/wp-json/` for authenticated requests, or WP Publisher\'s fixed IP addresses if it shows them on its /bot page.',
        'If you cannot find it, ask your hosting provider: "Please allow REST API requests to /wp-json/ from the WP Publisher agent (User-Agent WP-Publisher/)."',
      ],
      ...(isCloudflare && header(headers, 'cf-ray') ? {reference: 'Cloudflare Ray ID ' + clean(header(headers, 'cf-ray'))} : {}),
    };
  }
  const result = {id: match.id, product: match.product, kind: match.kind, summary: match.summary, steps: match.steps};
  if (match.id === 'security-plugin') {
    const named = (text.match(PRODUCT_NAMES['security-plugin']) || [])[0];
    if (named) result.product = named.replace(/\b\w/g, c => c.toUpperCase());
  }
  if (isCloudflare && header(headers, 'cf-ray')) result.reference = 'Cloudflare Ray ID ' + clean(header(headers, 'cf-ray'));
  else if (match.referenceHeader && header(headers, match.referenceHeader)) result.reference = match.product + ' ID ' + clean(header(headers, match.referenceHeader));
  if (match.rule) result.rule = match.rule;
  return result;
}

/**
 * WordPress REST errors (JSON) whose real cause is the server, a plugin or a CDN rather than the password.
 * @param status   HTTP status
 * @param code     WordPress error code
 * @param headers  response headers ({get})
 * @param authenticated  true when the request carried an Application Password
 * @returns a diagnosis, or null when the error needs no extra explanation
 */
function explainRestError(status, code, headers, authenticated) {
  const cached = /^hit$/i.test(header(headers, 'cf-cache-status')) || /\bhit\b/i.test(header(headers, 'x-cache'));
  if (authenticated && (code === 'rest_not_logged_in' || code === 'rest_forbidden_context' || code === 'rest_cannot_access' || code === 'rest_login_required')) {
    if (cached) {
      return {
        id: 'rest-api-cached',
        product: 'the CDN cache',
        kind: 'cached answer',
        summary: 'The answer came from a CDN cache, not from WordPress: an earlier "not logged in" answer was stored and replayed, ignoring the Application Password.',
        steps: [
          'Cloudflare: Caching → Cache Rules → Create rule. Expression: `' + REST_API_EXPRESSION + '`. Cache eligibility: Bypass cache. Deploy it last in the list, then Caching → Configuration → Purge Everything.',
          'If Cloudflare APO (Automatic Platform Optimization) is on, also check its settings; REST API answers must never be cached.',
          'Other CDNs and caching plugins: exclude `/wp-json/` from caching.',
        ],
        rule: REST_API_EXPRESSION,
        ...(header(headers, 'cf-ray') ? {reference: 'Cloudflare Ray ID ' + clean(header(headers, 'cf-ray'))} : {}),
      };
    }
    return {
      id: 'auth-header-removed',
      product: 'the web server',
      kind: 'login not received',
      summary: 'WordPress did not receive the login: the web server or a plugin removed the Authorization header before WordPress saw it.',
      steps: [
        'Apache or LiteSpeed hosting: add this line to the website\'s .htaccess file, above "# BEGIN WordPress": `SetEnvIf Authorization "(.*)" HTTP_AUTHORIZATION=$1`',
        'Check plugins that restrict the REST API to logged-in users (for example "Disable REST API", Solid Security, Perfmatters, WP Hide): allow authenticated requests or Application Passwords.',
        'Nginx with PHP-FPM passes the header by default; if you use a custom configuration, add `fastcgi_param HTTP_AUTHORIZATION $http_authorization;`.',
      ],
    };
  }
  if (code === 'application_passwords_disabled' || code === 'application_passwords_disabled_for_user') {
    return {
      id: 'application-passwords-disabled',
      product: 'WordPress',
      kind: 'Application Passwords off',
      summary: code === 'application_passwords_disabled'
        ? 'Application Passwords are turned off on this website.'
        : 'Application Passwords are turned off for this user.',
      steps: [
        'Wordfence: Login Security → Settings → untick "Disable WordPress application passwords".',
        'Other security plugins (Solid Security, All-In-One Security, Disable Application Passwords...) have a similar setting; turn Application Passwords back on.',
        'A host or theme can also turn them off with the wp_is_application_passwords_available filter; ask your host if no setting shows it.',
      ],
    };
  }
  return null;
}

/** One line for an error message: the summary, the reference and the steps, for AI clients that only see text. */
function describe(diagnosis) {
  const steps = diagnosis.steps.map((step, i) => (i + 1) + ') ' + step.replace(/`/g, '')).join(' ');
  return diagnosis.summary + (diagnosis.reference ? ' (' + diagnosis.reference + ')' : '') + ' How to fix: ' + steps;
}

module.exports = {diagnose, explainRestError, describe, CLOUDFLARE_RULE, REST_API_EXPRESSION};
