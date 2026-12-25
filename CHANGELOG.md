# Changelog

## MKT WP Publisher 1.11.1

- **Clearer errors when a firewall blocks a website** (`server/firewall.js`, shared with WP Publisher for ChatGPT). When a request gets a block page instead of a REST API answer, the error names the product and lists the steps to fix it in that product. Recognised: Cloudflare (bot challenge, firewall block, rate limit), Sucuri, Wordfence, Imunify360, SiteGround anti-bot, ModSecurity, LiteSpeed bot protection, Akamai, AWS WAF / CloudFront, and the common security plugins. The error includes the product's own reference (for example the Cloudflare Ray ID) and, for Cloudflare, the exact WAF rule expression: it matches only WP Publisher's REST API requests (path and User-Agent) and skips bot checks, challenges and rate limits, never managed WAF rules.
- **WordPress-side causes explained.** A "not logged in" answer despite an Application Password now says why: the web server removed the Authorization header (with the `.htaccess` line that fixes it), or a CDN replayed a cached answer (Cloudflare `cf-cache-status: HIT`, with the cache rule that fixes it). `application_passwords_disabled` errors name the settings that turn Application Passwords off (Wordfence and others).
- Requests send `User-Agent: WP-Publisher/<version> (WordPress REST API client)` and `Accept: application/json`. A response is read once as text, so a block page can be recognised.

## MKT WP Publisher 1.11.0

Dates and images from links, as in WP Publisher for ChatGPT 1.8.0. No SEO Bridge update is needed.

- **Dates on drafts.** `create_draft` and `update_draft` take `publish_date`, past or future (up to 2 years). The draft stays a draft: `publish_post` keeps a back date, and a future date still needs `schedule_post`.
- **Dates in the website's timezone.** `publish_date` and `publish_at` without a timezone are read in the website's own timezone, daylight saving included. `publish_date` may be a date alone (09:00); `publish_at` still needs a time.
- **Scheduled posts can be published now with a back date** (`publish_post` with `publish_date`, after approval). `update_draft` never changes the date of a scheduled post.
- **Images from a link.** `upload_image` takes `image_url` instead of `file_name`: the address of the file, or a public Google Drive, Dropbox, GitHub or Google Images link. An image already in the site's media library is reused. A link that opens a web page, is private or blocks downloads is refused with the reason.
  - Links are downloaded without credentials, over https only, and only from public internet addresses, checked after DNS and on every redirect, so a link cannot reach this computer or its network.
- **Images into existing posts.** `edit_blocks` (also `preview_edit`, `stage_edit` and `queue_editor_changes`) takes `{insert_image: {media_id, alt_text?, caption?, size?}, after}` or `before`; every other block stays as stored.
- `upload_image` returns `block` markup as well as `html` (now with the size class the block editor saves), and can set the featured image of a scheduled post. `list_posts` returns `date_gmt`.
- 42 tools, unchanged. 193 Node tests.

## MKT WP Publisher 1.10.0 (SEO Bridge 1.6.0)

From the Storage Building Central audit, where the WordPress editor was still needed for H1s and category SEO.

