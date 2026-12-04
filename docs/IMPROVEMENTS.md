# Gap Analysis & Improvement Backlog

_Review date: 2026-10-20 · reviewed codebase v1.1.0 · status updated for v1.4.0_

The original review found strong safety rails (no implicit site, draft-first publishing, title-confirmed publish, sandboxed image folder, no credential leaks) and good mocked test coverage. The gaps fell into three groups: small bugs, missing workflow features, and project hygiene. Almost all of them are now done. The few open items are listed first.

## SEO audit backlog (Storage Building Central), done in 1.10.0 / SEO Bridge 1.6.0

| Priority | Gap | Done |
| --- | --- | --- |
| P0 | Theme Header Title not readable or editable; an empty one made the H1 fall back to the SEO title | `header_title` on posts, pages and categories; `headings` shows WordPress title, SEO title and Header Title separately; Bunch `_bunch_header_settings[header_title]` / `_bunch_category_settings[header_title]`, siblings kept |
| P0 | Category SEO refused on SEO Bridge 1.1.0; category Header Title not editable | `update_term` with `seo` and `header_title`; `check_seo_support` shows per field what the installed bridge supports, before an edit. The bridge on the site must be updated to 1.6.0 (no REST route can install it) |
| P1 | No way to see what visitors and crawlers receive | `verify_live`: status, redirects, `<title>`, all H1s, description, canonical, robots, page 2 of archives; `%%page%%` kept on archive titles |
| P1 | Audit fix lists merged and tracked by hand | `plan_seo_fixes` / `apply_seo_fixes`: merged per URL, resolved, diffed, pilot, per-URL results with integrity and live checks, retry list |

**Acceptance test (to run on the live site, after uploading SEO Bridge 1.6.0):**

1. `check_seo_support` on the site: `seo_title`, `meta_description` and `header_title` editable on posts and categories.
2. Pick one article and one category with a page 2. `verify_live` on each and keep the result (baseline: canonical, robots, status, H1s).
3. `plan_seo_fixes` with both URLs: distinct `seo_title` and `header_title`, plus the missing `meta_description`. Review the plan (the category title shows `%%page%%`).
4. `apply_seo_fixes` with the plan's `pilot`. Expect `verified` for both, `integrity.ok: true`, `live.unchanged_status_canonical_robots: true`, the H1 equal to the new Header Title and different from the `<title>`, and page 2 of the category with its own title.
5. If a page cache serves old HTML, purge it and run `verify_live` again.

## Still open

| # | Item | Notes |
| --- | --- | --- |
| H8 | ✅ **LICENSE and `repository` fields** | MIT (LICENSE from the GitHub repo); `license` and `repository` set in package.json and manifest.json. The SEO Bridge plugin stays GPL-2.0-or-later, as WordPress plugins usually are. |
| F7b | **Custom post types** (beyond posts and pages) | `post_type` is limited to `post`/`page`. CPTs need their REST base and taxonomy rules per site. |
| F12b | **Native block markup** for Markdown | Markdown becomes HTML (a Classic block, one click to convert). Native blocks risk editor validation warnings across WordPress versions. |
| F14b | **Image resize/compress** | Would need an image library (a dependency). WordPress already creates resized copies on upload. |
| F19 | ✅ 1.5.0 — **Unschedule tool** | `unpublish_post` moves published or scheduled posts back to draft. 1.5.0 also added `edit_published_post` and back-dating. |
| F18 | **More than 5 sites** | Only if needed. It's a manifest limit (static settings groups), so JSON profiles would be the way to do it. |
| H5b | **Reformat older test bodies** | The tests are split by area and new tests are readable. Older test bodies are still compact. A formatter (Prettier) would need a dev dependency. |
| H7b | **ESLint/Prettier** | `npm run lint` is dependency-free (syntax, whitespace, consistency). Full linting would need dev dependencies. |
| F8b | **Upload from a URL** | Deliberately not done. It would let the server fetch arbitrary URLs (a server-side request forgery risk) and upload untrusted files. Download to the image folder first. |

---

## 1. Bugs & rough edges

| # | Issue | Status |
| --- | --- | --- |
| B1 | Non-JSON error pages hid the HTTP status. | ✅ 1.1.1 |
| B2 | WordPress's own error `message` was dropped. | ✅ 1.1.1 |
| B3 | Config errors didn't say which website was wrong. | ✅ 1.1.1 |
| B4 | `update_draft` with no fields still wrote. | ✅ 1.1.1 |
| B5 | Blank `alt_text` was accepted. | ✅ 1.1.1 |
| B6 | Stale "v1.1.x" wording in the manifest. | ✅ 1.1.1 |
| B7 | `list_authors` fell back on any error. | ✅ 1.1.1 |
| B8 | Coarse tool annotations. | ✅ 1.1.1 |
| B9 | The slug duplicate check ran only on create; WordPress silently added `-2`. | ✅ 1.4.0: checked on update, warning if WordPress changes it |
| B10 | A fixed 60 s timeout could cut off large uploads. | ✅ 1.4.0: 180 s for uploads |

## 2. Features

| # | Feature | Status |
| --- | --- | --- |
| F1 | `list_images` | ✅ 1.2.0 |
| F2 | `list_posts` | ✅ 1.2.0 |
| F3 | SEO fields (Yoast / Rank Math) | ✅ 1.3.0, via the SEO Bridge plugin |
| F4 | `create_term` | ✅ 1.2.0 |
| F5 | Lean responses | ✅ 1.2.0 |
| F6 | Scheduling (`schedule_post`) | ✅ 1.3.0 |
| F7 | Pages | ✅ 1.3.0 (custom post types still open, see F7b) |
| F8 | Inline image helper | ✅ 1.4.0: `html` figure plus `featured_for_post_id` (URL upload declined, see F8b) |
| F9 | Plain-permalink support | ✅ 1.2.0 |
| F10 | Local dev sites over `http://` | ✅ 1.4.0: localhost, *.local, *.test, *.localhost only |
| F11 | Preview link | ✅ 1.2.0 |
| F12 | Markdown → HTML | ✅ 1.3.0 (native blocks still open, see F12b) |
| F13 | Concurrency guard | ✅ 1.4.0: `expected_modified_gmt` |
| F14 | Image checks; GIF/AVIF | ✅ 1.4.0: content sniffing, GIF, AVIF (resize still open, see F14b) |
| F15 | Per-site queue | ✅ 1.4.0 |
| F16 | `outputSchema` + `structuredContent` | ✅ 1.4.0 |
| F17 | Retry for safe reads | ✅ 1.4.0 |

## 3. Project hygiene

| # | Item | Status |
| --- | --- | --- |
| H1 | Git repository, `.gitignore` | ✅ 1.4.0 (local; no remote yet) |
| H2 | `pack` script and `.mcpbignore` | ✅ 1.4.0: `npm run pack` builds the `.mcpb` and the plugin zip |
| H3 | CI | ✅ 1.4.0: `.github/workflows/ci.yml`, runs once pushed to GitHub |
| H4 | Readability refactor of the server | ✅ 1.4.0: `server/` modules |
| H5 | Split the test file | ✅ 1.4.0: by area (older bodies not reformatted, see H5b) |
| H6 | Live integration test | ✅ 1.4.0: `npm run test:live` |
| H7 | Lint | ✅ 1.4.0: dependency-free `npm run lint` (ESLint still open, see H7b) |
| H8 | LICENSE and `repository` | ✅ MIT, github.com/thejayant/MKT-WP-Publisher |
| H9 | Debug log | ✅ 1.4.0: Advanced → Debug log setting |
