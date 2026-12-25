# MKT WP Publisher 1.11.1 — User Guide

Developed by Jayant.

Configure up to five WordPress websites using ordinary extension fields. Each website has its own credentials and local blog image folder. No JSON is needed for new setups.

## Install and configure

Install mkt-wp-publisher-1.11.1.mcpb through Claude Desktop's extension installer. Its internal extension ID is mkt-wp-publisher, separate from Cibirix WP Publisher (local-wordpress-publisher), so both can be installed side by side with their own settings. Host-specific installation and settings appearance have not been tested here.

Open the extension settings and fill the labeled Website 1 group:

| Setting | What to enter |
| --- | --- |
| Website 1 · Use this website | Turn this on to use the website |
| Website 1 · Name | A friendly name, for example MKT Blog |
| Website 1 · Website address | Canonical HTTPS WordPress installation URL, such as https://example.com |
| Website 1 · WordPress username | The WordPress account for this website |
| Website 1 · Application Password | An Application Password generated on this website (Users → Profile → Application Passwords) |
| Website 1 · Image folder | Pick the local folder containing this website's blog images |
| Website 1 · Read only | Optional. Turn on for a website you only audit: only reading tools work on it (see [Read-only websites](#read-only-websites)) |

**Add a website:** fill the next free group (Website 2, 3, 4 or 5), turn on **Use this website**, Save, and restart the extension.

**Remove a website:** turn off **Use this website** and Save; Claude no longer sees it, and its details stay saved in case you want it back. To delete the details as well, also clear its fields (name, address, username, Application Password) before you Save. Then restart the extension. Revoking the Application Password in WordPress cuts off access immediately in any case.

The names changed in 1.9.1 (for example *Enable website 1* is now *Website 1 · Use this website*); the settings themselves are the same, so nothing needs to be entered again.

These are labeled field groups in the native settings, not custom collapsible panels. All five groups may be visible. The documented MCPB settings format supports fields, checkboxes, and folder pickers; it does not provide a dynamic Add Website button or conditional section rendering. The host controls their presentation. [MCPB settings specification](https://github.com/modelcontextprotocol/mcpb/blob/main/MANIFEST.md).

Reload/restart the extension after saving settings. Verify version 1.11.1 and 42 tools, including list_sites, list_images, list_posts and schedule_post. Enter real passwords only in sensitive extension settings, not in chat or shared files.

## Separate blog image folders

Blog image folder means the local directory containing images to upload, not your public blog URL or permalink settings. For example:

```text
Website 1 -> C:\BlogImages\MKT
Website 2 -> C:\BlogImages\ClientTwo
Website 3 -> C:\BlogImages\ClientThree
```

Create the directories first, then select each one using its website's folder picker. Every enabled website group requires its own folder setting. Uploads use that selected website's directory and do not fall back to the old shared folder. The same filename can refer to different images in different folders. If you intentionally select the same directory for two sites, they share those files; choose different directories for separate collections.

Use filenames only, such as garage.png. Subdirectories, traversal, and external file symlinks are rejected. PNG, JPEG, WebP, GIF and AVIF are supported up to 20 MiB (AVIF needs WordPress 6.5 or later). The file content must match its extension, so a JPEG renamed to .png is refused; list_images flags such files. Uploading returns a ready-to-paste html figure for the article, and featured_for_post_id sets the image as a draft's featured image in the same step:

> Upload hero.png from website-1's image folder with alt text "Team at the spring launch" and make it the featured image of draft POST_ID. Do not publish.

## Publishing as different authors

Each website connects with one WordPress account, but each post can be credited to a different person on that website.

1. Ask Claude to list the authors on the website. list_authors returns each person's author_id, name and slug (never email addresses).
2. When creating or updating a draft, name the author. Claude passes their author_id as author.
3. Leave the author out and a new draft is credited to the connected account; an updated draft keeps its current author.

Example prompts:

> List the authors on website-1.

> On website-1, create a draft titled Spring Campaign Recap, slug spring-campaign-recap, content <p>Draft text.</p>, with Priya Sharma as the author. Do not publish.

> Change the author of draft POST_ID on website-1 to Rahul Mehta. Do not publish.

Requirements:

- To credit a post to someone else, the website must be connected with an **Editor or Administrator** account. Author and Contributor accounts can only post as themselves; WordPress refuses the request and nothing is created. test_connection shows edit_others_posts: true when the account is allowed.
- The person must already be a user on that website with permission to write posts. Author IDs belong to one website; look them up separately for each site.
- One author per post, as in standard WordPress. Co-author plugins are not supported.

## SEO fields (Yoast SEO / Rank Math)

Claude can set a post's or page's **SEO title**, **meta description**, **focus keyword** and **canonical URL**. Neither Yoast SEO nor Rank Math lets other tools change these over the REST API, so each site needs the small companion plugin **MKT Publisher SEO Bridge for Yoast & Rank Math** (bridge version 1.1.0).

Install it once per website, or update it:

1. In WordPress admin, go to **Plugins → Add New → Upload Plugin**.
2. Upload `mkt-wp-publisher-seo-bridge.zip` and click **Install Now**. It's built next to the `.mcpb` file; the source is in `wordpress-plugin/`. When updating from 1.0.0, WordPress asks whether to replace the installed version: choose **Replace current with uploaded**.
3. Click **Activate** (new installs only), and make sure Yoast SEO or Rank Math is active. If both are, Yoast is used.
4. Open **Tools → MKT SEO Bridge**, or the **Status** link under the plugin on the Plugins screen. It shows the icon, the bridge version, the detected SEO plugin, whether Application Passwords are allowed, and which fields the extension can update.

The bridge has no settings. It only lets accounts that can edit a post change that post's SEO fields. Values have maximum lengths (title 300, description 1,000, focus keyword 200, canonical 2,048 characters), and canonical URLs must be `http://` or `https://` links. If the bridge or an SEO plugin is missing, or the bridge is too old for a field (canonical needs 1.1.0), Claude gets a clear error and **nothing is saved**.

On a published post, edited SEO values show up on the live page right away. The bridge saves them just before WordPress saves the post, so Yoast rebuilds its page data with the new values. Bridge 1.0.0 only showed them after the next save.

Example prompts:

> On website-1, update draft POST_ID with SEO title "Spring Campaign Recap | MKT", meta description "What we learned from our spring campaign." and focus keyword "spring campaign". Do not publish.

> Show me the SEO fields of draft POST_ID on website-1.

Yoast refreshes its page data when the post is next saved. Publishing (now or on schedule) is such a save, so live pages always show the new values.

## Scheduling

schedule_post sets a draft to publish automatically at a set time. A time without a timezone is the **website's own time** (Settings → General in WordPress). You can also name a city or country, and Claude adds its timezone. For example, 2 November 2026 09:00 India time is sent as `2026-11-02T09:00:00+05:30`. The time must be between 2 minutes and 2 years ahead.

> Schedule draft POST_ID titled "Spring Campaign Recap" on website-1 for 2 November 2026 at 09:00 India time. I approve.

Like publishing, scheduling needs the exact title and your approval. Once scheduled, WordPress publishes the post at that time **without asking again**. Calling schedule_post again moves the time.

You can still edit a scheduled post with update_draft (text, images, SEO fields, categories); it keeps its publish time. To cancel the schedule, use unpublish_post, which turns it back into a draft:

> On website-1, change the featured image of scheduled post POST_ID to launch-v2.png. Keep its schedule.

> Unschedule post POST_ID titled "Spring Campaign Recap" on website-1 and keep it as a draft. I approve.

## Back-dating

To publish a post with an earlier date (for example, moving an old article over), give publish_post a past date. Without a timezone it is the website's own time; a date without a time means 09:00:

> Publish draft POST_ID titled "Our 2024 Results" on website-1 with the date 15 March 2025, 10:00 India time. I approve publication.

The date must be now or in the past; for a future time, use scheduling. A draft that already carries a future date can be published right now the same way, by giving the current time.

A draft can also hold its date until you publish it, and it stays a draft:

> Set the date of draft POST_ID on website-1 to 11 December, 10:00. Do not publish.

A past date is kept when you publish. A future date still needs scheduling. To publish a **scheduled** post now with an earlier date, ask for that and approve it.

## Images from links

Besides files in the image folder, Claude can upload an image from a link that anyone can open, including Google Drive, Dropbox and GitHub share links, and place it in an existing post:

> On website-1, add this image after the second section of draft POST_ID: https://example.com/photo.jpg. Alt text: "Red metal barn".

The rest of the post stays exactly as it is. An image already in that website's media library is reused. If a link opens a web page, is private or blocks downloads, nothing is uploaded and Claude tells you why; save the image to the image folder instead. Use only images you have the right to publish.

## Editing published posts

edit_published_post changes a post that is already live: content, title, featured image, categories, tags, author, SEO title, meta description and focus keyword, slug, or its date. Changes are visible immediately, so it needs your approval and the post's **current** title (Claude reads it first with get_post):

> On website-1, for the published post POST_ID titled "Spring Campaign Recap": set the meta title to "Spring Recap 2026 | MKT", the meta description to "Highlights and numbers from our spring campaign.", and use hero-v2.png from the image folder as the featured image. I approve editing the live post.

To swap an image, Claude uploads the new file with upload_image and then points the post at it. Changing the slug changes the post's public address, so old links may break unless your site redirects them. Claude warns you when that happens.

To take a live post offline, use unpublish_post. It becomes a draft again, which you can edit and publish later:

> Unpublish post POST_ID titled "Spring Campaign Recap" on website-1. I approve.

## Pages

Add "page" to a request to work with WordPress pages instead of posts:

> On website-1, create a draft page titled "About Us", slug about-us, under parent page 12. Do not publish.

> List the draft pages on website-1.

Pages don't have categories, tags or an excerpt, but they can have a parent page. Keep each page ID together with its site, and with the fact that it is a page.

## Writing in Markdown

Claude can send content as Markdown and the extension converts it to HTML first. Ask for it ("create the draft from this Markdown") or let Claude choose. Supported: headings, bold/italic/strikethrough, links, images, lists (including nested), quotes, code, tables and plain HTML blocks.

In the block editor the result shows as a single Classic block. Click **Convert to blocks** if you want to edit it block by block.

## Editing block-built pages safely

Pages built with the block editor (headings, columns, ACF blocks) must not be replaced wholesale, or their layout is lost. Ask Claude to change specific text, and it will use list_blocks and edit_blocks:

> On website-1, in the Florida page (ID 1941), change "all 67 Florida counties" to "every county in Florida". Show me the change first. I approve editing the live page.

Claude reads the page's blocks, changes only that text, checks the block structure is unchanged, and shows a before/after diff. Text inside ACF blocks (for example an FAQ question) is changed by field name. If the text appears more than once, Claude asks which occurrence you mean. To undo, open the page in WordPress, then **Revisions**.

## Products and other post types

The post tools also work for WooCommerce products and custom post types (for example `locations`). Name the type in your request:

> On website-1, show product 9329 and its price.

> Set the sale price of product 9329 ("26x35x10 Triple Wide Carport") to 8995. I approve this store change.

> Update the SEO title of product 9329 to "Triple Wide Carport 26x35 | AMB". I approve editing the live product.

Prices, SKU, stock, short description, product categories and gallery go through WooCommerce (update_product). The long description, title, slug and SEO go through the normal post tools with post type `product`. The connected account needs the Shop Manager or Administrator role. New products are created in WordPress itself, so price and stock are set up properly.

## Categories, tags and product categories

> List the product categories on website-1.

> Change the description of product category "Metal Carports" to "…" and its SEO title to "Metal Carports for Sale | AMB". I approve.

Claude confirms the category's current name before saving. Category SEO needs SEO Bridge 1.2.0 or later on the site. With Yoast, only the SEO title, description, focus keyword and canonical are changed; the category's other Yoast settings stay as they are.

## Custom fields (ACF)

On many sites the visible text of state, city, pricing and financing pages is not in the page content but in Advanced Custom Fields (ACF). Products and categories can have extra fields too. These need **SEO Bridge 1.3.0** or later on the site.

> On website-3, show the custom fields of the Virginia page (ID 2549).

> In the Virginia page, second section, change "built tough" to "built for snow". I approve editing the live page.

Claude lists the fields with inspect_fields, then changes only the addressed value with update_fields. That can be one sub field in one row of a repeater or flexible content field. Every other row, image and layout stays exactly as it was. Before anything is saved:
- the page title is confirmed;
- each value is checked against the field's settings (type, choices, media library IDs, maximum rows);
- unknown fields and read-only types (messages, tabs) are refused.

WordPress keeps no revisions of custom fields, so every result includes the previous values (`restore`). Ask Claude to "undo that change" and it writes them back.

Custom fields that are not made with ACF can be opened too. In WordPress go to **Tools → MKT SEO Bridge**, list the meta keys under *Editable meta keys*, and save. Only text values can be changed, and WordPress's own internal keys (`_wp_…`, `_edit_…`) are never editable.

## Read-only websites

For a website you only audit, open the extension settings and turn on **Website N | Read-only**, then restart the extension. On that website only the reading tools work: listing, reading, `test_connection`, `list_blocks`, `inspect_fields`, `get_elementor_layout`, `check_blocks`, and so on. Every tool that could change something (drafts, uploads, publishing, fields, Elementor, queued editor changes) is refused before anything is sent to WordPress. `list_sites` shows `read_only: true` for it. Other websites are not affected.

With the advanced JSON setup, add `"read_only": true` to that site's entry.

This is a safety net in the extension, not a WordPress permission. For a hard guarantee, also connect the website with an account that cannot edit (for example a Contributor or a custom read-only role).

## Getting to know a website

On a website Claude has not worked on in this chat, it can read its setup first:

> On website-2, what theme and plugins does it use, and what can this connection do?

> Use website-2's brand colours and fonts for the new landing page.

- `get_site_context` shows the theme, the plugins it detects (SEO plugin, WooCommerce, custom fields, page builders, multilingual, forms, caching), the SEO Bridge version, the post types, and what the connected account may do. Plugins are read from the plugin list for Administrator accounts and from the REST API otherwise, so an Editor account may see fewer.
- `get_brand_styles` shows the theme's colour palette, gradients, fonts, font sizes and spacing, including changes saved in the Site Editor, so new content uses the site's own presets.

## Previewing a change before it is applied

> Show me exactly what would change on the live About page if you shorten the intro.

- `preview_edit` shows every field before and after, the paragraphs removed and added, and any warning. It writes nothing.
- `stage_edit` saves the change as a WordPress **autosave** of a published page. Open the page in the WordPress editor to preview it; the live page does not change until you approve and Claude applies it.

## Safety checks on content changes

Two checks stop changes that would quietly damage a page. Nothing is written when either one refuses:

- **Page builders.** A page built with Elementor, Bricks, Beaver Builder, Breakdance or Oxygen keeps its layout in the builder's own data, so changing its content would not change the page. On WPBakery, Divi and Avada pages, replacing the whole content would remove the layout; text changes with `edit_blocks` still work. Titles, SEO fields, images and categories can always be changed. For Elementor pages, use the [Elementor tools](#elementor-pages).
- **Content loss.** A change that keeps less than half of a post's text, or of its images and embeds, is refused. This usually means a shortened copy was sent by mistake.

If you really want the change anyway, say so, and Claude repeats it with `allow_page_builder` or `allow_content_loss`.

## Blocks the website has

Before Claude writes block markup for a page, it can check which blocks the website actually has. That includes WordPress core blocks, the theme's blocks and plugin blocks such as ACF or WooCommerce blocks. Nothing needs installing for this.

> On website-2, which ACF blocks are there, and what fields does the FAQ block take?

> Check this content against website-2's blocks before saving it.

- `list_block_types` lists them (filter by `namespace` such as `acf`, by `category`, or search).
- `get_block_type` shows one block's settings, allowed values, and where it may be placed (for example a Column only inside Columns). Give the full name, such as `core/heading` or `acf/faq`.
- `check_blocks` checks content before it is saved. It reports blocks the website does not have, wrong setting types and values, and blocks in the wrong place. It cannot check that a static block's HTML is exactly what the block would save; the editor reports that when the page is opened.

## Elementor pages

Pages built with Elementor keep their layout in Elementor's own data, not in the page content, so the normal post tools cannot change them. With **SEO Bridge 1.5.0** or later and **Elementor 3.0** or later on the site:

> On website-1, show me the Elementor layout of the Florida page (ID 1941).

> Change the main heading to "Steel Buildings Florida" and remove the second button. I approve editing the live page.

> Design a landing page in Elementor for draft 2210: a hero with a heading, text and a "Get a quote" button, then three feature columns. Use the full-width Elementor Canvas template.

How it works:
- `get_elementor_layout` shows every section, column, container and widget with its id and visible text. With `widgets: true` it also lists the widgets the site has (Elementor, Elementor Pro and add-ons).
- `update_elementor_layout` changes one widget's settings, replaces text inside one widget, adds or removes elements, or replaces the whole layout. It can also change the page's Elementor settings, such as the template (`elementor_canvas`, `elementor_header_footer`, or a theme page template).
- Before anything is saved, the extension and the bridge both check the layout. They refuse widgets the site does not have (Elementor would silently drop them), elements nested in a way Elementor does not allow, and duplicate ids. Changes to the page's title or status through page settings are refused too; those keep going through the post tools and their approvals.
- The page title is confirmed. Saving goes through Elementor itself, so it regenerates its CSS and keeps a revision.
- Every result includes the previous layout (`restore`), and Elementor's **History → Revisions** works as usual.

Safety rules:
- A page that is not built with Elementor yet is converted only when you agree. Claude then sends `convert: true`, and the page's current content is replaced by the layout. Build new Elementor pages from a fresh draft.
- A page built with another builder (Divi, Bricks, WPBakery…) is refused.
- If **someone else** has the page open in an editor, the change is refused until they close it. WordPress cannot tell when the **same account** the extension uses has the page open in Elementor. Close Elementor before asking Claude to change that page; otherwise saving in Elementor afterwards overwrites Claude's change.
- Accounts without the "unfiltered HTML" capability get their text filtered like post content and cannot add the HTML widget.

## Changes for review in the block editor

When someone is working on a page in the WordPress block editor, or wants to see a change before it is saved, Claude can prepare the change instead of saving it. Needs **SEO Bridge 1.5.0** or later.

> On website-1, prepare the county wording change on the Florida page (ID 1941) for me to review in the editor.

1. `queue_editor_changes` prepares the change (block edits exactly like `edit_blocks`, or a whole new content) from the saved version of the page. The page itself is not changed.
2. Open the page in the block editor (`edit_url` in the result), or keep it open. Within about 15 seconds a notice appears: *Claude prepared "…" for this page*, with **Apply** and **Dismiss**.
3. **Apply** puts the change into the editor. Nothing is saved yet: review it, then click **Save** or **Update** to keep it, or **Undo** to take it out.
4. `list_editor_changes` shows each change as pending, applied or dismissed, and whether an applied change has been saved. `cancel_editor_change` withdraws a pending one.

The editor never applies a change over your own unsaved edits (save or undo them first), or to a newer version of the page than the change was prepared from (ask Claude to prepare it again). Changes expire after 14 days, and at most 20 can wait per page. Pages built with Elementor or another page builder are not edited in the block editor, so changes cannot be queued for them; use the Elementor tools instead. Sites using the Classic Editor plugin do not show the notice.

## SEO audit fixes: titles, H1s and descriptions

Many themes show their own **Header Title** as the visible H1 instead of the WordPress title. When it is empty, the theme falls back to a title, so the H1 can repeat the `<title>` tag even after the SEO title is changed. WP Publisher keeps the three apart:

| Field | What it is | Where it shows |
| --- | --- | --- |
| `wordpress_title` (`title`, or `name` for categories) | The title in WordPress | Admin lists, menus, often the H1 fallback |
| `seo_title` (`seo.title`) | The SEO plugin's title | The `<title>` tag and search results |
| `header_title` | The theme's own page heading | The visible H1 on themes that have it |

`get_post` and `get_term` show all three under `headings`. `header_title` can be changed with `update_draft`, `edit_published_post`, `preview_edit` and `update_term`; only the heading is changed, and the theme's other header settings (breadcrumbs, banner image…) stay as they are. It needs **SEO Bridge 1.6.0** and a theme the bridge recognises (themes on the Bunch framework, which keep `_bunch_header_settings[header_title]` on posts and pages and `_bunch_category_settings[header_title]` on categories, are detected automatically once one item has header settings saved).

**Before you start**, ask which fields can be edited:

> On website-1, check which SEO fields WP Publisher can edit on posts, pages and categories.

`check_seo_support` answers per field, and when a field is not editable it says why (for example "needs SEO Bridge 1.2.0 for categories; the site runs 1.1.0") and how to update.

**Check what visitors and crawlers receive** with `verify_live`: HTTP status and redirects, `<title>`, every H1, meta description, canonical and robots. Categories also check page 2 (its own title and canonical). It fetches without logging in, with a cache-busting parameter.

> On website-1, verify the live page of category 12, including page 2.

**Fix a whole audit list** in two steps:

1. `plan_seo_fixes` takes the rows (one per URL: `url` and any of `seo_title`, `meta_description`, `header_title`, `wordpress_title`). Rows for the same URL are merged, `/page/2/` URLs are folded into their category, and each URL is matched to its post, page or category. Nothing is written. The plan shows before and after per field, notes (lengths, an H1 that would repeat the SEO title) and which rows are blocked and why.
2. After you approve the plan, `apply_seo_fixes` applies it, starting with the plan's **pilot** (one post and one category). Each URL is one change set: it is skipped if the item changed since the plan, written, read back, compared with its state before (content, slug, URL, status and canonical must not change), and checked on the live page before and after. Failed and skipped rows are listed under `retry`.

Category SEO titles keep Yoast's `%%page%%` (Rank Math `%page%`) so page 2 and later pages get their own titles; pass `keep_page_variable: false` to save a title exactly as given.

## Website IDs and prompts

Website groups have stable IDs independent of their friendly names: website-1, website-2, website-3, website-4, and website-5.

Start with:

> Use MKT WP Publisher to list my enabled websites and their blog image folders. Do not create or publish anything.

Then:

> Test website-1 and website-2. Show their destination URLs and reported capabilities. Do not publish anything.

See which images are available:

> List the images in website-2's blog image folder.

Find an existing draft:

> Find my drafts on website-2 that mention "garage".

Create a tag if it is missing:

> On website-2, create the tag "Home Automation" if it doesn't exist and give me its ID.

Upload:

> Upload garage.png from website-2's blog image folder to website-2 with alt text describing the garage. Return site_id, media_id, and image URL.

Create a draft:

> On website-2, create a draft titled Automation Connection Test, slug automation-connection-test, content <p>This is a test draft.</p>. Do not publish. Return its site ID and post ID.

Attach an image:

> Update draft POST_ID on website-2 with featured_media MEDIA_ID returned for website-2. Do not publish.

Review the draft in WordPress (draft summaries include a preview_url; open it while logged in), then:

> Publish the reviewed draft POST_ID titled "Automation Connection Test" on website-2. I approve publication on that website.

publish_post requires the post's current title as confirm_title. If the title does not match what is on that website, nothing is published.

Keep post, category, tag, and media IDs paired with their site_id. Identical numeric IDs can refer to unrelated objects on different sites. If you reconfigure a group to point at a different website, discard its old IDs and rediscover resources for the new destination.

## Upgrade from earlier versions

Previous JSON and single-site settings remain under Advanced / previous setup. To move to simple fields, enter each old site's URL, username, password, and folder into a Website 1-5 group and enable it. Old settings are not copied automatically.

Configuration precedence:

1. Enabled groups replace the previous configuration entirely. Disabled groups are ignored, including incomplete ones.
2. If groups contain details but all are disabled, the server stops with an explicit error instead of routing to an older website.
3. If all groups are empty and disabled, previous JSON profiles are used, if populated. The five-site maximum also applies here. Old custom IDs are preserved. Advanced profiles can add image_folder per site; old profiles without it retain the previous shared-folder fallback for migration.
4. Otherwise complete previous single-site settings appear as site_id default.

New groups always require their own folder. To return to old settings after disabling all filled groups, clear the groups first. Keep previous bundles for rollback.

From 1.9.0, Elementor pages and changes for review in the block editor need SEO Bridge 1.5.0 on the site: upload the new mkt-wp-publisher-seo-bridge.zip under Plugins > Add New > Upload Plugin and choose Replace current with uploaded. Everything else keeps working with older bridges; the new tools say clearly when a site needs the update.

## Tools and responses

list_sites makes no network requests and returns enabled sites' IDs, names, URLs, and configured folders, plus max_sites:5. It never returns credentials. Every other tool requires site_id: test_connection, list_authors, list_categories, list_tags, list_images, list_posts, get_post, upload_image, create_term, create_draft, update_draft, edit_published_post, publish_post, unpublish_post, and schedule_post. list_images reads only the local folder.

Website responses use {site_id, site_url, data}. get_post returns a compact post (raw title, content, excerpt, taxonomy, dates, preview_url); pass full:true for the complete WordPress record. list_categories and list_tags return data as {items, page, total, total_pages, has_more}, 100 compact items per page (full:true for complete term objects); list_posts uses the same shape with 50 per page; when has_more is true, call again with the next page. total and total_pages come from WordPress headers and are omitted if the site does not send them. test_connection confirms authentication and reports capability flags; it does not exercise write endpoints.

## Reliability boundaries

create_draft requests draft status. update_draft allows draft/pending after a status read; featured_media:0 removes a featured image. publish_post requires confirm_publish:true, a confirm_title that matches the post's current title on that site, and explicit approval of the site and post. The title check catches a wrong post ID or wrong site_id; it does not prove a person approved. Confirmation is caller-supplied and relies on the host permission flow, not independent human verification.

publish_post refuses a draft whose date is in the future, because WordPress would schedule it rather than publish it. Change or clear the date in WordPress first. If WordPress still returns a status other than publish, the response includes a warning.

### Team rule: keep publish approval manual

In Claude Desktop, never set publish_post, schedule_post, edit_published_post or unpublish_post (or the extension as a whole) to always allow. The per-call approval prompt is the only real human check before public content changes. Allowing create_term, create_draft, update_draft, upload_image, and the read tools without prompts is fine.

Calls to the same website run one at a time; different websites are handled in parallel, so a slow upload to one site does not hold up another. initialize, ping, and tools/list are answered immediately.

Avoid concurrent editors/workers. Status reads and writes are separate, and an external editor can publish/change content between them. To guard against that, Claude can pass expected_modified_gmt (from get_post) to update_draft, publish_post and schedule_post; if the post changed in WordPress since it was read, nothing is written. Duplicate checks are not atomic; there is no durable job ledger.

Cancelled queued work is skipped. Active requests receive an abort signal and later steps stop once cancellation is observed. Cancellation cannot undo a committed WordPress write. Each HTTP request, including response reading, has a 60-second timeout (180 seconds for image uploads); a multi-step tool can take longer overall. Reads that hit a busy server (HTTP 429, 502, 503, 504) are retried up to twice; writes are never retried automatically.

After a timeout, cancellation, or unreadable write response, inspect the selected website before retrying. Uploads can remain if later steps fail. Errors include site/media IDs when available; metadata repair still requires WordPress admin.

The extension uses local stdio and outbound HTTPS with redirect rejection (plain http only for local development sites such as localhost, *.local or *.test). No network listener, tunnel, AI API key, or npm runtime dependency is needed. The host handles sensitive password storage; credentials reach the local process through environment variables. The computer must be awake for calls.

Custom post types, image generation or resizing, custom fields other than SEO, and deletion tools are not included. Categories and tags can be created with create_term.

## Validation and troubleshooting

Run npm test from the source folder. Mocked tests cover routing, credentials, five-site limits, enabled/disabled groups, required folders, duplicate IDs/slugs, image content checks, cross-folder exclusion, retries, cancellation, and startup. Symlink tests explicitly skip when the host denies symlink creation; traversal tests still run. npm run test:live runs an optional round trip against a staging site (see docs/DEVELOPMENT.md).

Locally tested on Node v25.1.0 / Windows. Claude Desktop installation/settings rendering, live website permissions, and other platforms remain unverified. No actual WordPress requests or website writes were made during development.

Debug log: turn on Advanced | Debug log in the extension settings, restart the extension, and repeat the failing request. Each WordPress request then adds one line (site, method, path, HTTP status, time) to the extension's log in Claude Desktop's developer settings. Passwords, search text and content are never logged. Turn it off again afterwards.

Certificate errors (for example CERT_HAS_EXPIRED) on a site that opens fine in the browser: since 1.5.0 the extension trusts Node's built-in certificate list as well as Windows', so an outdated certificate in the Windows store (such as the expired ISRG Root X2 cross-certificate that broke mktwptest.wasmer.app) no longer blocks the connection. If you still see one, make sure 1.5.0 or later is installed and fully restart Claude Desktop; the error text names the Node version in use.

No tools: reload the extension and inspect developer logs. Missing site_id: list_sites first. Unset optional settings that reach the server as literal ${user_config.…} placeholders are treated as empty. Missing image: verify the selected site's folder and filename. HTTP 401/403: check that site's credentials, role, and security rules. Redirect failure: configure its canonical HTTPS installation URL without /wp-admin or /wp-json. Local development site: http:// is accepted for localhost, *.local, *.test and *.localhost addresses only.