- **Theme Header Title, separate from the WordPress title and the SEO title** (needs SEO Bridge 1.6.0). `get_post` and `get_term` show `headings`: `wordpress_title`, `seo_title` and `header_title` side by side, with a note when the Header Title is empty and the theme falls back to a title as the H1. `header_title` is accepted by `update_draft`, `edit_published_post`, `preview_edit`, `create_draft` and `update_term`. Only the heading inside the theme's settings array is written; breadcrumbs and every other header setting are kept. Built in for themes on the Bunch framework (`_bunch_header_settings[header_title]` on posts and pages, `_bunch_category_settings[header_title]` on categories, in term meta or the older per-term option).
- **`check_seo_support`** (new, read-only): per post type or taxonomy, which fields can be edited, and for each that cannot, the reason and the fix (for example "needs SEO Bridge 1.2.0 or later for categories and tags; the site runs 1.1.0"). `get_site_context` now reports `theme_header_title` and calls out an outdated bridge. `update_term` on a bridge older than 1.2.0 now names the installed version.
- **`verify_live`** (new, read-only): fetches a public page as visitors and crawlers get it (no credentials, cache-busting parameter, redirects followed only on the same site) and reports HTTP status, redirects, `<title>`, every H1, meta description, canonical and robots (meta and `X-Robots-Tag`). Flags missing or duplicate tags, an H1 that repeats the `<title>`, a canonical pointing elsewhere and noindex; `expect` turns new values into checks. Categories and tags also check page 2 (up to 5): distinct titles and their own canonical.
- **`plan_seo_fixes` / `apply_seo_fixes`** (new): an audit fix list (rows with `url` and `seo_title`, `meta_description`, `header_title`, `wordpress_title`). The plan merges rows per URL, reports conflicting values instead of guessing, folds `/page/N/` URLs into their archive, resolves each URL to its post, page, category, tag or custom item, and shows before/after with notes; nothing is written. Apply takes the plan's apply objects (pilot first, up to 10 per call): each URL is one change set, skipped if the item changed since the plan, then read back and compared (content hash, slug, URL, status, canonical, focus keyword and untouched fields), and verified live before and after (status, canonical and robots unchanged; new values present). Results per URL, with `retry` for failed, skipped and unstarted items.
- **Archive titles keep `%%page%%`.** A new category or tag SEO title without the SEO plugin's page variable gets it added before the separator (Yoast `%%page%%`, Rank Math `%page%`, SEOPress `%%current_pagination%%`), so page 2+ keep distinct titles. `keep_page_variable: false` saves it exactly.
- **Fix (SEO Bridge):** SEO titles and descriptions containing variables such as `%%category%%` or `%%date%%` were cut down when saved, because WordPress's `sanitize_text_field()` removes anything that looks like a percent-encoded byte (`%ca`, `%da`). Variables are now kept.
- Transport: page fetches without credentials (`fetchPage`), `redirect: 'manual'`, `text()` and a byte cap in the HTTPS transport.
- 42 tools (was 38). Tests: 180 Node tests and 37 PHP scenarios pass on Node 22.23.5 with PHP 8.3.6. Not yet run against the live Storage Building Central site (see *Acceptance test* in docs/IMPROVEMENTS.md).

## MKT WP Publisher 1.9.1

- **Clearer settings.** Every website setting has a shorter name and help text (*Website 1 · Use this website*, *· Name*, *· Website address*, *· Application Password*, *· Image folder*, *· Read only*), including how to add and remove a website and where to create the Application Password. The extension details page explains the same. Setting keys are unchanged, so saved settings carry over.
- **Icon in the server info.** `initialize` now lists the extension icon (`serverInfo.icons`, 32 and 128 px), for clients that show it; Claude Desktop keeps showing the manifest icon.

## MKT WP Publisher 1.9.0

- **Read-only websites.** New setting *Website N | Read-only* (and `"read_only": true` for JSON profiles). On such a website every tool that is not read-only is refused before any request is made. `list_sites` shows `read_only: true`. Values other than true/false are refused with a message naming the website. The flag is not counted as "website details", so it never triggers the "all sections disabled" error for JSON users.
- **Block types (no plugin needed).** New `list_block_types`, `get_block_type` and `check_blocks`, built on WordPress core's `/wp/v2/block-types`.
  - `check_blocks` reports block types the site does not have, attribute types and allowed values, and `parent` / `ancestor` / `allowed_blocks` nesting rules. It warns about attributes that are read from HTML or not registered, and about static blocks written as self-closing comments.
- **Elementor layouts** (needs SEO Bridge 1.5.0 and Elementor 3.0+). New `get_elementor_layout` (outline with element ids, types and visible text; optional widget list and full JSON) and `update_elementor_layout`.
  - Targeted changes by element id: `settings` (merge, `null` removes), `replace_text`, `remove` and `insert`. Alternatively a whole new layout (missing ids are generated), plus `page_settings` (template and others).
  - Checked before any write: title, modified date, other page builders, someone else's open editor, Elementor's own permission, `convert` for non-Elementor pages, ids, nesting, registered widgets, and post fields in page settings. The bridge checks again, then saves through Elementor.
  - The result includes `restore.elements`.
- **Changes for review in the block editor** (needs SEO Bridge 1.5.0). New `queue_editor_changes`, `list_editor_changes` and `cancel_editor_change`. A change is prepared from the saved content (block edits as in `edit_blocks`, or whole content) and shown in the block editor with Apply and Dismiss. The post is only saved when the person saves. `list_editor_changes` reports stale and saved changes.
- `validate()` accepts free-form object arguments (Elementor page settings). Existing object arguments are checked exactly as before.
- **Same features as WP Publisher for ChatGPT.** The tool code (`server/`) is now byte-for-byte the same as WP Publisher for ChatGPT's `core/`, so both offer the same tools; only `list_images` (a local folder) is Claude-only. From its 1.2.0 release this adds:
  - `get_site_context`: theme, detected plugins, SEO Bridge, post types and access, in one read-only call. Lookups an account cannot make are skipped with a note.
  - `get_brand_styles`: theme and Site Editor colours, gradients, fonts, sizes, spacing and layout widths, with how to use the preset slugs.
  - `preview_edit` (writes nothing) and `stage_edit` (saves a WordPress autosave of a live post to preview in the editor; the live page does not change).
  - **Page-builder refusal** on content changes (`update_draft`, `edit_published_post`, `edit_blocks`, `stage_edit`), exact with SEO Bridge 1.4.0's `mkt_builder`, with the explicit override `allow_page_builder`. On Elementor pages the message names the Elementor tools.
  - **Content-loss guard**: a content change that keeps less than half of the text (200+ characters) or of the images and embeds (3+), or leaves an image without a source, is refused unless `allow_content_loss`.
  - SEO fields through All in One SEO and SEOPress (with SEO Bridge 1.4.0). The "no SEO plugin" message now names them.
  - `list_block_types` and `get_block_type` take their shape from the shared code: `list_block_types` adds a `category` filter and returns `count`; `get_block_type` needs the full name (`core/heading`) and returns `how_to_write`.
- Ordinary edits send exactly the same requests as before; all earlier tests of the existing tools pass, three with updated wording or counts.
- 38 tools (was 26).
- Tests: Node tests for read-only, `check_blocks`, Elementor, the editor queue and the editor script (run against a stand-in `wp` in `node:vm`), plus WP Publisher for ChatGPT's feature tests run against this extension's dispatcher (`test/site-features.test.js`). 163 Node tests pass (1 live-site test skipped) and 32 PHP scenarios pass on Node 25.1.0 with PHP 8.5.11 and 8.1.34.
- **Live test** on mktwptest.wasmer.app (WordPress with Twenty Twenty-Five, Elementor 4.3.5 with Pro widgets, SEO Bridge 1.5.0, Yoast SEO), with directmetalstructures.com connected read-only:
  - Read-only: DMS showed `read_only: true` in `list_sites` and `access.mode: read_only` in `get_site_context`; `update_draft` there was refused with nothing sent.
  - `get_site_context`, `get_brand_styles`, `list_block_types`, `get_block_type`; `check_blocks` passed valid markup and caught an orphan Column, a wrong attribute type and an unknown block.
  - `preview_edit` showed a one-phrase change paragraph by paragraph; a shortened copy (15 of 330 characters) was flagged in the preview and refused by `update_draft`, with the draft unchanged.
  - `stage_edit` saved an autosave of published post 1; its live title and modified date stayed the same. A draft was refused.
  - Elementor: a draft page was refused without `convert`, then converted to a container with heading, text and button. A targeted `replace_text` plus an inserted divider was saved in one call. An unregistered widget, `post_status` in page settings, and `update_draft` content on the Elementor page were refused. `restore.elements` brought the earlier layout back.
  - Editor queue: a change was queued on draft 64 (queueing on the Elementor page was refused). In the block editor the notice appeared, Apply changed the paragraph, and Save draft kept it. `list_editor_changes` then reported it as applied and `saved: true`, although the editor had reformatted the content.
  - Fixed from the live test: the first Elementor save reported "stored differently" because the bridge adds `isInner` and the extension did not; the extension now sets `isInner` the same way (regression test added). `get_block_type` no longer calls blocks that keep HTML (such as Heading, now server-rendered) "usually self-closing".

## SEO Bridge 1.5.0

- New REST field `mkt_elementor` on every public post type. It is computed only for requests that ask for it (`?mkt_elementor=1`, or a write containing it).
  - Reads the layout (`_elementor_data`, older array form too), page settings, template, whether the page is built with Elementor, whether Elementor lets this account edit it, the registered widget types, and who has the page open (post lock).
  - Writes are checked first: ids, element nesting, inner sections one level deep, registered widgets, the HTML widget and text filtering for accounts without `unfiltered_html`, page settings without `post_*` fields, and known templates. The write is then saved through Elementor's `Document::save()`, so CSS, version and revisions are handled. Unknown element keys are kept as they are.
  - Refused: another page builder, someone else in the editor, trash, and pages that are not built with Elementor unless `convert` is sent.
- New editor queue (REST namespace `mkt-seo-bridge/v1`, `GET`/`POST /editor-queue/{id}` and `POST /editor-queue/{id}/{item}`).
  - Only accounts that can edit the post, and only public REST post types.
  - Limits: content up to 2 MB, at most 20 pending per post, and items expire after 14 days. Content is filtered for accounts without `unfiltered_html`. The list is stored with `wp_slash()`, so backslashes in block attributes survive.
- New block editor script `assets/editor-queue.js` (no build step). It checks the queue every 15 seconds while the tab is visible and shows each pending change with Apply and Dismiss.
  - It never applies over unsaved edits, or to a newer version of the post than the change was prepared from.
  - It loads only in the post editor, for accounts that can edit posts.
- The status page shows Elementor and editor queue status.
- PHP harness: `update_post_meta` and `wp_slash` stand-ins now handle arrays the way WordPress does. New scenarios: `elementor-read`, `elementor-write`, `elementor-refusals`, `elementor-not-active`, `editor-queue`, `editor-queue-script`.

## MKT WP Publisher 1.8.0

- New **`inspect_fields`**: lists the custom fields of a post, page, product, category or tag. That covers every Advanced Custom Fields field shown on it (type, value, sub fields, flexible content layouts, choices) and the meta keys the site lists as editable. A flat `paths` list gives the path of every value.
- New **`update_fields`**: changes custom fields by path, for example `hero_title`, `cta.label`, `faqs[1].answer` or `full_page_content[1].2_column_content_row[0].2_column_content_text`.
  - Each change is a value, a `replace_text`, a row merge, or a whole field (to add or remove rows).
  - Only the addressed value changes; the rest of the field is sent back exactly as stored.
  - The title is confirmed, and there is an optional modified-date guard.
  - Values are type-checked before sending and checked again by the bridge before saving.
  - The result includes `restore.changes`, because WordPress keeps no revisions of custom fields.
- Both need SEO Bridge 1.3.0. Older bridges get a clear "update the bridge" message, and nothing is changed.
- README: lists `create_product`, and no longer says creating products is not included.
- When WordPress refuses a parameter (`rest_invalid_param`), the error now shows WordPress's reason for each parameter, for example "mkt_test_style must be one of: light and dark". It no longer adds the unrelated "check credentials" hint. Found in the live test.
- Live test on mktwptest.wasmer.app (ACF 6.8.10 free, Bridge 1.3.0), draft page 20 with a test field group (text, WYSIWYG, multi-select, group):
  - `inspect_fields` listed all 4 fields and the group's 3 sub fields, found by ACF's location rule on that page.
  - `update_fields` set text, WYSIWYG, select and two group sub fields in one call, with the `expected_modified_gmt` guard. WordPress stored them exactly as sent.
  - `replace_text` changed one phrase in the WYSIWYG field.
  - Refused with nothing saved: a select value outside the choices, sent together with a valid change (the valid change was not saved either), and a `javascript:` URL.
  - All values were then restored from `restore.changes`.
  - Not covered live: repeaters and flexible content need ACF Pro. They are covered by the PHP harness.

## SEO Bridge 1.3.0

- New REST field `mkt_fields` on the same post types and taxonomies as `mkt_seo`.
  - Reads ACF fields through ACF's own API (`acf_get_field_groups`, `acf_get_fields`, `acf_get_value`, `update_field`), so ACF's location rules decide which fields an item has.
  - Repeaters, groups and flexible content are returned with sub fields by name and written back by field key.
- Computed only when a request asks for it (`?mkt_fields=1`, or a write containing it), so the block editor and other REST clients are not slowed down.
- Every write is checked against the field definitions before anything is saved: unknown fields and sub fields, read-only types (message, tab, clone…), wrong types, choices, media IDs that are not attachments, maximum rows, unknown layouts. If one change fails, none is saved.
- HTML from accounts without `unfiltered_html` is filtered with `wp_kses_post`.
- Non-ACF custom fields: an administrator can list meta keys under Tools → MKT SEO Bridge (form with nonce, `manage_options`), or add them with the `mkt_fields_meta_keys` filter. Only text values can be changed. WordPress internal keys (`_wp_…`, `_edit_…`) are always refused.
- Without ACF, `mkt_fields` reports `source: none`, and only listed meta keys work.
- PHP harness: 6 new scenarios (read, nested write and refusals, meta keys, terms, storage failure, admin form). All 21 scenarios pass on PHP 7.4.33, 8.1.34 and 8.5.11.

## MKT WP Publisher 1.7.2

- Fix: on WooCommerce sites that also have product brands, `categories` on a product were mapped to `product_brand`, because the tool took the first hierarchical taxonomy and WooCommerce lists brands first. It now prefers `product_cat` / `category` (and `product_tag` / `post_tag` for tags), then a `*_cat` / `*_category` / `*_tags` name, and only then the first one. Found in the draft-product test on directmetalstructures.com: an `edit_blocks` response showed `categories: []`. The product's categories themselves were unchanged.
- Live draft-product test on directmetalstructures.com (nothing published): `create_product` made draft 19810 with full dummy data (prices, SKU, 2 categories, image, 15 attributes, weight, dimensions, block description). A second product with the same SKU was refused. `update_product` changed the sale price. `edit_blocks` changed one list item in the description.

## MKT WP Publisher 1.7.1

- New `create_product`: creates a simple WooCommerce product as a **draft**. It has no status option, so it cannot publish. It takes name, slug, description, short description, regular/sale price, SKU, stock, weight, dimensions, product categories and tags, images and attributes.
  - The SKU must be unused, and the sale price must be below the regular price; both are checked before anything is created.
  - It returns a preview link, and warns if WooCommerce returns any status other than draft.
- `get_product` also shows slug, weight, dimensions, tags and the description length.
- Verified live on directmetalstructures.com: WooCommerce's `wc/v3` API accepts the Application Password (get_product on product 2745), the `product` post type resolves, and `product_cat` lists 40 categories.

## SEO Bridge 1.2.2

- Fix: the SEO field was missing on tags. WordPress's terms controller names the tags schema "tag" (not "post_tag") and looks up extra REST fields under that name, so the field is now registered as "tag". Found in the live test on mktwptest.wasmer.app.
- 1.2.1 chose taxonomies by show_ui + show_in_rest instead of public. That change is kept, but it was not the cause of the tags problem (the 1.2.1 note said it was; that was wrong).
- Live-tested on mktwptest.wasmer.app with Yoast, using extension 1.7.0 and bridge 1.2.0:
  - edit_blocks on a block page: heading, paragraph, nested column and ACF block field; an ambiguous match was refused.
  - update_term on a category: description, SEO title and meta description showed on the live archive page immediately, then were restored.
  - edit_blocks on a published page: the public page showed the new sentence immediately with the other blocks intact; the page was then unpublished (it returns 404 publicly).
  - Bridge 1.2.2 verified live: posts, pages, categories and tags all expose the SEO field.

## MKT WP Publisher 1.7.0 (with SEO Bridge 1.2.0)

Steps 1–3 of docs/SITE-EDITING-PLAN.md.

Step 1, block-safe edits:
- New `list_blocks`: a numbered outline of a post's blocks, with each block's text and ACF block fields.
- New `edit_blocks`: changes text inside one block, one ACF block field, or exact text anywhere in the content. Every other byte is kept as stored.
  - The block structure is re-checked before saving.
  - Ambiguous matches are refused.
  - It returns a before/after diff, and the previous version stays in WordPress revisions.
  - It needs the current title and `confirm_edit:true`.
- New `server/blocks.js`: a WordPress block-grammar parser and serializer that escapes block attributes the same way WordPress does.

Step 2, products and custom post types:
- `post_type` accepts any post type the site offers over the REST API (`product`, `locations`, …). The tool looks up each type once per site: its REST route, its own taxonomies (`categories`/`tags` mean `product_cat`/`product_tag` on products) and the fields its schema accepts. WordPress internal types are refused.
- New `get_product` / `update_product` (WooCommerce `wc/v3` API) for regular/sale price, SKU, stock status, short description, product categories and gallery images. Checks:
  - the product name must be confirmed;
  - the sale price must be lower than the regular price;
  - variable products are refused, since their prices are set per variation;
  - an optional `date_modified_gmt` guard.
- `create_draft` refuses new WooCommerce products. Create them in WordPress so price and stock are set up, then edit them here.
- `upload_image` with `featured_for_post_id` works for any post type.
- The HTTP client supports other REST namespaces (`wc/v3`).

Step 3, categories and tags:
- New `list_terms` / `get_term` / `update_term` for any taxonomy: name, slug, description, parent and SEO.
  - The current name must be confirmed.
  - Slug collisions are refused.
  - When SEO changes, the name is sent again, so WordPress runs a normal term save and SEO plugins refresh their cache.

SEO Bridge 1.2.0:
- The `mkt_seo` field is now on every public post type (products, custom post types) and every public taxonomy (categories, tags, product categories).
- Term SEO goes where each plugin keeps it: Yoast's `wpseo_taxonomy_meta` option (other Yoast term settings are kept), or Rank Math's term meta. It's saved before the term save, the same way post SEO is saved before the post save.
- Callbacks for a post type and a taxonomy that share a name keep to their own objects.
- 4 new harness scenarios (15 in total). All pass on PHP 7.4.33, 8.1.34 and 8.5.11.

Tools: 23 (was 16). Tool-call migration: none. `post_type` values other than post/page used to be refused; they are now looked up on the site.

## MKT WP Publisher 1.6.0 (with SEO Bridge 1.1.0)

SEO Bridge plugin, renamed **MKT Publisher SEO Bridge for Yoast & Rank Math**:
- New icon (matching the extension), plus a `readme.txt`.
- Fix: on existing posts, SEO values are saved before WordPress saves the post, so Yoast shows edited titles and descriptions on live pages right away. In 1.0.0 they appeared only after the next save, which mattered once edit_published_post was added.
- New canonical URL field (Yoast SEO and Rank Math).
- Maximum lengths, validated before anything is saved.
- Tools → MKT SEO Bridge status page (bridge version, SEO plugin, Application Passwords, fields) and a Status link on the Plugins screen.
- The REST field reports the bridge version.
- "Update URI: false", so WordPress never offers an unrelated wordpress.org plugin as an update.
- Folder name, zip name and REST field (`mkt_seo`) are unchanged, so updating keeps existing installs working.
- Conflict hardening for other plugins and custom sites:
  - One guarded class, so loading the plugin twice no longer causes a "Cannot redeclare" fatal error, which 1.0.0 did.
  - No global variables.
  - Rank Math detection without autoloading.
  - Other plugins' `rest_pre_insert` errors pass through untouched.
  - Echoed-back read-only parts and null are ignored instead of rejected.
  - Errors inside the bridge's callbacks are caught.
  - Post types that a site has removed are skipped.
- PHP test harness (`test/php/bridge-harness.php`, run by `npm test` when PHP is available, and in CI on PHP 7.4/8.1/8.3/8.4). It covers 11 scenarios plus `php -l`, and passed locally on PHP 7.4.33, 8.1.34 and 8.5.11.

Extension:
- `seo.canonical` (full http/https URL) on create_draft, update_draft and edit_published_post.
- The bridge check also reads the bridge version and fields. A field the site's bridge doesn't support (canonical on 1.0.0) is refused before anything is saved, with an "update the bridge" message. Bridge 1.0.0 keeps working for the original three fields.
- `npm run pack` zips the plugin's subfolders (the new assets/ icons).

## MKT WP Publisher 1.5.0

Editing beyond drafts, back-dating and unpublishing.

- New edit_published_post: change a published (or private) post or page: content, title, featured image, categories, tags, author, SEO title/description/focus keyword, slug, or its date (publish_date, past only). Like publish_post, it needs the post's current title (confirm_title) and confirm_edit:true, and is marked destructive so Claude Desktop asks for approval.
- New unpublish_post: move a published, private, scheduled or pending post or page back to draft. This also unschedules a scheduled post. Needs confirm_title and confirm_unpublish:true.
- update_draft now also edits scheduled (future) posts. They keep their publish time; a warning is shown if WordPress changes the status.
- publish_post accepts an optional publish_date (now or in the past) to back-date a post. It also publishes now a draft that carries a future date.
- Fix (from 1.4.0 testing): sites on Let's Encrypt's ECDSA chain (YE1 → Root YE → ISRG Root X2) failed with CERT_HAS_EXPIRED inside Claude Desktop when Windows has an expired ISRG Root X2 cross-certificate. Requests now use node:https and trust Node's bundled roots plus the Windows store. Network errors show the real cause (e.g. CERT_HAS_EXPIRED, ENOTFOUND) and the Node version. A regression test starts the real server with a failing global fetch and checks it still connects.
- Tools: 16 (was 14).

Tool-call migration: update_draft on a published post still fails, now pointing to edit_published_post.

## MKT WP Publisher 1.4.0

The rest of the docs/IMPROVEMENTS.md backlog (B9, B10, F8, F10, F13–F17, H1–H7, H9).

Behaviour:
- upload_image returns a ready-to-paste `html` figure. With `featured_for_post_id` (and `post_type` for pages) it also sets the image as that draft's featured image; the draft is checked before anything is uploaded.
- Image content is checked against the file extension before upload, and list_images flags mismatches. GIF and AVIF are now supported (AVIF needs WordPress 6.5+).
- update_draft checks a changed slug against other posts, and warns if WordPress saves a different slug.
- update_draft, publish_post and schedule_post accept `expected_modified_gmt`: if the post changed in WordPress since it was read, nothing is written.
- Reads (GET/OPTIONS) are retried up to twice on 429/502/503/504, honouring Retry-After up to 10 s. Writes are never retried.
- Uploads get a 180 s timeout; other requests keep 60 s.
- Requests are queued per site: calls to one site stay in order, while a slow upload no longer blocks other sites.
- Plain `http://` URLs are accepted for local development sites only (localhost, 127.0.0.1, *.local, *.test, *.localhost).
- Every tool declares an `outputSchema`, and successful results include `structuredContent` (MCP 2025-06-18) next to the text copy.
- New setting, Advanced | Debug log: one line per WordPress request (site, method, path, status, time) in the extension log. Never includes passwords, query text or content.

Project:
- The server is split into readable modules (server/config.js, schema.js, wp-client.js, rpc.js, tools/*.js); the tests are split by area.
- Git repository with .gitignore/.gitattributes; GitHub Actions CI (Node 18/20/22 on Linux, Windows, macOS; PHP lint).
- npm run lint, npm run pack (builds the .mcpb and the SEO Bridge zip), npm run test:live (opt-in staging test).

Tool-call migration: none. New arguments are optional. Image files whose content doesn't match their extension are now refused.

## MKT WP Publisher 1.3.0

Marketing features from docs/IMPROVEMENTS.md (F3, F6, F7, F12).

- SEO fields: create_draft and update_draft accept seo {title, description, focus_keyword} for Yoast SEO or Rank Math. This needs the new companion WordPress plugin, MKT WP Publisher SEO Bridge 1.0.0 (wordpress-plugin/), on each site. The server checks for the bridge and an active SEO plugin before writing, so nothing is saved if either is missing. get_post and post summaries include seo.
- New schedule_post: schedules a draft, pending or already scheduled post for an exact ISO 8601 time with a timezone (2 minutes to 2 years ahead). Requires confirm_title and confirm_schedule:true. Marked destructive, like publish_post.
- Pages: post_type "page" on list_posts, get_post, create_draft, update_draft, publish_post and schedule_post. Pages use /wp/v2/pages, support parent, reject categories/tags/excerpt, and get ?page_id= preview links.
- Markdown: content_format "markdown" converts content to HTML locally (headings, emphasis, links, images, nested lists, quotes, code, tables, raw HTML). Unsafe link schemes are dropped. New module server/markdown.js, still no dependencies.
- publish_post's future-date error now points to schedule_post.
- Tools: 14 (was 13).

Tool-call migration: none. All new arguments are optional; existing calls behave as before.

## MKT WP Publisher 1.2.0

Workflow features from docs/IMPROVEMENTS.md (F1, F2, F4, F5, F9, F11).

- New list_images: lists the PNG, JPG and WebP files in the selected website's blog image folder (name, type, size, modified), so filenames no longer have to be typed from memory. Reads the local folder only; follows the same folder rules as upload_image.
- New list_posts: finds posts by search text and status, newest-modified first, 50 per page. Defaults to drafts and pending posts; status "all" includes published, scheduled and private.
- New create_term: creates a category or tag. If one with the same name or slug already exists, it is returned with existing:true instead of being duplicated.
- get_post returns a compact summary by default: raw title, content and excerpt, taxonomy, dates, preview link. Pass full:true for the complete WordPress object.
- list_categories and list_tags return compact items ({id, name, slug, count}, plus parent for categories) with names decoded. Pass full:true for complete term objects.
- Draft and pending post summaries include preview_url.
- Sites with plain permalinks work: when /wp-json returns WordPress's HTML 404 page, requests are retried once via ?rest_route= and that form is kept for the site. test_connection reports rest_api_style.
- Tools: 13 (was 10).

Tool-call migration: get_post data and list_categories/list_tags items are now compact by default. Clients that need the old full objects should pass full:true.

## MKT WP Publisher 1.1.1

Fixes from the 2026-10-20 review (docs/IMPROVEMENTS.md B1–B8).

- Error pages that aren't JSON (firewall, CDN or security-plugin HTML) now report the HTTP status and a hint about what may be blocking the REST API, instead of a generic "unreadable response".
- WordPress's own error message is appended to HTTP errors (HTML stripped, at most 200 characters).
- Configuration errors name the website (by ID, or by position in the JSON list) without showing any values.
- update_draft requires at least one field to change; an empty update no longer writes.
- upload_image rejects a blank alt_text.
- The sites_json setting description now says it is for users of earlier JSON setups.
- list_authors falls back to who=authors only on 400/403 rest_* permission errors; 401s, server errors and timeouts are reported at once without a second request.
- Tool annotations: only publish_post is destructiveHint; create_draft, update_draft and upload_image are not. update_draft is idempotentHint.

Tool-call migration: update_draft calls with only site_id and post_id now fail; upload_image calls with a blank alt_text now fail.

## MKT WP Publisher 1.1.0

- Publish as different authors: new list_authors tool returns author_id, name and slug for the selected website (no emails).
- create_draft and update_draft accept an optional author (author_id). Omitted, a new draft is credited to the connected account and an update keeps the current author.
- Post summaries include author. test_connection reports edit_others_posts.
- Clear errors when the connected account cannot credit other authors (needs Editor or Administrator) or the author ID is not on that website.
- list_authors uses the capability filter for Administrator accounts and falls back to who=authors for Editor accounts.

## MKT WP Publisher 1.0.0

- New extension for the MKT team, built from Cibirix WP Publisher 1.2.2 with identical tools and behaviour.
- Display name and MCP server title: MKT WP Publisher. Extension ID and server name: mkt-wp-publisher, so it installs alongside Cibirix WP Publisher without sharing settings.
- Settings are not carried over from Cibirix WP Publisher; enter each website again.
- New icon: an ivory M and coral publishing arrow on the same deep navy rounded square (SVG plus 32, 128 and 512 PNGs).

## Earlier history (Cibirix WP Publisher)

### 1.2.2

- Treat unset settings passed through as literal ${user_config.…} placeholders as empty, so legacy JSON/single-site setups are not blocked by the website-group check.
- Answer initialize, ping, and tools/list immediately instead of queuing them behind slow tool calls; tool calls stay serialized.
- Add list_tags so tag IDs for create_draft/update_draft can be discovered.
- list_categories and list_tags return {items, page, total, total_pages, has_more} from the WordPress paging headers instead of a bare array.
- publish_post refuses drafts with a future date (WordPress would schedule them) and warns if the returned status is not publish.
- publish_post requires confirm_title, which must match the post's current title on the selected site.
- README: team rule to keep publish_post approval manual in Claude Desktop.

Tool-call migration: publish_post now needs confirm_title. list_categories data moved from an array to data.items.

### 1.2.1

- Add the Cibirix C and publishing-arrow icon in PNG sizes 32, 128, and 512.
- Register icons in the extension manifest; include editable SVG artwork.


### 1.2.0

- Add five labeled native website settings groups with enable checkboxes.
- Give each enabled group a required blog image folder and its own credentials.
- Enforce a five-site maximum, including old JSON profiles.
- Return configured folders from list_sites without credentials.
- Use stable IDs website-1 through website-5.
- Preserve old setup as an advanced migration fallback; never fall back when filled groups are all disabled.
- Test different contents under identical filenames and exclusion of other websites' files.
- Use static native field groups; no dynamic Add Website button is claimed.

### 1.1.1

- Rename the displayed extension and MCP server title to Cibirix WP Publisher.
- Add Developed by Jayant to the description and set author credit to Jayant.
- Preserve the internal extension ID and existing configuration for updates.

### 1.1.0

- Add multiple named website profiles in a sensitive extension setting.
- Add list_sites returning only IDs, labels, and canonical URLs.
- Require site_id on all website operations; never select a destination implicitly.
- Pair results with site_id and site_url; keep routing fields out of WordPress payloads.
- Retain legacy single-site configuration as the explicit default site when profiles are empty.
- Process cancellations immediately, skip cancelled queued work, and abort active HTTP requests.
- Allow featured_media:0 to clear a featured image.
- Align draft update text/slug validation and reject inherited schema properties.
- Cover response parsing with the HTTP timeout and report uncertain write outcomes.
- Separate traversal validation from optional symlink tests on Windows.
- Preserve extension identity, dependency-free runtime, HTTPS/redirect checks, draft-first flow, image folder restrictions, and explicit publishing assertion.

Tool-call migration: existing prompts/clients must supply site_id. Site-specific responses now use {site_id, site_url, data}; list_sites uses {sites:[...]}. This is configuration compatibility, not unchanged tool-call compatibility.

Remaining boundaries: caller-supplied publication confirmation relies on the host/user approval flow; draft status and revision checks are not atomic with external editors; duplicate prevention is not durable idempotency; cancellation cannot undo an already committed write. No scheduling, SEO-plugin metadata, or custom post types were added.
