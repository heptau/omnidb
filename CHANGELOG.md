# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

## [5.7.1] - 2026-12-22

### Security

- **Read-only connections:** the statement guard, which is the only protection on SQL Server, Oracle and Firebird, no
  longer lets a write through after `SET`, `USE` or `BEGIN TRAN` in the same batch, inside a `BEGIN … END` block, through
  `EXEC`, behind a quote in a `[bracketed]` name, or as `PRAGMA name(value)`. The Edit Data filter is checked too, and
  `BEGIN READ WRITE` is refused.
- **Monitoring units** accepted a query such as `SELECT 1; DELETE FROM t` or a data-modifying `WITH`, and would have run
  it on every refresh. They now refuse both.
- **Passkey sign-in** can no longer be blocked for everyone by flooding the server with unfinished sign-ins.
- **Login throttling behind a reverse proxy** counts failed sign-ins per visitor instead of locking everybody out at
  once. `X-Forwarded-For` is only trusted from a proxy on the same machine.
- OAuth requests no longer follow a redirect to an address that is not HTTPS.
- Role and database names with a line break can no longer escape from a comment in generated permission scripts.

### Fixed

- **Wrong database after switching:** import, restore, dump, compare, rename, generate SQL, search, autocomplete and
  opening Edit Data used the connection's original database after the tab had been switched to another one.
- **Edit Data:** a save that failed as a whole (lost connection, missing table) looked successful; the error is now shown
  and the changes stay pending. New rows can be added without filling in a generated key or columns with a default, and
  the values the database supplied are read back, so the new row can be edited right away. Clicking into a multi-line
  value no longer flattens it; it opens in the content editor.
- **Error messages** could repeat the previously confirmed action when closed with OK.
- **Dumps, SQL export and data compare:** binary values that happen to be valid text are written as binary, reserved
  words used as column names are quoted, and dumps skip generated columns and handle PostgreSQL identity columns.
- **Schema compare** sees array, enum and other user-defined types and lengths on PostgreSQL, and lengths on MySQL,
  MariaDB and SQL Server, and writes them into the sync script. Data compare keeps the case of the target's column names.
- **Rename** works for columns of PostgreSQL tables whose name needs quoting, tells `id` from `"ID"`, and handles SQL
  Server names containing dots or non-ASCII characters.
- **Import:** large numbers and trailing zeros in JSON files are kept exactly; a file that is not UTF-8 (also when
  restoring a script) is refused instead of being imported with damaged characters; UTF-16 files are recognised.
- **Query parameters** are no longer asked for in Oracle triggers (`:NEW`, `:OLD`), Firebird procedures, `[bracketed]`
  names, MySQL `#` comments and strings with escaped quotes. Non-ASCII values are sent as `N'…'` to SQL Server.
- **Copy as INSERT** uses the real table name and the engine's own quoting; **Copy as JSON** keeps both of two columns
  with the same name.
- **Scheduled queries:** `BEGIN; …; COMMIT` scripts run on a single connection. Run now, Pause and Resume save unsaved
  edits first instead of discarding them.
- **Git import** matches schedules and monitoring units with the same name one to one instead of overwriting the first.
- SQLite foreign keys that do not name the referenced column (`REFERENCES parent`) no longer cause an error.
- Closing the page cancels queries that were still starting, and Commit/Rollback releases the connection completely.
- Failed exports leave no partial file behind, a failed native save is reported, a failed invitation update no longer
  crashes the request, and a very long line of server output no longer stalls the desktop app.

### Changed

- Updated dependencies: Wails 2.17.4, go-git 5.19.5, AWS SDK, modernc SQLite 1.64.0, the Firebird driver, go-keyring and
  `golang.org/x/*`; in the frontend Vite 8, TypeScript 7.1, Chart.js 4.6.3, Sass 1.109 and the icon sets.

## [5.7.0] - 2026-12-21

### Added

- **Passkey (WebAuthn) sign-in for `omnidb-server`** The login page gets a "Sign in with a passkey" button and offers passkeys in the username field's autofill; Settings > Passkeys lists, adds and removes your passkeys, and a user without one is offered to add one after signing in, and Manage Users shows each user's passkey count with a "Require passkey" switch and "Remove all passkeys". Endpoints under `/passkey/`
  register a passkey for a signed-in user and sign in with it without a username or password (discoverable credentials,
  user verification required, no attestation so synced passkeys work). Once a user has a passkey, password sign-in is
  refused for them (a correct password gets a dedicated "passkey required" result, a wrong one the usual generic failure)
  until a superuser turns enforcement off per user. The relying-party domain and origin come from the request
  (`Host` / `X-Forwarded-*`), or from the new optional `--public-url`. A non-increasing signature counter is rejected as a
  possible cloned authenticator, and sign-in shares the existing throttling. `omnidb-server --reset-passkeys <user>`
  turns enforcement off for a user who lost their passkey. Disabled in desktop app mode. New table `OmniDB_app_passkey`
  and column `OmniDB_app_userdetails.passkey_required`. A superuser can also **invite** users: Manage Users creates an account with no usable password plus a single-use, 7-day invitation link (or a link for an existing user, e.g. after a lost passkey); opening it shows the login page in invitation mode, where the user creates their first passkey and is signed in. The token sits in the link's `#fragment` and only its hash is stored (`OmniDB_app_invite`). Documented in *Security and Multi-user Server* (all seven docs languages): behind a reverse proxy pass `X-Forwarded-Host` (the Nginx example in *Deploying omnidb-server* now does) or set `--public-url`, otherwise passkeys are bound to the wrong domain.
- Documentation: **Compare with Other Tools** and **About the Project** pages in every docs language
  (`docs/<lang>/compare.html`, `about.html`), linked from every page's navigation, the sitemap and `llms.txt` /
  `llms-full.txt`. The comparison covers licence, technology, deployment modes and databases, and spells out OmniDB's strengths
  (measured backend start-up and memory use, no bundled runtime or Chromium, Go database drivers, one free edition for
  desktop and multi-user server, daily SQL tooling). The README and the docs home page (meta descriptions, JSON-LD, hero) now state up front that OmniDB
  runs as a desktop app or a self-hosted multi-user web server (`omnidb-server`) and that it is the actively maintained
  Go rewrite, not the legacy Python/Django OmniDB.
- Documentation: a **What's New** page in every docs language (`docs/<lang>/whats_new.html`) with an RSS feed per
  language (`whats_new.xml`, rendered in browsers by `docs/assets/rss.xsl`), backfilled with 5.6.0 – 5.6.2. Both are
  generated by `scripts/gen_whats_new.go` (`make docs-news`) from `docs/whats_new.json`, and the page is linked from
  every docs page's navigation, the sitemap and `llms.txt`. Releases now need an entry there: `prepare_release.sh`
  refuses a version without one (all languages) and regenerates the files into the release commit, and CI checks that
  `VERSION` has an entry and the generated files are current.

## [5.6.2] - 2026-12-19
- **Passkey end-to-end test** (`go-server/e2e/passkeys.mjs`, run with `node e2e/passkeys.mjs`): drives headless Chrome with a virtual authenticator through registration, sign-in, autofill, enforcement, user administration, invitations, the recovery CLI and an HTTPS reverse proxy with and without `X-Forwarded-Host` (40 checks). Needs Go, openssl and Chrome; not part of CI.

### Changed

- Windows app/installer icon now has rounded corners on a transparent background (like the macOS icon) instead of a sharp-cornered white square.

### Fixed

- Docs: the "Home" page sidebar had no link to "What's New" (all seven languages); added it, and fixed the garbled French/Italian "What's New" nav label (`NouveautÃ©s`, `NovitÃ`) on every page.
- A brand-new app database now also gets the tables later versions added (UI preferences, scheduled queries, ...)
  on its first start instead of only after a restart: the fresh-install path now runs the incremental migrations too.
- Windows: `omnidb-server` no longer opens in a visible console window (closing it killed the server while the GUI stayed open with "server not running"); the shell starts it hidden (`CREATE_NO_WINDOW`).
- winget never got past 5.5.1: since 5.5.2 the generated manifest carried an `Icons` block, which winget-pkgs only accepts from verified publishers, so every version-bump PR failed validation. The block is gone from `scripts/gen_winget_manifest.sh`.

## [5.6.1] - 2026-12-14

### Added

- Object tree: a filter field above the tree. It filters by object name; matches are marked and shown with the path
  to them, nothing is opened for you, and the field says how many were found. Whatever the tree has not loaded yet is
  loaded in the background so it can be searched too: level by level (shallow objects first), three requests at a
  time, through the tree's own loaders, so loaded nodes stay cached (a branch reloaded by opening it is fetched
  again). The server level is searched down to the database names; inside, only the selected database is searched
  (opening another one would switch the connection). On PostgreSQL one catalog query first tells which schemas,
  tables and views hold a match (including columns, and indexes, constraints and triggers whose table name does not
  match as well), so only those branches are loaded: a prefix shared by 1 500 tables is found in seconds instead of
  after loading thousands of nodes. A branch that gets reloaded while the filter is on stays visible (dimmed) until
  it is searched again. The loading can be paused from the field's status line (a "Pause"
  link, "Continue" resumes it) or by clicking a node; opening or closing a branch does not pause it. Search Everywhere
  now finds views as well.
- Query editor: a "Copy to Clipboard" button to the left of the export button copies the full result set in the
  format picked in the export selector (a spreadsheet pastes as tab-separated text). The text is always plain UTF-8,
  regardless of the CSV/TSV encoding setting.

### Changed

- All filter fields (result rows, object tree, Permissions roles and databases) share one search field: rounded
  ends, magnifier on the left, a clear button while there is text, Escape clears it.
- Markdown export now starts with the executed query as a fenced `sql` block above the table.
- Query editor: "Fetch more" / "Fetch all", the row filter and its "shown of total" count moved from the editor
  toolbar down to the result tab strip. "Fetch more" / "Fetch all" sit centered between the query summary and the
  filter, the full-screen button is at the strip's right edge, and the summary and all controls share one height and
  are centered vertically in the strip (the tabs stay on its bottom edge); it stays on one line, narrowing the filter
  and then clipping the summary when space runs out. The row filter is now a macOS-style search field (rounded,
  magnifier icon, a grey clear button with a white cross while it holds text, Escape clears it) and its count has a
  fixed width so the controls never shift. The explain-view toggle took their old place in the toolbar, next to the
  export button.
- Result grids: the selected row is highlighted across all its cells and keeps that color under the mouse; hovering
  another row tints it halfway between the row background and the selection color, in both the light and the dark
  theme.

### Fixed

- PostgreSQL foreign tables: opening a foreign table's columns (or a foreign data wrapper's servers) no longer fails
  with "converting NULL to string is unsupported" when a column, table or server has no options.
- After a long idle period (e.g. the computer sleeping) every request could fail with "Invalid or missing request
  data." and a reload did not help: the CSRF cookie was only issued at login, so a webview that had lost it kept a valid
  session without it. The workspace page now re-issues it on every load. A query the server rejects outright also no
  longer leaves its tab stuck on "activity in progress" with a read-only editor; the error is shown in the tab.
- Dark theme: the selected row in result grids was not highlighted at all and the hover tint was barely visible.
- The "Explain options" button in the query toolbar, the section entries in Search Everywhere and the PostgreSQL
  context-menu item using the recycle icon showed a solid black square instead of their icon.

## [5.6.0] - 2026-12-08

### Added

- PostgreSQL 19: the SQL templates follow the new syntax — a **Repack Table** action (`REPACK`, the successor to
  `VACUUM FULL`/`CLUSTER`, shown only on 19+), `ALL SEQUENCES` / `ALL TABLES EXCEPT` for publications, `REFRESH SEQUENCES`,
  `SERVER`, `retain_dead_tuples` and `max_retention_duration` for subscriptions, and `ALTER CONSTRAINT … [NOT] ENFORCED`.
- Query editor (PostgreSQL): an **Explain options** button next to Explain / Explain Analyze chooses the EXPLAIN options
  they use — VERBOSE, COSTS, BUFFERS, TIMING, SETTINGS, WAL, MEMORY, SERIALIZE, GENERIC_PLAN and, on PostgreSQL 19+, IO.
  Options the connected server is too old for are disabled; the defaults send exactly what the buttons always did.
- PostgreSQL 19 monitoring units, available from "Manage Units" (not added to existing dashboards): **Lock Waits**
  (`pg_stat_lock`), **Recovery Replay Delay** (`pg_stat_recovery`), **Running REPACK** (`pg_stat_progress_repack`) and
  **Autovacuum Priority** (`pg_stat_autovacuum_scores`). On an older server they report that PostgreSQL 19 is required.
- Modal dialogs (About OmniDB, connection form, settings, …) can be moved by dragging their title bar; the position resets when the dialog is closed and the title bar can't be dragged out of the window.

### Changed

- PostgreSQL: the properties and generated DDL of publications and subscriptions know the newer settings — publish via
  partition root (13+), published generated columns (18+), `ALL SEQUENCES` and `ALL TABLES EXCEPT` (19+), and for
  subscriptions the foreign `SERVER` connection and the retention settings (19+). The subscription DDL now also sets
  `create_slot = false` and `copy_data = false`, since its slot already exists and its tables already hold the data.
- Editor autocomplete knows the keywords `CONCURRENTLY`, `ENFORCED`, `NULLS`, `REPACK`, `RESPECT`, `SEQUENCES`,
  `SERIALIZE` and `WAIT`.
- Live PostgreSQL integration tests for the version-gated behaviour (`go test -run PostgreSQL` with
  `OMNIDB_TEST_PG_ADDR`), plus `scripts/test-postgres-versions.sh` to run them against several majors in Docker.
- PostgreSQL: the server version is now also sent to the client as the numeric `server_version_num`, and the two duplicate
  server-version helpers in the backend were merged into one (groundwork for PostgreSQL 19 support).

### Fixed

- "Connect without saving": a temporary connection was deleted as soon as another one was created if its tab had no
  autosaved query yet (the tab then failed with "connection not found"), and one whose query tab had been autosaved was
  kept, password and history included, until the next server restart. Temporary connections are now removed once no
  request has used them for 12 hours (checked hourly) and on every server start; they can no longer be scheduled.
- Opening a database URL with query parameters (`postgresql://alice@host/db?sslmode=require`) ignored the user name
  and could open a saved connection of a different user to the same database.
- Web version: the `?connect=` URL (which may carry a password) is now removed from the login page's address bar and
  history as well, not only from the workspace's.
- PostgreSQL: generated DDL wrote generated columns as `GENERATED ALWAYS AS length(name) STORED` (a syntax error) when
  the expression was a plain function call; the expression is now always parenthesised.
- PostgreSQL: the major version is now recognised for pre-release servers (`19devel`, `19beta1`, `19rc1`), which previously
  broke the version-gated tree nodes and documentation links.
- PostgreSQL 18+: generated DDL no longer emits a duplicate `ADD CONSTRAINT … NOT NULL` for the new catalogued NOT NULL
  constraints, and virtual generated columns are rendered as `GENERATED ALWAYS AS (…)` instead of losing the expression.

### Security

- Schema/data compare and table dump: a table, column or schema name (or a compared key value) containing a line
  break escaped from a `--` comment in the generated script, so running the sync script or restoring the dump could
  execute a statement hidden in a name. Names in comments are now flattened, commented-out statements (DROP, DELETE)
  are commented line by line, and a column type that is not a plain type name (a SQLite declared type is arbitrary text)
  is no longer spliced into the schema sync script — that statement is written commented out instead.

## [5.5.2] - 2026-11-27

### Added

- Open a database from a URL: `OmniDB --connect postgresql://user@host/db` (or a bare URL argument), the `omnidb://connect?url=<url>`
  link (macOS Launch Services, Windows installer registry entry), and `?connect=<url>` on the workspace address of the web
  version (survives the login redirect). PostgreSQL, MySQL, MariaDB, SQL Server, Oracle, Firebird and SQLite URLs are
  understood. A saved connection that already points at the same server/port/database (and user, when the URL names one)
  is simply opened; otherwise the new-connection form opens pre-filled. A second launch hands its URL to the running
  app instead of starting another server.
- "Connect without saving" button in the new-connection form: opens a tab on the entered connection without adding it to
  the Connections list (it is kept as a hidden temporary connection, deleted once no tab uses it and on every server start).
- PostgreSQL schema tree node: "Export as DBML" now also exists on a single schema and saves
  `<database>.<schema>.dbml` with only that schema's tables (relationships leading outside it are omitted).

### Changed

- The DBML export query is synced with pg_dbml 1.2.0: partitioned tables are exported once (partitions are folded
  into the parent), expression and `INCLUDE` indexes, schema-qualified and negative defaults, generated columns and
  duplicate foreign keys are now rendered correctly.
- Dependencies updated within their current major versions (Go modules incl. pgx, go-mssqldb, mysql driver, modernc sqlite, AWS SDK and Wails 2.17; npm packages incl. chart.js, sass, bootstrap, vite 6.4.6). Vite 8 was left out as a major upgrade.
- winget manifest now includes the app icon (`Icons`), so front-ends such as winstall.app can show it.

## [5.5.1] - 2026-11-12

### Changed

- `make release` now opens the winget version-bump PR by default (fork `heptau/winget-pkgs`; `WINGET_PKGS_FORK=skip`
  opts out) instead of silently skipping it when the variable was unset. The fork, push access and the existing
  `heptau.OmniDB` package upstream are verified before any build starts, so a misconfiguration stops the release
  early; the push to the fork authenticates through `gh` rather than prompting for git credentials.

### Fixed

- Windows installer/exe reported version `1.0.0` (so winget showed 5.5.1 as an available upgrade of an already current install): the build now writes `info.productVersion` from `VERSION` into `wails-app/wails.json`.

- Edit Data: clicking into the empty "+" row (or any cell) and leaving it without typing no longer registers a
  change, which used to create a phantom pending insert of an all-NULL row.
- "Copy" in the context menu of the console history, monitoring, Edit Data, Properties and Connected Users grids
  copies the cell again (it did nothing since the grid replacement).
- A multi-line message (column statistics, database errors) shown after any form dialog had been open no longer
  collapses into one line.
- Untranslated keys shown instead of text: the title of a new snippet tab, "Doc: Partitioning" and the trigger
  function node in the MySQL, MariaDB and Oracle trees.
- "Fetch more" scrolls to the newly loaded rows again, and no longer fails with "no open query for this tab" on a
  result of 50–100 rows with autocommit on.
- A failed long-poll request (proxy timeout, short network drop) no longer leaves running queries waiting forever;
  polling retries.
- Sorting a grid or removing a row no longer leaves the row highlight on a different record.
- PostgreSQL: Edit Data, data import, compare, SQL generation and dump work for tables and schemas whose names need
  quoting (`"Order"`, `"my table"`); they failed with "table does not exist anymore".
- Result grids, Edit Data and the CSV/TSV/Markdown/XML exports show values the way their column type reads:
  floating-point values from 1,000,000 up in plain notation (`2500000`, not `2.5e+06`), a PostgreSQL `real` as
  `0.1` (not `0.10000000149011612`), a date as `2024-01-15` and a zone-less timestamp without a `+00:00` suffix.
- Edit Data: saving a row that was deleted or re-keyed in another session reports that nothing was changed instead
  of "Success."; a table with columns differing only in case (`id` and `"ID"`) no longer mixes them up (the edit
  went to the other column and both were treated as the key).
- "Export as SQL" writes non-ASCII text for MS SQL Server as `N'…'` and NaN/Infinity as a valid literal
  (PostgreSQL) or `NULL`; a JSON export no longer fails on NaN/Infinity (written as `null`).
- A user created on first login gets the documented default CSV encoding, UTF-8 with BOM, like every other code
  path already assumed (they got plain UTF-8).
- Server mode: a browser that disappears without signing off (crash, lost network) no longer leaves its open
  cursors, transactions, console, SSH terminal and LISTEN sessions behind until the server restarts; they are
  released after an hour without contact, and a terminal producing output can no longer grow memory unbounded.
- An export whose query was still running when another export started could not be downloaded or saved.
- Removing a user or a connection also removes the scheduled queries (and their run log), LISTEN channels and
  interface preferences tied to it; orphaned schedules kept running unseen.
- Importing from version control pauses a schedule whose SQL or interval it changes, the same as one it creates.
- Version control export numbers a third and further same-named snippet `name (3)` rather than `name (2) (3)`,
  which import could not map back.
- The version-control folder picker no longer reports "could not reach the desktop app" when left open for more
  than two minutes.
- The connection list reports a database error instead of showing an empty list.
- CSV export: a non-ASCII delimiter is used as typed (not its first byte), an unusable one (quote, line break)
  falls back to the default instead of failing every export, and a character the chosen legacy encoding lacks is
  substituted instead of aborting the export.
- PostgreSQL monitoring rate charts (TPS, WAL, temp files, database growth) no longer show a bogus sample right
  after midnight.
- The server shuts down promptly on Ctrl+C/SIGTERM instead of waiting out open long-poll requests; a rare crash
  when a query was re-run while a "fetch more" was in flight, and a data race on session data, are fixed.

### Security

- Hardened for the CodeQL code-scanning findings: the "does this table exist" probes (SQL diagnostics, rename
  refactor) now only run for plain, optionally schema-qualified identifiers and never splice a `;`, comment or
  subquery into SQL; the git folder path check in `vcsrepo` gained a lexical containment guard ahead of the
  symlink-resolving one. The remaining findings are by design (running the user's own SQL, user-configured OAuth
  token command/URL, AWS RDS IAM TLS without CA verification) and are dismissed on GitHub with a reason.

## [5.5.0] - 2026-11-04

### Added

- Version control (the branch button under the snippets tree and under the monitoring unit list): writes your
  snippets, custom monitoring units and scheduled queries to a git repository folder as plain files (`snippets/`,
  `monitoring/<engine>/`, `schedules/<connection alias>/`; schedules carry the alias and SQL only, never an address or
  credential), removes the `.sql`/`.json` files there that no longer match anything, and commits them. Committing into
  a folder that is not yet a repository initializes it (a folder inside another repository is refused); the dialog
  shows its branch, uncommitted changes and recent commits. Importing reads the files back, creating or updating
  definitions and never deleting any; an imported schedule is created paused so nothing runs unattended. Git runs
  inside OmniDB (no `git` install needed). In the desktop app the repository lives in a folder inside OmniDB's own
  home until you pick another one with a native folder picker (remembered between launches); the built-in folder is
  what makes it work in the sandboxed macOS app with no setup, but a container is hidden from other apps, so pick your
  own folder to push it with your own git tools. On a multi-user server the folder is typed in and the feature is
  limited to superusers. Pushing and pulling stay with your own git tools.
- Permissions: a role can now have a comment. The Create Role and Edit Attributes dialogs have a Comment field
  (`COMMENT ON ROLE`, shown in the SQL preview; clearing it removes the comment), the comment appears as a tooltip over
  the role's name in the list, and Clone Role and the permissions export carry it over.
- Documentation: a new "Productivity Tools" page (in English, Czech, German, Spanish, French, Italian and Portuguese)
  describes Search Everywhere, bookmarks, the navigation panel, read-only connections, the SQL editor aids, the result
  tools, import, dump and restore, Compare, scheduled queries and version control; the Permissions, Settings,
  Snippets, Monitoring and Connections pages point to or describe the new bits (role comments, the Navigation panel
  category, live templates, version control, read-only connections), and the README, the sitemap and `llms.txt` /
  `llms-full.txt` are updated.
- Navigation panel layout (Settings > Navigation panel): choose which items the left rail shows, reorder them with the
  arrows, and move the divider between its upper and lower part; the Settings icon always stays last. Every change
  shows up at once — the rail is rebuilt in place, no Apply and no reload — and is saved per user in the background.
  Bookmarks moved to the end of the rail's upper part by default.
- Scheduled queries: a Scheduled queries section in the left rail, laid out like Snippets and Connections — the
  schedules in a list on the left with a + / − footer (each with its icon, connection and interval; a paused one is
  marked), and the selected schedule's settings on the right: name, interval, SQL, Save, Run now, Pause/Resume and its
  recent runs. + opens an empty form for a new schedule; the connection of an existing schedule is fixed. The query
  toolbar's calendar button saves the editor's SQL (the selection, else the whole text) as a schedule to run on a
  connection every N minutes (1 minute to a week). Each run records its status, duration and what every statement did
  (rows returned or affected), or the error it stopped on, and the last 50 runs are kept; a read-only connection still
  refuses writes. The scheduler lives in the server process, so it runs only while OmniDB is open (a run that came due
  while it was closed happens once at the next start, not once per missed interval). Connections that use an SSH
  tunnel or token authentication cannot be scheduled.
- Compare (the exchange button in the query toolbar): the schema of the current connection against another
  connection's (tables, columns, column types), or one table's rows by primary key. The result is a summary plus a
  script that makes the target match the source (`CREATE TABLE`, `ADD COLUMN`, type changes; `INSERT`/`UPDATE` for
  rows), opened in a tab of the target connection for you to read and run — comparing changes nothing. Destructive
  statements (`DROP`, row `DELETE`) are only written as comments unless you ask for deletes. Nullability, defaults,
  indexes and constraints are not compared; tables are read up to 200,000 rows. Only SQLite has been exercised against
  a live database; the other engines' scripts are covered by unit tests of the generated SQL.
- Rename (Shift+F6, or "Rename…" in the editor's right-click menu) for the name under the cursor. An alias or CTE is
  renamed in the whole statement at once. A table or column opens a preview instead: the `ALTER`/`RENAME` statement for
  the engine (`ALTER TABLE … RENAME TO`, `RENAME TABLE`, `sp_rename`, `RENAME COLUMN`, Firebird's `ALTER COLUMN … TO`; Firebird
  cannot rename a table) is written into a new tab for you to run — nothing in the database changes by itself — and, for
  a table, the lines of your snippets that mention the old name are shown as a diff, each snippet with a checkbox,
  together with the mentions in the current editor. Only code is rewritten, never strings or comments; the new name is
  checked (valid identifier, not already taken, table exists, not on a read-only connection) before anything is offered.
- Go to definition and find usages in the SQL editor, on every engine. Ctrl/Cmd+click (or Ctrl/Cmd+B, or "Go to
  definition" in the editor's right-click menu) on a name: an alias or CTE jumps to where it is defined, a table, view or
  a column's table opens its DDL in a new tab (on the definition of an alias, its table's). Alt+F7 (or "Find usages")
  selects every mention of an alias or CTE in the statement at once, and for a table lists where it appears: in the
  editor, in your snippets and in your query history, each one clickable (a snippet opens, a history entry opens in a
  new tab). Ctrl/Cmd+click on a name no longer adds a text cursor.
- SQL inspections in the query editor: after a pause in typing, the statement text is checked and problems are marked
  with a gutter annotation (hover for the message) and a dotted underline — `UPDATE` / `DELETE` without `WHERE`,
  comparisons with NULL (`= NULL`, `<> NULL`, `!= NULL` in WHERE / ON / HAVING), a `JOIN` with neither `ON` nor `USING`
  (`CROSS` / `NATURAL` and `LATERAL` are left alone), an alias nothing refers to, and a table or view the database does
  not know (probed with a zero-row query, only "does not exist" style errors count, results cached for 30 seconds; CTE
  names, subqueries and `SELECT ... INTO` targets are skipped). Works on every engine; messages are translated. The
  completion scanner now also ignores `FROM` that is not a table source (`EXTRACT(year FROM d)`, `IS DISTINCT FROM`).
- Context-aware SQL completion, on every engine (it used to give nothing but the old `alias.` lookup outside PostgreSQL):
  the statement being edited is scanned for the clause the cursor is in and for the tables, subqueries and CTEs it reads
  from. `alias.`, `table.` and `cte.` now list that reference's columns (`FROM t AS a`, `WITH x AS (...)` with column lists,
  `MATERIALIZED` and recursive CTEs included, and an alias of another statement in the same script no longer leaks in); a
  bare word in SELECT, WHERE, GROUP BY, ORDER BY, HAVING, SET, RETURNING or an INSERT column list offers the columns of
  those references (a column present in several shows where it comes from); after ON, the foreign-key conditions between the
  table being joined and the ones before it (`c.region_id = r.id`) lead the list; after FROM, JOIN, UPDATE or INTO, the
  statement's CTE names and — outside PostgreSQL, which keeps its catalog search — the connection's tables. A CTE that
  modifies data is never probed, and the typed word is no longer taken as a regular expression when the popup filters.
- Dump and restore of a table, without any external program: "Dump table (structure and data) / (structure only) to SQL
  file" in a table's Generate menu writes the table's DDL (as the DDL panel shows it) followed by one INSERT per row —
  quoted for the engine, binary values as hex — and hands it over like an export (native Save dialog in the desktop app,
  download in a browser). The new "Run an SQL script from a file" button in the query toolbar restores it: the file is
  read in the browser and run statement by statement in one transaction (so a failing statement, named in the error,
  undoes the rest wherever the database has transactional DDL), refused on a read-only connection; up to 48 MB and
  1,000,000 statements. Because it is plain SQL it also serves to run any script file.
- Chart of a query result: the new chart button in the query toolbar draws the rows the result grid currently shows (so its
  filter applies) as a bar, line, pie or doughnut chart. Pick the column for the x axis (categories) and tick the
  numeric columns to plot (a column counts as numeric by its database type, or by its values when the driver reports
  none); at most the first 500 rows are drawn, in a colour-blind-safe palette.
- Generate on a table's context menu (all engines): "SELECT with JOINs (foreign keys)" writes a SELECT of the table's
  columns plus those of every table its foreign keys point at, each as a LEFT JOIN (composite keys supported, a joined
  column whose name is taken is aliased `<table>_<column>`; PostgreSQL follows keys into other schemas), and "CRUD
  script" writes INSERT / SELECT / UPDATE / DELETE for one row addressed by the primary key, written with `:named`
  parameters so the editor asks for their values when a statement is run. Both open in a new query tab.
- Local history of the query editor: what you type is saved as a version (after an 8-second pause in typing and when the
  editor loses focus; identical consecutive versions are skipped, blank text is never stored), up to 100 per connection and
  user, kept in the app database. The new history button in the query toolbar lists them, shows the lines that would
  disappear (red) and come back (green) if you restored the selected one, and "Restore" puts it into the editor —
  saving the text it replaces first, so a restore can be undone. Versions are removed with their connection or user.
- Live templates: type an abbreviation in a SQL editor and press Tab to expand it into a statement skeleton, then
  Tab / Shift+Tab through its placeholders (the same number is mirrored). Built in: `sel`, `cnt`, `grp`, `ins`, `upd`,
  `del`, `jn`, `cte`, `crt`. Your own live in the Snippets section as snippets inside a folder named "Live templates" —
  the snippet's name is the abbreviation, its text the template (`${1:default}` for a placeholder, `$0` for the final
  cursor position); they override the built-in ones and are re-read whenever the snippets reload. Tab on any other word
  still indents, and Enter (not Tab) picks an autocomplete suggestion that has the same name as a template.
- Import data into a table: right-click a table and choose "Import data…" to load a CSV, TSV or JSON file (an array of
  objects or of arrays). The delimiter is detected (or picked), the first row can be the header, file columns are mapped
  onto the table's columns (matched by name where possible, individually skippable) with a preview of the first rows,
  and empty values can become NULL. The rows go to the server in one request and are inserted in a single transaction
  through bind parameters, so a bad row (named in the error) leaves the table untouched; up to 200,000 rows at once, and
  never on a read-only connection.
- Search Everywhere: press Shift twice to open a palette that finds sections, connections, bookmarks, snippets and — for
  the selected connection — tables (from two typed characters, every user schema on PostgreSQL and SQL Server, the
  connection's own database/user elsewhere) in one box, ignoring case and diacritics. Arrow keys move, Enter opens the
  pick (a table opens in Edit Data), Esc closes.
- Bookmarks: right-click a table in the tree and choose "Add to bookmarks" (every supported engine). The new
  Bookmarks section in the left rail lists the pinned tables per connection; clicking one opens the connection (if it
  is not open yet) and the table in Edit Data, the cross removes it. Bookmarks are per user, kept in the app
  database, and go away with their connection or user.
- Cell content viewer ("View content" / "Edit content"): "Format JSON" and "Minify JSON" buttons appear while the text is
  valid JSON (numbers and strings are kept character for character, so a 20-digit id or `1.0` survives a save), plus
  a "Wrap lines" toggle and a "Copy" button for the whole value.
- Query editor: a filter box next to the export button narrows the result grid to the rows containing every typed word
  (case-insensitive, in any cell; `null` matches NULL cells) and shows "N of M". It only looks at the rows already
  fetched, so "Fetch more/all" keep working while it is active, "Column statistics" count just the rows that are
  shown, and a new run clears it.
- Edit Data grid: right-click a cell of a foreign key column and choose "Go to referenced row" to open the referenced
  table in Edit Data, already filtered to the row the value points at (composite keys supported; a NULL key says
  there is nothing to jump to). Works on every supported engine; PostgreSQL honours a referenced table in another
  schema.
- Query editor: named parameters. A statement containing `:name` placeholders asks for a value per parameter before it
  runs (Enter confirms), each either guessed (numbers, `NULL`, `TRUE`/`FALSE` stay bare, anything else becomes a quoted
  string), forced to text, or pasted as raw SQL. Placeholders inside strings, quoted identifiers, comments and
  `$$` bodies, `::casts` and `arr[a:b]` slices are left alone, and values are remembered until the page reloads.
- Query editor export: a new "SQL" format writes the result as `INSERT INTO <table> (...) VALUES (...);` statements,
  one per row, with identifiers and literals quoted for the connection's engine (binary values as hex, backslashes
  doubled for MySQL/MariaDB, booleans as 1/0 on SQL Server and Oracle). The table is taken from a plain
  single-table SELECT, `table_name` otherwise. A read-only connection now also refuses to export a non-SELECT
  statement.
- Read-only connections: tick "Read-only connection" in the connection form and writes through it are refused (the
  Connections list, the Database tab and the connection menu show a lock). PostgreSQL, MySQL/MariaDB and SQLite
  also switch the session itself to read-only (`default_transaction_read_only`, `transaction_read_only`/
  `tx_read_only`, `PRAGMA query_only`); for every engine, including Oracle, SQL Server and Firebird, the query
  editor, the console and Edit Data saves additionally refuse anything but SELECT-like statements. A safety net
  against accidental changes (the production tab left open), not a security boundary: use a database role without
  write privileges for a hard guarantee. Connection colour coding already existed as the Environment setting.
- SQL editor: multi-line statements get a fold widget in the gutter (on top of the existing bracket and block-comment
  folding), and Alt+J selects the next occurrence of the word under the cursor (Alt+Shift+J the previous one) for
  multi-cursor editing. Applies to query and snippet editors.
- Edit Data grid context menu: "Duplicate row" copies the row into a new pending insert (primary key columns are left
  empty so the database can generate them).
- Result grid context menu: "Record view" (the clicked row as a vertical column / value table, with column
  types and NULLs marked), "Copy row as INSERT / JSON / Markdown / CSV" (values quoted per type, `NULL` kept; the INSERT targets the
  table of a plain single-table SELECT, `table_name` otherwise) and
  "Column statistics" (non-empty/NULL/distinct counts plus sum, avg, min, max over the numeric values of the
  column across the loaded rows).
- Connections now identify themselves to the server as `OmniDB <version>` (e.g. `OmniDB 5.4.2`): PostgreSQL
  `application_name` (a value set in the connection string or `PGAPPNAME` wins), SQL Server `app name` (also
  overridable in the connection string), MySQL/MariaDB `program_name` connection attribute and Oracle `PROGRAM`.
  Firebird and SQLite have no such setting.
- Monitoring: custom Chart units also accept a long-format query — exactly three columns (label, series, value), one
  row per label and series — so the set of series can come from the data (e.g. one series per partitioned table,
  one bar per partition). Each series gets a single color and a legend entry, colors stay distinct across refreshes
  when series appear or disappear, and bars don't reserve empty slots for series without a value at that label.
  Existing chart queries are unaffected: a query counts as long format only when its middle column is non-numeric.
- AWS IAM database authentication for Amazon RDS / Aurora PostgreSQL, MySQL and MariaDB connections: tick "Use AWS
  IAM authentication" in the connection form and OmniDB signs a short-lived (15-minute) token instead of sending a
  password, freshly for every new physical connection. Credentials come either from an AWS profile (shared
  config/credentials files, SSO, assume-role; blank = default profile) or from an access key pair stored with the
  connection (the secret encrypted like passwords). The region is optional for `*.rds.amazonaws.com` endpoints. IAM
  connections always use TLS (PostgreSQL `sslmode=disable` is refused, MySQL/MariaDB require TLS, certificates are
  verified only with an explicit PostgreSQL `sslmode=verify-full`), and an auth failure shows the error instead of a
  password prompt. In the sandboxed macOS app, profile credentials need a one-time "Allow access to ~/.aws…" grant
  in the connection form (a security-scoped bookmark, like `.pgpass`); the desktop shell then signs tokens itself, so
  AWS credentials never reach the backend process. On a multi-user server, profile credentials (the server's own AWS
  identity) are restricted to superusers. New app-database columns are added automatically on startup. Translated in
  all nine languages and documented.
- OAuth / access-token authentication for PostgreSQL connections: tick "Use OAuth / access token authentication" in
  the connection form and OmniDB obtains a token for every new physical connection instead of sending a password. The
  token comes from a command (anything that prints it, e.g. `az account get-access-token`, `gcloud auth
  print-access-token`), a static token stored with the connection, or the OAuth 2.0 client credentials grant (token
  URL, client ID, scope, secret; tokens are cached until shortly before they expire). It is sent either through
  PostgreSQL 18's native OAUTHBEARER SASL mechanism or as the password, which is how Azure Database for PostgreSQL
  (Entra ID) and Cloud SQL (IAM) take theirs; presets for Azure CLI, Azure service principal and gcloud fill the form
  in. Secrets are encrypted like passwords, the connection always uses TLS and an auth failure shows the error instead
  of a password prompt. A token command runs on the OmniDB host, so on a multi-user server it is restricted to
  superusers; token URLs must be https (plain http only on localhost). New app-database columns are added
  automatically on startup. Translated in all nine languages; documented in English and Czech.

### Changed

- Tooling: `wails-app` now builds against `go-server` as a Go module (`replace omnidb-server => ../go-server`) to
  share its `vcsrepo` package, and both depend on go-git (pure Go, no cgo); a few indirect dependencies
  (`golang.org/x/*`) moved up with it. `AGENTS.md` notes that a `-d` directory must already exist, which matters for
  the sandboxed macOS build.
- Keyboard shortcuts reworked. Defaults now follow each platform's own conventions (`Mod` = Cmd on macOS, Ctrl on
  Windows/Linux): inner tabs open/close with `Mod+T` / `Mod+W` (in the Snippets section the same keys create/close a
  snippet tab), connection tabs with `Mod+Shift+T` / `Mod+Shift+W` (closing asks for confirmation), `Ctrl+Tab` /
  `Ctrl+Shift+Tab` cycle connection tabs, `Mod+Enter` runs the query, `Mod+Shift+Enter` the statement at the cursor,
  `F7` / `Shift+F7` Explain (Analyze), `Mod+.` cancels, `Mod+Shift+F` formats SQL. New configurable shortcuts: run
  statement at cursor, command history, export, fetch more/all, commit, rollback, section navigation and toggling
  the navigation tree / properties panel (these used to be fixed native menu accelerators, so they now work in
  server mode too and can be rebound). Settings > Shortcuts is grouped into Global / Tabs / Query editor / Snippets
  sections, every entry has a reset-to-default button (plus "Reset all"), a shortcut can be cleared with Backspace,
  and a combination already used by another action is refused. Only non-default shortcuts are stored, so earlier
  automatically saved defaults are replaced by the new ones. Shortcuts now fire even while an editor has focus and
  match physical letter/digit keys, so Option-combinations on macOS and non-US layouts work. Translated in all nine
  languages.

- SQL formatter rewritten (the button/menu entry "Indent SQL" is now "Format SQL" in all languages, with a magic-wand icon instead of the indent glyph): it now understands nesting — subqueries become indented blocks, CTEs
  (`WITH`), `CASE ... END`, `ON CONFLICT`, `INSERT ... VALUES`, `UPDATE ... SET`, `CREATE TABLE` column lists and
  `ALTER TABLE` actions are laid out per item, `AND`/`OR` break only in `WHERE`/`HAVING`/`JOIN` conditions (never
  inside `BETWEEN`), statements are separated by a blank line, and `$$ ... $$` bodies, `E'..'` strings, `::` casts,
  `->>`-style operators, parameters (`:p`, `$1`, `@v`), `[ms sql idents]` and non-ASCII identifiers are handled
  correctly. The indent character/size, comma style and keyword case settings are all honoured, and two new
  settings were added: **SQL Layout** (block / compact) and **AND / OR Position** (leading / trailing); the
  **Ruler Column** is now also the width above which long parenthesised lists are wrapped. New defaults are
  trailing commas and UPPERCASE keywords; users who still had the old default pair (leading commas, preserved
  case) are moved to them once on startup. Translated in all nine languages.

- Command History context menu: the entry is now "Open Content In New Query Tab" and opens the selected command in a
  new query tab instead of overwriting the editor of the current one.
- Connecting to a database (and restoring saved connection tabs) no longer opens a Console panel automatically;
  only the query tab is created. A Console tab can still be added on demand from the "+" menu.
- SQL tab: the query result summary (rows, execution time, start time) moved from the toolbar next to the run buttons
  into the result tab strip, right after the Explain tab, before the explain-mode toggle.
- jQuery, moment and the vendored daterangepicker plugin are gone from the frontend. The Console/Command History
  time-range filter is now a small dropdown (`time_range_picker.js`) with the same presets plus a custom range:
  days from a `vanilla-calendar-pro` calendar, start/end hours from two native time inputs (the calendar itself
  can only hold one time of day). The presets are translated in all nine languages (the button label used to
  stay English), and the picker follows the light/dark theme. `execAjax` now uses `fetch` instead of `$.ajax`
  (same request format; abort, offline and error handling unchanged).
- Command History buttons (SQL tab and Console tab) use a history icon (clock with a back arrow) instead of a list
  icon. The history filter's label is now the short "Time range:" / "Období:" (translated everywhere) instead of
  "Select a daterange:", its range button has rounded corners on both sides again (it was squared on the left), the search box now sits on the same
  line with a "Search commands:" label (was "Command contains:", with the box wrapping underneath), and the range
  dropdown opens directly below its button instead of a few rows lower. The history dialogs' toolbar is reordered
  (Refresh and Clear list on the left, First/Previous/Next/Last as icon-only buttons with the text as tooltip on the
  right), the dialogs follow the window width continuously instead of jumping between Bootstrap's `modal-xl` steps, and the
  dark theme no longer draws a border and background box around the whole dialog content.
- Command/Console History grids: every column but the SQL command is now sized to its content (the command takes all
  the remaining width; previously spare space was split between all columns), and in Command History the Status
  column moved to the end. The grid supports this through two new column options, `fitContent` and `grow`. The
  search box sits on its own line below the time range.

### Fixed

- Long-running sessions: the app database now waits up to 10 s for a lock instead of failing at once with
  "database is locked" (requests, the scheduler and polling each open their own connection), and re-opening a
  console tab after sleep or a dropped VPN checks the old connection with a timeout instead of hanging on it.
- Reverse proxies that forward their own host name no longer get `421 invalid host` from a loopback-bound server:
  the new `OMNIDB_ALLOWED_HOSTS` environment variable lists extra accepted `Host` values (issue #8).
- Permissions: the PUBLIC pseudo-role is now shown in lower case (`public`) in the role lists and column titles.
- Opening a connection to a host that does not answer (a dead VPN, a firewall that drops packets) now gives up
  after 5 seconds with an error instead of leaving the spinner running for the operating system's own timeout.
- Monitoring: a custom unit of type Grid broke every dashboard refresh after its first load with "Invalid or missing
  request data." (for all units refreshed in the same request, not just the grid) — the refresh request now accepts
  the grid's echoed row data instead of rejecting it.

### Security

- Dependency updates for open Dependabot alerts: `excelize` 2.11.0 → 2.11.1 (XLSX import panics/DoS), Echo (indirect,
  via Wails) → 4.16.3, and the frontend toolchain `vite` → 6.4.5 and `source-map-js` → 1.2.2. Two Echo advisories
  (rate limiter `X-Forwarded-For` bypass, reverse proxy `X-Real-IP`) have no upstream fix yet; OmniDB uses no Echo
  middleware, so they are not reachable.
- Version control: reading or writing definitions no longer follows a symlink inside the repository folder to a
  location outside it (a repository pulled from elsewhere could otherwise make an export write outside the folder).

## [5.4.3] - 2026-10-02

### Fixed

- The "+" connection menu in the Database section now lists just the connection name with the database-type icon
  and an environment colour dot; the connection string / host details moved to a hover tooltip.
- SQL editor tabs in the Database section now autosave: a new tab, its title and its text are persisted (new
  `/save_tab/` route, debounced 0.5 s after every change) instead of only when a query was run, so they survive
  a restart; the last selected query tab is remembered and re-selected on startup.
- Desktop View menu now also lists Monitoring (Cmd/Ctrl+Shift+M) and Permissions (Cmd/Ctrl+Shift+P), matching
  the section rail; translated in all menu languages.
- The database tree's "selected DB" / "Active database" line is now one short, translated label (`tree.selected_db`)
  in every engine; in PostgreSQL it is filled in as soon as the tree loads (it used to stay blank until the
  database was changed) and switching database no longer rebuilds the line, which also dropped the autocomplete switch.
- Result grids now re-fit their columns whenever the window/pane is resized: columns shrink back as well as grow
  (a result with few columns no longer keeps a needless horizontal scrollbar after the window gets narrower), and they account for the vertical scrollbar appearing once rows render, so
  a permanent horizontal scrollbar a few pixels wide no longer shows up (also in the Properties grid below the tree;
  the collapsed table borders made the table half a pixel wider than its columns).
- Running the first query in a tab no longer makes the whole Database section grow scrollbars: the toolbar's
  result summary needs two lines, so the toolbar got 20 px taller after the query while the result pane's
  (pixel-computed) height stayed the same; the summary now always reserves its two lines, and the Database section itself no longer shows scrollbars at
  all (its trees, editors and grids scroll internally), like the Snippets section.
- A newly added SQL editor tab now gets keyboard focus immediately, so you can type without clicking into it first.

## [5.4.2] - 2026-10-01

### Changed

- Removed unused files: the bundled Roboto/Roboto Mono fonts (3.2 MB, never referenced by any CSS), unreferenced
  vendored CSS (`Aimara.css`, `daterangepicker.css`, `font-awesome.min.css`) and cytoscape sources
  (`foograph.js`, `layout.js`), a stray `.directory` file, and `docs/assets/dashboard.png`; the website's
  JSON-LD `screenshot` now points to `assets/screenshot.webp`; `docs/assets/net.png` was losslessly optimized.
- `SECURITY.md`: made explicit that security fixes are released only for the latest version; older versions are
  not patched.
- Dependency updates (minor/patch): Go — `pgx/v5` 5.11.0, `go-sql-driver/mysql` 1.10.1, `go-mssqldb` 1.11.2,
  `firebirdsql` 0.9.21, `modernc.org/sqlite` 1.60.1, `golang.org/x/{crypto,net,sync,text}`, Wails 2.16.0 (including the CLI version pinned in the `Makefile` and
  the Linux build Dockerfile);
  frontend — `bootstrap` 5.3.8, `moment` 2.31.0, `lucide-static`, `simple-icons`, `sass`, `@types/node`.
  Vite 8 and jQuery 4 (major versions) are intentionally not adopted yet.
- macOS build now targets macOS 13.0 explicitly (`MACOSX_DEPLOYMENT_TARGET` in the `Makefile`, `LSMinimumSystemVersion`
  in the Info.plists): the Go toolchain already emits code for macOS 13, so the old 10.13 minimum was inaccurate and
  made the linker warn about a version mismatch.

### Fixed

- Explain and Explain Analyze in a PostgreSQL Query tab showed an empty Explain view: they send the query with
  `v_all_data` set, and the native long-polling handler treated any such request as "fetch the rest of an
  already-open result set" — finding no cursor, it answered with an empty result. A mode-0 request is now always
  a fresh run (fetch-more/fetch-all, modes 1/2, are unchanged).
- The Edit Data error dialog (failed insert/update/delete) showed its markup as literal text
  (`<b>Command:</b> … <br/>…`) since `showAlert` stopped rendering HTML; the command and the database message are
  now HTML-escaped and rendered as intended.
- Logical replication tree: a publication that is not "All Tables" had no "Tables" node any more — the frontend
  still compared the flag with the string `"False"` from the Python days, while the Go backend sends a boolean.
- `omnidb-server` in server mode now creates its app database at startup, so a fresh install prints the one-time
  admin password immediately instead of only after the first (necessarily failing) sign-in attempt.
- Website: every screenshot in the documentation was replaced with one taken from the current version of the
  application (English UI, 61 images; the old 2018-era ones are gone) and screenshots were added to the chapters
  that had none (Welcome page, connections, Query tab, Console, Snippets, Settings, Monitoring, Notify,
  Connected Users, Permissions, plans, graphs, autocomplete…). The SSH Console screenshot was dropped rather than
  replaced.
- Website: the Roles and Permissions chapter was rewritten for the 4.5 Permissions section (Show SQL, default
  privileges, ownership, Who Has Access, Clone/Rename/Export, role filter, bulk grants, PostgreSQL 16 membership
  options, direct-vs-inherited checkboxes); the Console Tab chapter no longer claims a "green check" and
  Ctrl-Up/Ctrl-Down history shortcuts that do not exist (the history window has a right-click menu instead);
  Explain Analyze is documented as `EXPLAIN (ANALYZE, BUFFERS)`; `docs/llms-full.txt` re-synced for both chapters.
- Switching the PostgreSQL database in a connection tab no longer inserts a second, oversized DBMS logo
  into the tab title (the tab already shows the icon; only the text is updated now).
- Website: the homepage light/dark screenshot slider no longer sits in a bordered, rounded, shadowed frame — the
  screenshots blend straight into the page background, and the aspect ratio matches the new screenshots.
- Website: the homepage install commands span the full card width, the copy button only appears on hover (overlaid
  on the right edge, always visible on touch devices), and the Homebrew command drops the unnecessary `--cask`.
- Website: the homepage "Install OmniDB" section now shows Homebrew and winget side by side, with the GitHub
  Releases card full-width underneath and its downloads as icon buttons in a row (stacked on narrow screens).
  The redundant "Download for …" / "Intel Mac?" / "GitHub" button row below it, the small verification note and the
  now-unused `download-links.js` were removed.
- Website: the homepage footer no longer has the separate "Maintained and revived by …" line; the author link now
  sits on the name in the copyright line.
- Website: the ".NET" badge next to the logo in the top bar is hidden on narrow screens (≤ 520 px), where it did not fit.
  The mobile menu button in the top bar no longer gets squeezed narrow and now looks like the language/theme buttons
  (background and border only on hover).
- Website: the homepage now mentions that the macOS app runs in the App Sandbox (in the "Actively Hardened" card).
- Website: the homepage tagline now says the project is "actively developed" (not "revived") by the author of
  PgArachne "and other tools", the latter linking to the author's projects page.
  The other "revival"/"revived" wording on the homepages (page title, headline, meta/Open Graph/JSON-LD
  descriptions, footer), the installation guide and the web manifest was reworded the same way; the project
  history pages keep it, since they describe the actual 2025–2026 history.
- Website: the installation guide's download list now links each archive/installer file name to its GitHub
  download, and the "not yet verified on real hardware" note and the installer's explanatory parenthetical were
  removed.
- Website: the SSH tunnel images on the "Creating Users and Connections" page no longer have a border, rounded
  corners, shadow or dimming — they sit directly on the page.

## [4.5.1] - 2026-09-30

### Added

- Permissions section: the three columns (roles, memberships, objects) can be resized by dragging the thin handle
  on their right edge — within a minimum and maximum (200–600 px; the objects tree up to 1400 px, since it is
  the one that benefits from width). The widths are remembered (also across role switches) and a double-click
  on a handle resets that column to its default.
- Permissions section: a collapsible "Show SQL" box in the create/alter role, add membership, grant/edit
  privileges and default-privileges dialogs shows the exact statements the current form values would run
  (built by the same server code as the real call, nothing executed, passwords masked) and keeps them up to
  date as the form changes; the statements can be copied.
- Permissions section: bulk grant/revoke. For tables, sequences, functions and procedures the "Add Object
  Privilege" dialog has a "Scope" choice, "All ... in the schema", that runs `GRANT`/`REVOKE ... ON ALL
  ... IN SCHEMA` (affects existing objects only).
- Permissions section: default privileges (`ALTER DEFAULT PRIVILEGES`). Every database in the Objects column
  gets a "Default privileges" folder listing the defaults that involve the role, as grantee or as the creating
  role; add, edit (grants/revokes just the ticks that changed) and remove them per creator role, schema
  and object kind (tables, sequences, functions, types, schemas).

- Permissions section: object ownership. Every database in the Objects column gets an "Owned objects"
  folder listing what the focused role owns there (schemas, tables, views, sequences, functions, types, ...,
  capped at 1000), and any object's context menu has "Change Owner" (`ALTER ... OWNER TO`, with the SQL box).
- Permissions section: dropping a role that still owns objects or holds privileges no longer just fails with
  PostgreSQL's "cannot be dropped because some objects depend on it". The drop dialog lists per database what
  the role owns and holds, asks which role takes over its objects, and then runs `REASSIGN OWNED` and
  `DROP OWNED` in every affected database (in that order, so nothing is deleted) before `DROP ROLE`; the SQL
  box shows the whole sequence.

- Permissions section: "Who Has Access" in the context menu of any object in the Objects column — the reverse
  view, listing every role that can do something with that object and why (owner, direct grant, inherited
  through a membership, superuser), plus PUBLIC, with grant-option marks. Answers come from PostgreSQL's own
  `has_*_privilege` functions, so they match what the server really allows; roles that only have what PUBLIC
  gives everyone are left out, superusers fold into a collapsed group, and clicking a role makes it the active
  role.

- Permissions section: "Clone Role" in a role's context menu creates a new role with the source's attributes
  and, optionally, its direct memberships and its direct object privileges in every database (found via
  `pg_shdepend`, so databases where it holds nothing are never opened). The password is not copied; one can
  be set in the dialog. Default privileges, owned objects and per-role settings are not copied. The SQL box
  shows the whole plan per database.

- Permissions section: "Export Permissions" (one role) and "Export Permissions of All Roles" in a role's
  context menu produce a copyable SQL script that recreates the permissions: `CREATE ROLE` (attributes only),
  memberships, direct object privileges and default privileges, each database's statements under its own
  header. Each section can be switched off and the script regenerates, and "Save as file…" stores it through
  the native Save dialog in the desktop app (a download prompt in the browser), the same flow the DBML export
  uses — now shared in `export_file.js` / `writeExportTextFile`. Passwords, PUBLIC's grants, ownership
  and role settings are not exported; default privileges are exported with the role they are granted to.

- Permissions section: the roles column has a filter — a name search plus a kind selector (all, users that can
  log in, groups, superusers, roles whose `VALID UNTIL` has passed) — and marks superuser and expired roles
  in the list; the Objects column has a database/tablespace name filter that survives switching roles.

- Permissions section: "Rename Role" in a role's context menu (`ALTER ROLE ... RENAME TO`, with the SQL box).
  Grants, memberships and ownership follow the role; the dialog warns that PostgreSQL clears an md5 password on
  rename.

- Permissions section: PostgreSQL 16+ membership options. The "add membership" dialogs get `INHERIT` and
  `SET` choices (server default / yes / no; shown only on servers that support them), direct memberships
  show "(no inherit)" / "(no SET)" next to "(admin option)" — in both the "Member of" and the "Members" list
  — and "Edit Membership Options" changes a membership's admin/INHERIT/SET options in place (a repeated
  `GRANT` with all three explicit, so the admin option can be turned off as well). Role DDL, the role
  export and "Clone Role" now reproduce a membership with its options spelled out on those servers.

### Changed

- The folders in the Permissions section's Objects tree use the same names as the Database section's tree (plural:
  "Tables", "Views", "Schemas", "Sequences", "Functions", "Procedures", "Materialized Views", "Types",
  "Domains", "Foreign Data Wrappers", "Foreign Servers") instead of the singular type names, which stay in the
  type pickers of the dialogs. The object kinds of default privileges (list entries and the dialog's kind
  picker) take their names from the same keys.
- Permissions section dialogs for a function or procedure (edit privileges, change owner, who has access) show
  only its name in the header, without the argument list, so the title fits.
- The icon in a dialog header sits closer to the title text (it had an 8px margin on top of the header's own
  10px flex gap, 18px in all).
- The Permissions section's Objects column now uses the same icons and colours as the Database section's tree
  for databases, tablespaces, schemas, tables, views, functions, etc. and for their "Tables"/"Functions"/...
  folders. Role icons (including PUBLIC) share the same colour. Indirect (inherited) memberships are now shown in italics with a faded icon, so they
  stand out from direct ones; the same goes for objects in the Objects column that have no privilege of their own.
- The Permissions section's "add membership" dialogs ("Member of" and "Members") now allow picking several
  roles at once; click rows to toggle them. With PUBLIC selected, the "Members" list now shows every role
  (they all implicitly get PUBLIC's privileges) instead of the "not a member of any role" message.
- The Permissions section's dialogs (add membership, grant/edit privileges, role attributes, password) now keep one
  fixed width at any window size instead of jumping between Bootstrap's breakpoint sizes, shrinking only when the
  window is narrower than that.
- The object privileges dialog (Permissions section) now lets you grant a privilege directly even when the role
  already inherits it: the checkboxes reflect the role's own direct grants, while inherited privileges stay
  listed with an "Inherited from" hint, so a privilege can be kept after removing the membership it came from.
- The object privileges dialog now shows the object's name with its tree icon in the dialog header; its confirm
  button reads "Save" instead of repeating the object's name. The other Permissions dialogs (create role, alter
  attributes, change password, add membership, add object privilege) likewise get a header title, and their
  confirm button reads "Save".

## [4.5.0] - 2026-09-29

### Added
- Multi-language UI support: English, Czech (Čeština), Spanish (Español), Portuguese (Português),
  German (Deutsch), French (Français), Italian (Italiano), Japanese (日本語) and Korean (한국어), selectable in Settings > Appearance >
  Language (Automatic first, then the Latin-script languages sorted alphabetically by native name:
  Čeština/Deutsch/English/Español/Français/Italiano/Português, then 日本語/한국어), working identically in desktop
  (Wails) and web-server mode. "Automatic" resolves the browser/OS locale via the
  `Accept-Language` header, falling back to English for any unsupported language — both for the
  authenticated workspace and the pre-login page. New `go-server/i18n` package (flat-key JSON
  catalogs per language, `{name}` placeholder interpolation, Czech-aware plural forms via `Tn`),
  a new `language` column on `OmniDB_app_userdetails`, and a matching client-side `frontend/src/
  i18n.js` (`t()`/`tn()` plus a `data-i18n[-title|-placeholder|-aria-label|-alt|-label]` attribute
  convention for static markup). Covers the full login page, workspace shell, Settings, Connections
  management, the SQL console (including `\?`/`\dt`/`\d`/`\du`/`\l`/`\df` help/output text and test-
  connection results), Query/Console/Edit Data/Monitoring tabs, the Notify and Snippets panels, the
  Welcome screen, and all seven database-engine tree context menus (PostgreSQL/MySQL/MariaDB/Oracle/
  MSSQL/Firebird/SQLite share one common translation key set for their ~200 identical DDL actions),
  the onboarding tutorial walkthrough (including fixing several longstanding copy typos — "conntion",
  "priviledges", "managemnet", "identation" — found while translating it), the Manage Users dialog,
  the monitoring units grid and its Play/Pause/Refresh controls, the terminal tab, the autocomplete
  popup's result counter, and the remaining .pgpass/password-prompt dialogs. DBMS/format/technology
  proper nouns (PostgreSQL, MySQL, CSV, JSON, ...) and CSV codepage identifiers are deliberately left
  untranslated. Changing the language reloads the page rather than re-rendering live, matching how
  much of the static shell is server-rendered.
- Desktop (Wails) app: the native macOS menu bar (the OmniDB/View/Help menus — About/Settings/Quit,
  Welcome/Connections/Database/Snippets/Toggle Database Tree/Toggle Properties-DDL Panel, Getting
  Started/Keyboard Shortcuts/Visit omnidb.net/GitHub Repository) is now localized into the same
  nine languages as the web UI, using the signed-in user's stored language preference and
  switching live (no restart needed) when it's changed in Settings. The native menu keeps its own
  small translation catalog in `wails-app/menu_i18n.go` — `wails-app` and `go-server` are separate
  Go processes/modules, so it can't import `go-server/i18n` directly. The very first menu (built
  before login, while go-server is still starting) falls back to a best-effort guess from the OS
  locale (`LC_ALL`/`LC_MESSAGES`/`LANG`), then gets corrected once a workspace page is served, via a
  new loopback relay (`go-server/notify_language.go` → `wails-app/savedialog.go`'s new
  `/notify-language` endpoint) that mirrors the existing save-dialog/.pgpass-picker relay pattern.
  The native Edit and Window menus (Undo/Cut/Copy/Paste, Minimize/Zoom/Full Screen, ...) stay in
  English — they're whole native OS-role menus whose item labels are hardcoded inside Wails' own
  vendored Objective-C, with no supported way to override them per-item.
- PostgreSQL database tree node: a new "Export as DBML" context-menu action generates a full DBML
  (Database Markup Language) document for the database — every table, column, data type, PK/unique/
  foreign-key constraint, index and comment — via a single pure-SQL introspection query adapted from
  the [pg_dbml](https://pg_dbml.80.cz) project, then saves it as `<database>.dbml`: through the same
  native Save dialog the Query tab's Export feature already uses in the desktop app, or a
  Download/Cancel prompt in the browser (Cancel discards the generated file immediately rather than
  leaving it for the temp-folder's 24h cleanup sweep).
- A new "Permissions" section (PostgreSQL only for now) — a Finder/Miller-columns style role and
  privilege browser, reachable from its own left-rail icon. Column 1 lists every server role
  (PUBLIC included, as a synthesized pseudo-role) with direct-execute Create/Alter Attributes/Drop
  Role forms and the existing Change Password action; column 2 shows the focused role's full set of
  memberships — every ancestor it has, direct or indirect, in one flat list (direct rows in normal
  text, inherited ones greyed out) — editable via grant/revoke, plus that role's own direct
  object-level privileges. Column 3 is a tree of the focused role's *effective* privileges — its own
  direct grants plus everything inherited through its memberships and PUBLIC: every database and
  tablespace on the server (greyed out where the role holds nothing), and, expanded lazily per
  database over its own connection (independent of whichever database the connection tab itself is
  on), that database's schemas, tables, views, materialized views, sequences, functions,
  procedures, types, domains, foreign data wrappers and foreign servers. A row's detail dialog
  shows each valid privilege as a checkbox — checked+enabled means held directly (uncheck to revoke),
  checked+disabled+"inherited from: ..." means held only through inheritance (not revocable there,
  only by making the source role active and revoking it), unchecked means not held at all (check to
  grant it directly) — and a "+" button adds a new object to grant on. Other database engines show
  the section's existing "not yet supported" messaging, matching Notify/Connected Users. Its UI
  strings (and the rail tooltip) are translated in all nine UI languages — they initially shipped
  in English and Czech only, so every other language showed the whole section in English.

- `omnidb-server --set-password <user> [-d <homedir>]` sets an OmniDB user's password directly in
  the app database and exits, without starting the server — the simple way to set a real admin
  password before first sign-in, or to recover a server-mode install whose one-time initial admin
  password was lost. The password is prompted for twice with echo off (or read from the first line
  of stdin when piped, for scripts), never taken from the command line where `ps`/shell history
  would expose it; minimum 8 characters; refused together with `-A` (the desktop app signs in
  automatically). The first-start log line now points to it.

- A new "Connected Users" section (own left-rail icon, sharing the connection tab strip with
  Database/Monitoring/Notify/Permissions) lists the live sessions of the selected connection —
  PostgreSQL (`pg_stat_activity`), MySQL/MariaDB (process list), Oracle (`v$session`), SQL Server
  and Firebird (`mon$attachments`) — with engine-specific columns, an optional "Show system
  processes" toggle (PostgreSQL/Oracle), a query-text pane with "Open in a new Query tab"
  (PostgreSQL/MySQL/MariaDB) and a right-click Terminate action. Replaces the old per-engine
  "Backends"/"Process List"/"Sessions" tree items and their inner tab.
- The window title (and, in the desktop app, the native title bar) now reads "OmniDB - <section>",
  following the active left-rail section; the desktop View menu gained the missing Notify and
  Connected Users entries.

### Changed
- Database panel's Query tab: the draggable splitter between the SQL editor and the query results
  now sits below the action toolbar (Run/Run Statement at Cursor/Indent SQL/...) instead of directly
  under the editor, so dragging it no longer drags the toolbar along with it. Matches the Console
  tab's layout, which already had the splitter in this position.
- Settings > Appearance now lists Language first, then Theme, then Font Size (previously Theme/Font
  Size/Language), and the Language dropdown sizes to its content instead of stretching across the
  whole settings pane. The language options themselves are sorted alphabetically by native name
  (Automatic stays first as it isn't a language).
- The left navigation rail's icons (Welcome/Connections/Database/Notify/Snippets/Getting
  Started/Account/Settings) can no longer be drag-reordered — their order is now fixed, matching how
  every other part of the rail already behaves.
- Desktop (Wails) app: the window now reopens at the size, position and maximised/restored state it
  had when last closed, instead of always maximising on launch. The geometry is saved to
  `~/.omnidb/omnidb-app/window_state.json` (or the `-d`/`--homedir` override's equivalent path) when
  the window closes; a first launch (nothing saved yet) still maximises, as before.
- App icon regenerated as a proper multi-resolution set instead of a single low-resolution image:
  `deploy/macosx/mac-icon.icns` was one 256×256 icon (13KB) and is now a full icon family covering
  every size macOS actually renders it at, from the Dock down to a tiny Finder list row; the
  derived `wails-app/build/appicon.png`/`appicon-appstore.png`, the Windows `icon.ico` and the
  browser/tab `favicon.ico` were all regenerated from it to match.
- Monitoring Dashboard moved out of the Database connection's own tab strip into its own left rail
  section (between Database and Notify), so it no longer competes for space with Query/Console tabs
  and is reachable without a connection tab needing to be open on the right inner tab first. Every
  monitor unit now starts paused when the dashboard loads instead of polling the database
  immediately, and the dashboard toolbar gained "Enable All"/"Pause All" buttons to start or stop
  every unit for the selected connection at once, on top of each unit's own Play/Pause button.
  "Manage Units" is no longer a modal dialog: it's now a persistent, toggleable side panel that
  slides in between the left section rail and the dashboard itself, matching how the Connections
  sidebar looks and behaves — a plain drag-to-reorder list with add/remove ("+"/"−") buttons in its
  own footer, instead of a modal grid with a one-way "include" action. Each unit has a single
  checkbox that shows or hides it (hiding stops it and removes its card, same as the card's own "×",
  but keeps its custom refresh interval for next time), dragging a row persists a new display order
  the dashboard itself now follows, and a unit can no longer end up shown twice. A custom unit is now
  worked with via a right-click context menu (Edit/Delete) or a double-click to jump straight to its
  SQL editor, instead of separate inline icons on each row; the "+" footer button opens the same "New
  Unit" editor. Each row also used to have its own drag-handle icon; removed, since no other
  draggable list in the app (Connections included) has one either, and the whole row was always
  draggable regardless. The side panel's width is now also drag-resizable, via the same kind of
  splitter strip the Connections sidebar already uses, instead of being stuck at a fixed 260px, and
  has the same white-in-light/dark-panel-in-dark background as that sidebar instead of sitting
  transparent over the dashboard's own background, with no border of its own either (it briefly had
  one right next to the splitter's own line, doubling it up) -- matching both Connections and Notify's
  side panels. The dashboard's
  own toolbar (Refresh All/Enable All/Pause All/card-size picker) stays fixed in place while only the
  chart grid scrolls beneath it, and gained a new icon-only first button that toggles the side panel
  open or closed — "Manage Units" now only exists as that button's tooltip, not as visible label text,
  and the icon itself is the same sidebar-toggle glyph macOS apps like Mail and Safari use for their
  own collapsible sidebar. The card-size picker's `<select>` was also shorter than the buttons beside
  it, through three rounds of fixes: a CSS specificity fix (`select.omnidb__monitor-unit-width-select`
  instead of the bare class, so this app's own `.form-control, .form-select` theme rule could no
  longer win the cascade and silently reapply its own padding) got the padding to genuinely match, but
  a visible gap remained -- `<select>`'s `line-height` turns out to be flatly ignored by this rendering
  engine regardless of any declaration's specificity, computing back as the browser default (`normal`)
  no matter what, while the buttons' own `line-height` (from Bootstrap's `.btn` rule) is honored, so
  the two boxes' content heights diverged by exactly that difference. Padding and line-height can
  therefore never fully equalize a `<select>` and a `<button>` on this engine; the select now gets an
  explicit `height` (which, unlike `line-height`, a `<select>` does respect) pinned directly to the
  buttons' own computed height instead. The dashboard's unit cards now lay out on a responsive grid
  instead of a fixed two-per-row Bootstrap layout, fitting as many cards as actually have room — one
  per row on a narrow window, four or five side by side on an ultra-wide monitor — and a new card-size
  picker (Small/Medium/Large/Full width) in the toolbar controls the minimum width a card is allowed
  before the grid wraps to fewer columns, so "just one big chart" or "several narrow ones" are both
  just a picker choice away instead of a fixed column count that can't use extra screen space. The
  choice is remembered (per browser) for next time. A card's chart no longer scrolls internally
  either — its legend area had a fixed height too short for a legend that wrapped onto more than one
  line, which only showed up as a stray inner scrollbar on some units rather than the card simply
  growing to fit. A custom unit's own dashboard card also gained an edit button (revealed on hover,
  next to the existing "×", built-in units don't get one since they have no SQL to edit) that jumps
  straight to its SQL editor, instead of having to find it again in "Manage Units" first.
- Documentation website (all seven languages — en, cs, de, es, fr, it, pt — plus `docs/llms.txt`,
  `docs/llms-full.txt`, `docs/sitemap.xml`) brought up to date with what ships: new chapters
  Desktop App, Settings and Languages, Snippets, Notify, Connected Users, Roles and Permissions, and
  Security and Multi-user Server (added to every page's sidebar and to the sitemap); the Monitoring
  Dashboard chapter rewritten for the Monitoring section; Managing Databases, Writing SQL Queries,
  Managing Table Data, Additional Features, Creating Users and Connections, Installation (Windows
  installer), Introduction and the landing page updated; the OmniDB Config Tool note now lists every
  real `omnidb-server` option; the reverse-proxy example forwards a loopback `Host` header (a
  loopback-bound server answers anything else with 421). `llms-full.txt` is now regenerated from the
  HTML pages. Other languages still to be translated from it.

### Fixed
- Documentation website: pages with a long line in a code block (Deploying omnidb-server,
  Installation, Monitoring, Config Tool, ...) scrolled the whole page sideways instead of just the
  code block (the content column is a flex item and needed `min-width: 0`); every translated page's
  `hreflang` alternates now point at the right language (non-English pages pointed their `cs`
  alternate at themselves, and only en/cs were listed).
- Every Ace editor created before the theme switch ran requested a nonexistent
  `lib/ace/theme-omnidb.js` (404 in the console on every workspace load): the server-rendered
  bootstrap still named the long-gone `omnidb`/`omnidb_dark` editor themes instead of the shipped
  `sqlserver`/`sqlserver_dark`. The explain-plan viewer's dark-background check compared against the
  same stale name and never matched; it now checks the UI theme.
- "Manage Units"' drag handle icon (an unmapped `fa-grip-vertical`) rendered as a solid filled square
  instead of a glyph — this app replaced the Font Awesome webfont with per-icon CSS mask rules
  generated from a curated list (`frontend/scripts/gen-icons.mjs`), and the base `.fas` rule still
  applies `width/height: 1em; background-color: currentColor` even when no per-icon mask rule exists
  for the class, painting a plain box instead of doing nothing. Added `fa-grip-vertical` to the icon
  generator's mapping.
- Checking or unchecking a *custom* monitor unit in "Manage Units" hung, then eventually failed with
  an unhelpful "[object Object]" alert (a raw error object stringified by the default `execAjax`
  error path, meant for developers, reaching the user). `saveMonitorUnitOrder`'s per-unit interval
  lookup queried the custom unit's own table through the plain `*sql.DB` handle while the surrounding
  transaction was still open on the same SQLite connection pool — a self-deadlock, since the query
  and the transaction end up waiting on each other for a connection. It now queries through the
  transaction itself, like everything else in that function already does. Built-in units were
  unaffected (their interval lookup never touches the database).
- Hiding a monitor unit and then re-showing it moved it to the end of the dashboard instead of
  leaving it where it was. `get_monitor_unit_list` only reported a unit's saved position while it was
  currently shown, so a hidden unit's slot was indistinguishable from "never shown at all" the moment
  it was hidden — "Manage Units"' list sorted it into the alphabetical tail of never-shown units, and
  re-checking it there persisted that end-of-list position. Hidden units now keep reporting their real
  position (their `OmniDB_app_monunitsconnections` row was never touched, only its `hidden` flag), so
  the list keeps them sitting in their old spot and re-checking finds them already there.
- Left navigation rail icons (Welcome/Connections/Database/Notify/Snippets/Getting
  Started/Account/Settings) were missing their hover tooltips. The tab-strip component's tooltip
  logic only shows a tooltip once a tab has shrunk down to an icon-only width (to avoid repeating a
  label that's already visible) — the vertical rail's tabs never carry a label at all, so that
  shrink-triggered class was never set and the tooltip never appeared. Tabs with no label now always
  show their tooltip.
- The autocomplete popup's Functions row had a leftover copy-paste tooltip reading "Indexes" instead
  of "Functions" — found and corrected while adding translations to that row.
- Desktop (Wails) app: the native menu bar's Help > Keyboard Shortcuts item opened Settings but
  always landed on the Appearance category instead of Shortcuts — it tried to trigger a click on an
  `<a href="#config_shortcuts">` link that doesn't exist (the settings panel switches categories via
  a custom `data-category` click handler, not Bootstrap tabs/anchors). It now calls
  `selectSettingsCategory('shortcuts')` directly, the same function the sidebar's own click handler
  uses.
- The "New Monitor Unit" editor tab (Monitoring section > Manage Units > New/Edit Unit) could not be
  closed — clicking its close icon and confirming did nothing. Its fake "editor" object (a stand-in
  for the chart-type `<select>`, since custom units are a plain SQL query now instead of an Ace
  script) had no `destroy()` method, and `removeTab()` in workspace.js calls `tag.editor.destroy()`
  unconditionally whenever an editor is present, with no guard for it being missing — the resulting
  TypeError aborted `removeTab()` before it ever removed the tab. Added a no-op `destroy()` to the
  adapter.

### Known follow-ups (not yet localized)
- A handful of very low-level, rarely-user-visible backend error paths shared by hundreds of call
  sites (`writeBadRequest`'s "Invalid or missing request data.", and the "object does not exist
  anymore, please refresh the tree view" family in the per-engine DDL/properties files) — threading
  a resolved language into those would require touching an impractically large number of unrelated
  call sites for very low practical benefit, since they're internal/defensive paths rather than
  everyday UI text.
- The `docs/` marketing website is a separate, already independently multi-language concern and was
  not touched by this change.

### Security

- Hardened code paths flagged by CodeQL: export-file discard/save now builds its path from the server-side export registry instead of the request string; GRANT/REVOKE privilege keywords come from the allow-list itself; `CREATE ROLE` quotes the role name server-side with `quote_ident()`.
- Saved connection passwords (`OmniDB_app_connection.password`), SSH tunnel passwords
  (`ssh_password`) and SSH private key text (`ssh_key`) were stored in plain text in the app's own
  SQLite database (`omnidb.db`) — readable by anyone who could read that file. Now encrypted at
  rest with AES-256-GCM before being written, using a per-install key held in the operating
  system's own secret store (macOS Keychain, Windows Credential Manager, Linux Secret Service via
  `github.com/zalando/go-keyring`) rather than alongside the database file itself, so the database
  file alone is no longer sufficient to recover them. On a host with no such secret store reachable
  (e.g. a headless Linux server with no D-Bus Secret Service), falls back to a key file
  (`.connection_secret_key`, mode 0600) under `HOME_DIR`. New `go-server/credential_crypto.go`;
  `fetchConnectionsForUser`/`fetchConnectionByID` decrypt and `saveConnection` encrypts at the same
  choke point every other consumer of these fields already goes through
  (`go-server/appdb_connections.go`). Existing installs are migrated automatically and idempotently
  on first startup after upgrading (`migrateAppDB`'s new `encryptExistingConnectionSecrets`
  backfill) — no user action required, no change to how connections are created, edited or opened.
  Once a key file exists it is always preferred over the keyring, so a Secret Service or keychain
  that is unreachable on one launch and reachable on the next can no longer mint a second key and
  leave rows encrypted under the first one undecryptable.
- Security audit (2026-09-26) — fixes, most severe first:
  - **SQL injection through database object names in Edit Data / Query Data** (MySQL/MariaDB, MS
    SQL Server, Oracle, Firebird, SQLite): catalog column names were verified to exist but then
    spliced into the auto-executed `SELECT`/`UPDATE`/`INSERT`/`DELETE` and `ORDER BY` text
    unquoted, so a lower-privileged database user could create a column whose *name* was SQL (e.g.
    a stacked `ALTER SERVER ROLE sysadmin ADD MEMBER ...` on MS SQL Server) and have it run with the
    privileges of whoever opened Edit Data or "Query Data" on that table. Every identifier is now
    quoted per engine (`quoteEditDataColumn`), in the tree's SELECT/INSERT/UPDATE templates too, and
    Oracle's already-quoted display names are no longer double-quoted. Out-of-range row/column
    indexes in an Edit Data save no longer panic the whole server process (bounds checks, plus panic
    recovery on every long-polling worker goroutine).
  - **Desktop shell relay had no authentication**: the Wails process's loopback helper server
    (`/pgpass-resolve`, `/save-file`, `/open-url`, ...) accepted requests from any local process or
    OS user — `/pgpass-resolve` returned plaintext `.pgpass` passwords — and web pages could fire
    blind POSTs at it. It now requires a per-launch random secret passed only to go-server
    (`OMNIDB_RELAY_TOKEN`), a matching `Host` header and `POST`; go-server's `/internal/shutdown/`
    requires the same secret instead of accepting any request (a web page could kill the backend).
    The shell also accepts only the first, `127.0.0.1`-bound ready line and renders startup log
    lines as text, not HTML.
  - **XSS from database-controlled text**: query-result and monitoring column headers, autocomplete
    entries, tab titles (including titles restored from saved tabs), SSH terminal entries of other
    users' public connections in the "+" menu, snippet/group names in menus and the user-management
    form rendered names as HTML. All now render as text or are escaped for their context; the chart
    legend is built from DOM nodes instead of a sanitized HTML string.
  - **Other users' exports were downloadable**: `/static/temp/` served a directory listing of every
    user's export files, and exports had guessable timestamp names. Exports now get random names,
    are tied to the user who created them (download, native save dialog and discard all check it),
    are written `0600`, and only regular files are served.
  - **Public connections leaked their owner's secrets**: a non-owner could `test_connection` a public
    connection with their own host/port and have the stored password sent there (a rogue PostgreSQL
    server can ask for it in cleartext) — non-owners are now always tested against the stored
    target; and connection strings with embedded passwords are now masked for non-owners.
  - **MySQL/MariaDB DSN injection**: the connection was opened from a `fmt.Sprintf` DSN, so a database
    name like `x?allowAllFiles=true` enabled driver options — letting a rogue server read any local
    file via `LOAD DATA LOCAL INFILE`. Now built from `mysql.Config`, `AllowAllFiles` forced off.
  - **Server mode (`-H`/multi-user)**: SQLite connections (files on the *server*) are
    superuser-only and can't point into OmniDB's own data directory (which held every user's
    password hash and connection rows) or use `file:` URIs; PostgreSQL connection strings can't use
    file-reading parameters (`passfile`, `sslkey`, `sslrootcert`, `service`, ...); a new install gets a
    random initial `admin` password printed once to the log instead of `admin`/`admin` (desktop mode
    unchanged); sign-in is locked for 15 minutes after 10 failures per username or client address,
    and unknown usernames take as long to reject as known ones.
  - **Sessions outlived user changes**: deleting a user, demoting a superuser or changing a password
    had no effect on already-open sessions for up to 14 days. Deletion now ends all the user's
    sessions, demotion applies immediately, and a password change ends every other session.
  - **HTTP hardening**: `Host` allowlist while bound to loopback (DNS-rebinding protection); CSRF
    now enforced on every non-GET method and no longer skipped for the desktop-only fetch() routes;
    64 MB request body limit and header read timeout; `X-Content-Type-Options`, `X-Frame-Options`/
    `frame-ancestors` and `Referrer-Policy: no-referrer` on every response; app token compared in
    constant time.
  - **Authorization gaps**: snippet files could be created inside another user's folder (and were
    then deleted with it); the monitoring "Manage Units" list showed every user's custom units —
    both now scoped to the owner.
  - **PostgreSQL templates**: generated `COMMENT ON` (comment text and constraint/trigger/column
    names), `CREATE AGGREGATE` (`INITCOND`, function names), `CREATE TYPE ... ENUM/RANGE`, FDW/server/
    user-mapping `OPTIONS`, event trigger, subscription, tablespace, extension and database DDL now
    take literals and identifiers from `quote_literal`/`quote_ident`/`regproc` instead of splicing
    raw catalog text, so a crafted comment or option value can't smuggle a second statement into a
    template; object-name newlines can no longer escape a `--` hint comment in any engine's
    templates. Type/domain `GRANT`/`REVOKE` in the Permissions section is schema-qualified (a same-named
    type earlier on `search_path` could receive it instead).
  - MS SQL Server connections no longer disable TLS entirely (`encrypt=disable` sent the login
    password in SQL Server's reversible login-packet obfuscation); the driver default now encrypts at
    least the login.
  - File permissions: HOME_DIR and the export temp folder are created `0700`, `omnidb.db` (and
    WAL/journal files) is chmodded `0600`, and the Wails legacy-data copy writes `0600`.
  - Dependencies/build: `golang.org/x/crypto` 0.55.0 → 0.56.0 (GO-2026-6354/6355, SSH DoS reachable
    via the SSH terminal/tunnel), Go directive 1.26; the Linux release Docker image moves from the
    unsupported Go 1.25 to 1.27 and is always pulled fresh; CI runs `govulncheck` on both modules;
    Wails' frontend install uses `npm ci`.

## [4.4.3] - 2026-09-11

### Changed
- Tab shrinking is now progressive instead of a single icon-only cutoff: as a row of tabs runs out
  of room, each tab first drops its close-button's reserved zone (Zone A), then its trailing
  status-icon zone (Zone D — the loading spinner/checkmark, or a snippet's unsaved-changes dot),
  and only then collapses to icon-only, instead of jumping straight from full width to icon-only.
  Tabs also default to their natural, content-driven width (no more fixed `min-width`/padding
  wasting space around a short label) and only get pinned to an identical explicit width once the
  row actually overflows, so they shrink in lockstep instead of unevenly; a tab regains its
  natural width immediately once it's reselected or the row has room again, instead of staying
  stuck at whatever width it last shrank to (`tabs.js`'s new `recomputeTabShrinkStages`, replacing
  the old single-threshold `ResizeObserver`; `_base.scss`, `_topbar.scss`, `_variables.scss`). The
  status indicator itself is now rendered in its own reserved zone via a new tab `p_status` option
  instead of being crammed inline after the title, so a long, ellipsized name can no longer clip it
  (`tabs.js`, every `tab_functions/inner_*_tab.js`).

### Fixed
- The vertical section-nav icon bar (the Connections/Database/Notifications/... icons along the far
  left edge) had its icons sitting flush against the button's left edge instead of centered — a
  side effect of the tab content-width rework above's `justify-content: flex-start`, which makes
  sense for a text label but not for this bar's icon-only, label-less buttons (`_topbar.scss`).
- Dragging a connection's horizontal splitter (between the DB tree and the query/console panel)
  only resized the left panel; the right side kept its previous explicit width, so it either got
  squeezed into a scrollbar or only picked up the correct size on the next window resize. The right
  panel now resizes in lockstep with the drag, clamped so it can never be squeezed past a 200px
  minimum width (`workspace.js`).
- Tab strip drag-and-drop reordering didn't work in the packaged desktop app's WKWebView.
  `dataTransfer.setData()` is now set on `dragstart`, with live `dragover` reordering on the strip
  itself, mirroring the sidebar connection list's existing drag implementation (`tabs.js`). The
  trailing "+" tab is now pinned — non-draggable, and nothing can be dropped after it.
- Bootstrap tooltips across tabs, the DB-tree "toggle autocomplete"/"explain" switches, and the Edit
  Data column headers got stuck on screen after their tab closed, leaked raw HTML in a few
  connection-form tooltips (dead Bootstrap-4-era attributes no longer picked up), and clipped
  against the tab strip's own scrollable overflow. Replaced with native `title` attributes
  throughout.
- The query/console editor split, the DB-tree width splitter, and a whole-window resize lagged
  until the mouse was released instead of redrawing live during the drag — removed several
  un-cleared `setTimeout` chains and a redundant per-frame height recompute that forced a
  synchronous layout reflow on every animation frame.
- The login screen always rendered light regardless of the OS appearance, and even after picking it
  up at launch it didn't react to the OS theme changing while the dialog stayed open
  (`static/login.html`). Dark-mode rules in `omnidb.min.css` key off a `body.omnidb--theme-dark`
  class rather than `prefers-color-scheme` directly (needed so an explicit Light/Dark choice in
  Settings > Appearance can override the OS), and that class was only ever set once, at page load.
  The login page now applies it on load and keeps it in sync via a
  `matchMedia("(prefers-color-scheme: dark)")` "change" listener, the same pattern the main app
  already uses.
- "Auto" theme could silently stop reacting to the OS appearance changing partway through a
  session. `changeTheme()`'s hook-notification step read `v_connTabControl.tag.hooks.changeTheme`
  unconditionally, which threw on its very first call — right after login, before
  `initHookRegistry()` has populated `.hooks` yet — and aborted `initHeaderActions()` before it ever
  reached the `matchMedia` "change" listener registration below it. Separately, that `MediaQueryList`
  is now kept in a module-level variable rather than a throwaway expression, since some WebKit
  builds (including the WKWebView Wails hosts this app in on macOS) can garbage-collect an
  unreferenced one and silently drop its listener (`header_actions.js`).
- The Connections sidebar showed a bare, truncated "user@:port"-style subtitle for SQLite
  connections instead of the file path — there's no server/port for a file-based connection, and
  `get_connections` echoes the path back as `service`, not `database`/`server`/`port`
  (`connections.js`).
- A connection's environment dot and title shared one truncating block, so a long alias could push
  the environment indicator off-screen instead of only the title itself eliding with "…"
  (`connections.js`, `_topbar.scss`).
- Homebrew's cask formula generator (`scripts/gen_cask.sh`) still used the deprecated free-form
  `postflight do...end` block, printing a deprecation warning on every `brew upgrade`/`install`;
  migrated to the structured `postflight_steps` DSL.

## [4.4.2] - 2026-09-09

### Added
- Drag and drop reordering of the Connections sidebar list (`connections.js`,
  `go-server/appdb_connections.go`). Until now the list was stuck in the order the connections
  happened to be created in; a row can now be dragged to any slot, and the arrangement is stored
  per user in the new `OmniDB_app_connectionorder` table, so it survives a reload and an app
  restart. The order is per user rather than a column on the connection itself: a public
  connection shared by another user can be placed anywhere in your own list without moving in
  anybody else's. Connections created after a reorder are appended at the bottom instead of
  landing somewhere arbitrary, and rows currently hidden by the group filter or the public toggle
  keep their slot instead of dropping out of the saved order. Dragging is disabled while
  connections are being assigned to a group, where the rows are checkboxes rather than a list to
  arrange.
- `.pgpass` support for PostgreSQL connections in the sandboxed macOS app. Under App Sandbox the
  app's `$HOME` is redirected into its container, so the usual libpq lookup of `~/.pgpass` finds
  nothing and the connection fails with `SQLSTATE 28P01`. The password-retry prompt now offers
  "Grant access to .pgpass…", which opens a native file picker with hidden files shown (`.pgpass`
  is a dotfile every OS panel hides by default; a plain HTML file input has no attribute that can
  override that) and remembers the picked file for good via a macOS security-scoped bookmark
  (`wails-app/pgpass_bookmark_darwin.go`/`.m`, `wails-app/pgpassdialog.go`). It grants access and
  nothing else: from then on every connection resolves its own password from that file while
  opening, the way an unsandboxed client would, with no prompt and no password ever put into the
  input (`go-server/pgpass_resolve.go`, `go-server/postgresql.go`). The lookup runs against the
  parsed connection config, so it matches the same entry libpq would, defaults included. Outside
  the desktop app (self-hosted/browser use) nothing changes: the server reads its own `~/.pgpass`
  directly, and the button keeps its older meaning there — read one password out of a file picked
  through a plain `<input type="file">`, for that one prompt (`passwords.js`). Only the single
  password entry matching the connection being opened ever leaves the file — nothing is copied
  into OmniDB's own database.
- "Import connections from .pgpass" button in the Connections panel (`connections.js`,
  `wails-app/pgpassimport.go`) — reads a `.pgpass` file (the same picker as above) and creates a
  new saved connection for each concrete host/port/database/user line, as a bare `connection
  string` with no password stored, relying on the same `.pgpass` lookup at connect time (in the
  desktop app, importing also grants standing access to the picked file, so the imported
  connections authenticate from it straight away). Wildcard
  lines and entries that already match an existing connection (by host/port/database/user) are
  skipped, including duplicates within the file itself.

### Fixed
- Docs site's "Creating Users and Connections" chapter still described the pre-4.x UI: a
  *Connections* popup with a grid and an *Actions* column, a *Users* icon in the top right corner,
  and passwords "stored encrypted" in the user database. Rewritten against the current app in all
  seven languages (`docs/{en,cs,de,es,fr,it,pt}/creating_users_and_connections.html`) — the icon
  rail, the master–detail Connections section, Settings → Account → *Manage Users*, the real
  connection form (Connection Type, Environment, Public, Host Connection Info vs. connection
  string), Test Connection/Connect/delete, the stored-vs-prompted password split (stored ones are
  plain text in the local configuration database, which the page now says outright), `.pgpass`
  lookup and import, groups, public connections and the new drag-and-drop ordering. The 2018-era
  screenshots that showed the old grid were dropped, the way the same audit dropped the ones for
  the fictional table designer, and the 16 now-unreferenced `.webp` files deleted with them; the
  two SSH tunnel diagrams stay. Stale references to that grid in
  `managing_databases.html` and `logical_replication.html` (plus the *Options* menu's
  no-longer-existing "installed plugins"/"query history" links) were fixed in all seven languages
  too, and `docs/llms-full.txt` re-synced with the new prose.
- PostgreSQL queries failing with a wrong or expired password (`SQLSTATE 28P01`) never triggered
  the app's own password-retry prompt — only a generic, dead-end error alert with no way to retry.
  `queueQueryError` (`go-server/longpolling.go`) now routes this specific failure to the same
  prompt already used for a missing password.
- A password verified once via that prompt was only ever reused automatically on a later query for
  a connection saved with *no* password at all; a connection saved with a real but wrong/expired
  password kept retrying that same bad password forever. `applyRememberedPassword`
  (`go-server/password_prompt.go`) now prefers the remembered, session-verified password
  unconditionally.
- A connection defined via "Connection string" (`postgresql://user@host:port/db`, discrete
  Server/Port/Database/User fields left blank) silently ignored any password typed into the
  connection form or the password-retry prompt — `postgresqlDSN` (`go-server/postgresql.go`) never
  merged it into the DSN for that class of connection, so every retry re-opened the exact same
  passwordless connection string no matter what password was entered.
- `.pgpass` lookups (both the password-retry prompt's button and the new connection import)
  reported a false "no matching entry" for a connection with the Port field left blank (not
  defaulted to 5432 the way the real connection already is) or one defined via connection string
  (its database name lives in the URL path, not the discrete Database field) —
  `resolvePgpassMatchFields` (`go-server/appdb_database_list.go`) now mirrors both.
- A modal shown while the SQL editor's autocomplete popup was open rendered invisible behind it —
  the popup's z-index (9999) was higher than Bootstrap's own modal z-index (1050/1055). Could
  happen for the password-retry prompt specifically, since a failed autocomplete lookup can
  trigger the same prompt. Bootstrap's `--bs-modal-zindex`/`--bs-backdrop-zindex` are now raised
  above it (`frontend/scss/omnidb/_base.scss`).

## [4.4.1] - 2026-09-07

### Added
- Windows now gets a real NSIS installer (`make build-win-installer`), not just the existing bare
  `.exe`/`.zip` (which stays exactly as it was, unaffected, for anyone who'd rather download that
  instead). The actual `makensis` compile step runs in a small Docker image
  (`scripts/docker/nsis-build.Dockerfile`, Debian's `nsis` package) — confirmed by hand that
  Homebrew's own `makensis` 3.12 arm64 bottle crashes (`std::bad_alloc`, while writing output) on
  any Unicode-mode installer at all, even a trivial two-line one, unrelated to this project's own
  `.nsi` script. `wails-app/build/windows/installer/project.nsi` now also bundles
  `omnidb-server.exe` (previously only `OmniDB.exe` itself was installed — the second executable
  the shell spawns as a child process, see `wails-app/backend.go`, was silently missing from the
  installer entirely).
- `make release`/`scripts/release.sh` now also generates a
  [winget](https://learn.microsoft.com/en-us/windows/package-manager/) manifest
  (`scripts/gen_winget_manifest.sh`, package id `heptau.OmniDB`) from the new installer, and — only
  when `WINGET_PKGS_FORK` is set to your own fork of `microsoft/winget-pkgs` — opens the version-bump
  PR there automatically, the same way the release process already updates the Homebrew tap.
- macOS builds are now App Sandboxed — one single build (`make build-mac-arm64`/`build-mac-intel`)
  covers both today's direct/Homebrew distribution and a future Mac App Store submission; only the
  signing identity changes between them. `entitlements.plist` (main executable/.app) and
  `entitlements-helper.plist` (`omnidb-server`, which inherits the parent's sandbox instead of
  establishing its own — see below) declare the sandbox plus network client/server and
  user-selected-file entitlements. `PrivacyInfo.xcprivacy` and the `LSApplicationCategoryType`/
  `ITSAppUsesNonExemptEncryption` Info.plist keys are now part of the build too, ahead of ever
  actually needing them. `_ensure_local_signing_cert` auto-generates a free, local, self-signed
  code-signing certificate ("OmniDB Local Signing") the first time it's needed — plain ad-hoc
  signing looks fine but silently never enables the sandbox at all — and `MAC_SIGN_IDENTITY` can
  point at a personal or, eventually, a real Apple Distribution/Developer ID identity instead.
- One-time data-import flow for the newly-sandboxed build: App Sandbox redirects `$HOME` to a
  per-app container, so a sandboxed launch can't see an existing `~/.omnidb` on its own. On first
  launch with no data yet, OmniDB now offers to import it; "Import Data from Previous
  Installation…" in the `OmniDB` menu repeats the same flow any time afterward
  (`wails-app/legacydata.go`).

### Fixed
- `omnidb-server`, bundled as a second executable alongside the main `OmniDB` binary, crashed
  instantly (`SIGTRAP` inside `libsecinit_appsandbox`, confirmed via a diagnostic report) the
  moment the sandboxed build's entitlements were signed onto it directly — App Sandbox
  initialization expects the sandboxing process to be the bundle's own declared
  `CFBundleExecutable`, which it isn't. Fixed by signing it with `com.apple.security.inherit`
  instead, so it runs within its parent's already-established sandbox rather than trying to open
  its own.
- The sandboxed build's window stayed permanently blank (WebKit's `WebContent` helper process
  logged repeated sandbox/XPC bootstrap failures) until `com.apple.security.cs.allow-jit` was added
  — JavaScriptCore needs to JIT-compile, and Hardened Runtime blocks that without this entitlement.
- The desktop app's one-time auto-login link (`handleSignInAutomatic`) never set the CSRF cookie —
  only the plain (non-auto) login page branch did. Every POST in the workspace then failed with
  "Invalid or missing request data." on any browser/webview profile without an already-present
  cookie from an earlier, different login path — which a sandboxed build's fresh, empty cookie jar
  never has. `finishLogin` now sets it for both paths.
- Importing previous data while the backend was already running (the menu-triggered path) could
  silently import nothing: `omnidb-server` still had the old database file open, and went on to
  checkpoint its own stale state right back over the freshly-copied bytes before the app was next
  restarted. The backend is now stopped before the copy and restarted after, closing the race
  instead of just warning about it.
- Importing previous data could also silently import nothing for a different reason: a stray,
  unrelated `omnidb.db` sometimes sits directly in `~/.omnidb` (left over from an old install)
  alongside the real one in `~/.omnidb/omnidb-app` — the import matched whichever the picked folder
  contained *directly* before ever checking that subfolder, so it could grab the wrong file first.
  The `omnidb-app`/`omnidb-server` subfolders are now checked first.

## [4.4.0] - 2026-09-07

### Added
- **MS SQL Server support** (`mssql`), dropped during the Django→Go migration, is back — connect, browse
  the tree (tables/columns/primary keys/foreign keys/uniques/indexes/views/functions/procedures),
  run console queries (`\dt`/`\d`/`\du`/`\l`/`\df` all implemented), Edit Data, and the
  Properties/DDL tabs and Select/Insert/Update/DDL-wizard templates, at the same feature depth as
  the existing Oracle support. New driver dependency `github.com/microsoft/go-mssqldb` (pure Go, no
  native client/cgo, consistent with `pgx`/`go-sql-driver`/`go-ora`/`modernc.org/sqlite`), registered
  under the `sqlserver` driver name so bind parameters use SQL Server's native `@p1`..`@pN` syntax
  rather than the driver's legacy `?`-rewriting mode. Identifiers are `[bracket]`-quoted; pagination
  uses `TOP N` (SQL Server has no `LIMIT`). Table DDL is manually reconstructed from
  `sys.columns`/`sys.types`/`sys.default_constraints`/`sys.key_constraints`/`sys.foreign_keys`
  (SQL Server has no `DBMS_METADATA.GET_DDL`-style builtin for tables); views/functions/procedures
  use `OBJECT_DEFINITION()` instead, which returns their verbatim source. New `mssql*.go` files
  (`mssql.go`, `mssql_constraints.go`, `mssql_routines.go`, `mssql_properties.go`, `mssql_ddl.go`,
  `mssql_templates.go`, `mssql_treeinfo.go`, `mssql_handlers.go`) plus a new frontend
  `tree_mssql.js`; a new `mssql` technology row is seeded for fresh installs and migrated in for
  existing ones (`appdb_bootstrap.go`). Out of scope for this pass: tablespace/role/sequence tree
  nodes (SQL Server's closest analogues aren't part of this port) and discrete Windows/Integrated
  Authentication fields — the existing "Connection string" field covers `encrypt=`/
  `trustservercertificate=`/Kerberos options as an escape hatch, same as every other engine here.
- Settings > Appearance gains a Theme control (Automatic/Light/Dark), replacing the previous
  OS-only behavior. `changeTheme()` (`header_actions.js`) now honors an explicit choice instead of
  always resolving to the system preference; a new `theme_preference` radio group persists it
  through the existing (until now unused) `p_theme`/`OmniDB_app_userdetails.theme` column. Forcing
  Light or Dark required regating `_theme-dark.scss` and the CSS-variable dark overrides in
  `_variables.scss` from `@media (prefers-color-scheme: dark)` onto the `body.omnidb--theme-dark`
  class the JS already toggled, since the media query would otherwise keep winning regardless of
  the class. New users default to "Automatic"; a one-time migration (`appdb_bootstrap.go`) resets
  existing rows' `theme` column from `'light'` (the only value it could ever hold, since the
  frontend never wrote it back) to `'auto'`, so upgrading doesn't force existing dark-mode users
  into Light. `grid-custom.css` (VirtualGrid's header/pinned-column/hover-row chrome and the custom
  context menu, a hand-maintained stylesheet outside the SCSS build, served straight from
  `static_assets` via `go:embed`) needed the same media-query-to-class regating -- otherwise a
  forced Light/Dark choice left table headers, the pinned first column, and hover rows following the
  OS scheme instead.
- **Notify panel**, a new sidebar section between Database and Snippets for PostgreSQL `LISTEN`/
  `NOTIFY` and Oracle `DBMS_ALERT`. Channels are added/removed/paused/resumed per connection and
  persist across app restarts (`OmniDB_app_notifychannel`); received messages are ephemeral (kept
  only in the browser tab, cleared on reload) and can be viewed across all channels or filtered to a
  selection, cleared per-channel or all at once — deleting a channel drops its already-loaded
  messages too. MySQL/MariaDB/MS SQL Server/SQLite show an explicit "not supported" message instead
  of hiding the feature. A backpressure guard auto-stops a session (with a "Restart Listening"
  control) if the frontend falls behind draining its message queue, instead of letting it grow
  unbounded. The panel shares the exact same horizontal strip of open connections as the Database
  panel — one connection tab, one selection, kept in sync in both places by physically relocating
  the shared strip's DOM node between the two sections — and a connection's Notify session now
  starts and stops with its own Database tab instead of needing a separate open/close step. New
  backend: `appdb_notify.go`/`appdb_notify_handlers.go` (persistence + REST endpoints),
  `notify_session.go`/`notify_session_oracle.go` (pinned per-technology sessions, since `LISTEN`/
  `DBMS_ALERT` can't share a connection with whatever queries are running in that connection's own
  Query/Console tabs), wired into `longpolling.go`/`native_polling.go`/`main.go`; new frontend
  `panel_functions/outer_notify_panel.js` and `tree_context_functions/tree_notify.js`.
- Settings > Formatting gains a **Ruler Column** field controlling the vertical guide line Ace
  draws in every SQL editor — previously stuck at Ace's own factory default of column 80, with no
  way to change it. New default is **128**; the field accepts 24-999 and auto-saves like the rest
  of Formatting, applying live to every open editor (`applyEditorTabSize()` plus the same
  `editor.setOption("printMarginColumn", ...)` call added at each place a new Ace instance is
  created — `header_actions.js`, `inner_query_tab.js`, `inner_snippet_tab.js`,
  `outer_connection_tab.js`). Persisted per-user as a new `ruler_column` column on
  `OmniDB_app_userdetails` (`appdb_schema.sql` for fresh installs, migrated in for existing ones via
  `appdb_bootstrap.go`), round-tripped through `/save_config_user/`
  (`appdb_workspace_handlers.go`/`appdb_workspace.go`/`workspace_page.go`) the same way
  Indent/Comma/Keyword-Case already were. Not yet consulted by SQL formatting/reindent itself —
  purely a visual guide for now, wired up ahead of using it there.
- Connections panel: right-clicking a connection row now shows a context menu (Connect / Edit /
  Delete — Delete omitted for locked connections, matching the detail pane's own restriction),
  right-clicking empty list space shows New Connection / Refresh, and double-clicking a row
  connects directly instead of just loading it into the detail form (`connections.js`). Connection
  string subtitles now hide the `scheme://` prefix (e.g. `postgresql://`) since it added nothing
  the technology icon didn't already say.
- Snippets and Notify panels each gain an add/remove footer below their tree, matching Connections'
  existing +/- control: Snippets' "+" adds a snippet under the currently selected folder (falling
  back to the tree root), "-" deletes whatever's selected; Notify's "+"/"-" add/delete a channel the
  same way. Both "-" buttons stay disabled until something deletable is actually selected. The
  underlying CSS was generalized from Connections-specific `.omnidb__connections__addremove`/
  `.omnidb__connections__sidebar-footer` to shared `.omnidb__addremove`/`.omnidb__list-footer`
  classes reused by all three panels (`outer_snippet_panel.js`, `tree_snippets.js`,
  `outer_notify_panel.js`, `tree_notify.js`, `_topbar.scss`, `static/workspace.html`).
- Snippet tabs show a small unsaved-changes dot next to their title once the editor diverges from
  what's saved, cleared on Save — replacing the old "Snippet saved." confirmation dialog, which
  needed an extra click to dismiss for feedback the dot now gives inline (`.omnidb__tab-dirty-dot`
  in `_topbar.scss`). Closing a tab only prompts to confirm when it actually has unsaved changes.
  The editor pane's own height is now pure flexbox (`_base.scss`) instead of `resizeSnippetPanel`'s
  old JS pixel calculation, which could drift a frame behind on window resize; its action bar's
  buttons were also shrunk to `btn-sm`, matching every other action bar in the app
  (`inner_snippet_tab.js`, `tree_snippets.js`, `workspace.js`).
- New keyboard shortcuts for Snippets — Save Snippet, New Snippet, Close Snippet Tab — following the
  platform's native Ctrl/Cmd convention (like every other app on the platform) rather than the app's
  own Alt-based scheme used elsewhere, configurable under a new Settings > Shortcuts > **Snippets**
  subsection (the pane's pre-existing shortcuts are now grouped under a **Database** subsection
  header above it) (`shortcuts.js`, `static/workspace.html`, `_topbar.scss`).
- Toolbar tab-switcher buttons (Connection/Terminal/Website, Query/Console/Snippet,
  Monitoring/Edit Data, Properties/DDL — everything funneling through `tabs.js`'s `createTab()`)
  were unified around one 4-zone layout (close-X, icon, label, balancing space) instead of the
  inconsistent close/icon/tooltip/sizing treatment each tier had drifted into: the close-X is
  always reserved as layout space and only shown on hover for closable tabs (connection/terminal
  tabs now close via this X instead of a right-click "Close Connection/Terminal Tab" menu, same
  backend teardown); every tab gets a tooltip, falling back to its own visible label when none is
  set explicitly; tabs shrink to fit one row instead of wrapping or overflowing, with a
  `ResizeObserver` collapsing very narrow tabs to icon-only (matching the "+" add-panel button's
  compact size) and a hidden-but-functional horizontal scrollbar as the last resort once every tab
  is already at its floor; and border/background/height/border-radius/spacing is now consistent
  between the primary (connection) and secondary (query/console/snippet) tiers, with new icons for
  Query (`fa-database`) and Snippet (`fa-bolt`, later replaced by a scroll icon — see below) tabs
  so icon-only mode never renders an empty box.
- Settings sidebar gains its own resize splitter (previously fixed-width), matching the
  Connections/Database/Snippets/Notify panels.

### Changed
- Settings > Export: **CSV Encoding** renamed to **CSV/TSV Encoding** — the setting already applied to both
  formats in the exporter (`newExportWriter` in `export.go`; only the delimiter is CSV-only), the label was
  just misleading. Its ~99 raw Python codec names (`cp1250`, `iso8859-2`, `utf-8-sig`, ...) are now grouped
  into `<optgroup>`s (Unicode, Windows codepages, ISO 8859, Cyrillic, East Asian, DOS codepages, Mac legacy,
  EBCDIC/mainframe, Other) with human-readable labels ("Windows-1250 (Central European)", "ISO 8859-2 (Latin 2
  / Central European)", ...) — the underlying `value=` strings are untouched, so existing saved preferences
  and the backend's `htmlindex`-based encoder resolution are unaffected. Default changed from UTF-8 to
  **UTF-8 with BOM** (`appdb_workspace.go`'s new-user row, `export.go`'s empty-setting fallback). The CSV
  Delimiter and CSV/TSV Encoding fields no longer stretch to the full ~680px Settings pane width
  (`.omnidb__settings__delimiter`/`.omnidb__settings__encoding` in `_topbar.scss`) — the delimiter is sized
  for a couple of characters, the encoding `<select>` auto-sizes to its content instead of Bootstrap's
  `width: 100%` default.
- SQL Editor (Query) tabs are now renamed via a right-click "Rename Tab" context menu item instead of a
  double-click, matching the context-menu pattern used elsewhere (`inner_query_tab.js`).
- Resize splitters (Connections/Database/Snippets/Notify/Settings) now live-resize during drag
  instead of only committing on mouseup, use a solid line instead of dashed, and share one
  background/opacity treatment so they read as a single thin divider instead of a
  double-bordered gray strip. Left-panel backgrounds (white in light theme) and hover color
  (accent-blue, matching Settings/Connections) are now consistent across Database, Snippets,
  Notify, and Connections trees/lists.
- Snippets' book/lightning-bolt icon was replaced by a scroll icon everywhere it appears (nav
  rail, tab, tree rows, context menus), and its "New Snippet" tree action was renamed "Add
  Snippet" with a "+" icon.
- Settings > Export's inconsistent "UTF-16/UTF-32 (with BOM)" labels were unified to match
  "UTF-8 with BOM".

### Fixed
- The **"UTF-8 with BOM"** (`utf-8-sig`) CSV/TSV export encoding was silently a no-op — nothing in
  `export.go` recognized that codec name, so choosing it produced plain UTF-8 with no byte-order mark.
  `exportEncodingWriter` now writes the 3-byte UTF-8 BOM when this encoding is selected.
- Clicking directly on a context menu item's leading icon (Refresh, Edit, Delete, ...) silently did
  nothing — the icon glyph visually sat on top of the invisible full-row `<span>` that actually
  catches the click, with no handler of its own to hand the click off to. Fixed by making the icon,
  label and submenu-arrow elements `pointer-events: none` and pinning the click-catching span's
  position explicitly (`top`/`left: 0`) so it isn't affected by sibling order (`_theme-light.scss`).
- Toolbar tab-switcher buttons (Query/Console/Snippet/Monitoring/Edit Data/Properties/DDL, ...) no
  longer show a tooltip repeating the same text as their own visible label — only suppressed once
  a tab actually has room to show that label (icon-only tabs still get the tooltip), and never for
  the connection-switcher strip, whose tooltip carries host/connection-string detail the tab itself
  never shows (`tabs.js`).
- Tab-switcher polish following the 4-zone layout unification above: the close-X is now suppressed
  entirely (instead of overlapping the icon) once a tab collapses to icon-only/compact width
  (40px) — it can't be closed via the X at that width until it regains room for a label again.
  Auto-derived tab tooltips wrapped text in a bare `<h4>` with no matching CSS rule, falling back
  to Bootstrap's much larger default heading size instead of the existing 1.2rem `<h5>` rule every
  other tooltip used — unified and shrunk (13px title / 12px body). Light-theme tooltips always
  rendered with the dark theme's colors (`#3a3a3c` bg / white text) instead of a light bg with dark
  text. And the connection strip's own "+" inherited a primary-tier icon rule that hardcoded
  accent-blue in light theme (a different color in dark theme), while "+" buttons on other strips
  (Query/Snippet/...) were never touched by that rule at all — every "+" button now explicitly
  matches its tab label's own color at rest and turns accent-colored on hover, in both themes.
- A start-of-drag jump in the Database splitter, caused by its width math not being a delta from
  the drag's start position.
- Doubled-looking left/right panel edges (Settings, Database, Snippets, Notify, Connections),
  caused by padding that stacked with the adjacent splitter's own width/background.
- Misaligned/off-center Indent-Save action bar under the Snippets editor (Bootstrap row/col-12
  offset, stray button margin, and a now-pointless divider border all contributed).

### Security
- The docs site's download-links script (`docs/assets/download-links.js`) validated a download
  URL's scheme through a separate `isSafeUrl()` helper before writing it to an anchor's `href` —
  safe at runtime, but CodeQL (`js/xss-through-dom`, [alert #354](https://github.com/heptau/omnidb/security/code-scanning/354))
  couldn't see through the indirection to recognize it as a sanitizer. Moved the `http:`/`https:`
  protocol check inline immediately before the `setAttribute('href', ...)` call, and write back
  the parsed `URL` object's own `.href` rather than the original string, so the guard sits
  structurally where static analysis can verify it.

## [4.3.0] - 2026-09-02

### Added
- Settings rebuilt as a VS Code-style master-detail split (sidebar of categories + the selected
  category's fields on the right), replacing the old Bootstrap tab strip whose "Options" tab mixed
  together appearance, CSV export and autocomplete settings. New categories: Appearance, Export,
  Autocomplete, Formatting, Shortcuts, Password, Account. Every field auto-saves on change (free-text
  fields like CSV Delimiter debounce 600ms) instead of requiring one of three "Save" buttons —
  Password is the one deliberate exception, keeping an explicit "Change Password" button enabled
  only once both fields match, so a password can't change mid-keystroke. The Font Size slider now
  shows its current numeric value next to it, live while dragging.
- Connections view rebuilt as a macOS/iPadOS-style master-detail split (sidebar list + the
  selected connection's own form on the right) instead of a card grid with a separate edit
  modal; new/removed connections use a compact "+/-" control, group management gets a labeled
  "+ Group" pill, and the delete confirmation now names the connection instead of a generic
  "Ok" (`notification_control.js`'s `showConfirm` gains an optional button-label override).
- Per-connection "Environment" tag (None/Production/UAT/Development/Archive): a color dot in
  the Connections sidebar and a matching accent on the connection's open Database/terminal tab.
  New `environment` column on `OmniDB_app_connection` with a migration for existing app
  databases (`appdb_bootstrap.go`, `appdb_schema.sql`).
- Welcome page: the same animated logo/wordmark shown on startup, plus version and MIT-license
  badges, replacing the plain "Hi, welcome to OmniDB!" heading; its links now work (globe icon
  instead of a person, "OmniDB web" opens in the real system browser via the desktop relay,
  "GitHub repo" links to the correct repository, "Read the docs" links to the docs site).
- Vertical rail: a "Getting Started" entry (lightbulb icon) replacing "About", reusing the
  floating AI-assistant's tutorial-launch behavior.
- Snippets and Connections panels each get a draggable resize divider (tree/editor,
  list/edit-form) matching the Database section's existing drag-to-resize pattern.

### Changed
- Native startup splash (`wails-app/frontend/index.html`) reduced to a near-invisible
  passthrough — it used to render the full animated logo and version, but never stayed on
  screen long enough to actually read.
- Vertical rail and native app menu: Database and Snippets swapped order.
- Welcome page's "OmniDB website" button shortened to "OmniDB web" so its three buttons read in
  ascending size order.
- Snippets tree: the root item is now expanded by default and can no longer be collapsed
  (`Aimara.js`'s `collapseNode` no-ops for a `locked` node), and its row is hidden entirely —
  its "New Folder"/"New Snippet" context menu now opens on right-click anywhere in the empty
  panel area instead of only on the root row. The resulting leftover left indentation on
  now-topmost items was also removed.
- Snippets panel's "indent"/"save" buttons relabeled "Indent"/"Save" with spacing added between
  icon and text.
- Database section: the tree-sidebar and Properties/DDL-panel collapse-toggle buttons now live
  inside their own resize-strip's hit area instead of floating outside it (shrunk to fit the
  Properties/DDL strip's 12px height).
- The floating "omnis" AI-assistant icon is hidden by default instead of sitting in the
  bottom-right corner, and no longer reappears mid-screen when a Getting-Started sub-tutorial
  launches from the rail.
- Swept the remaining Bootstrap 4 `mr-*`/`ml-*` utility classes (unsupported by the app's
  Bootstrap 5, which only ships `me-*`/`ms-*`) to the correct classes across ~12 files.
- Connection/tree technology icons for PostgreSQL, MySQL, Oracle, MariaDB and SQLite now render
  from SVG artwork instead of small raster `_medium.png` icons — crisper at any zoom/DPI. Added
  `sqlite.svg` (the others already existed in the repo but were only wired into the connection
  tab's own icon); updated the `.node-*` rules in `_base.scss` and the two places that build the
  icon path dynamically from the DBMS name (`outer_connection_tab.js`, `tree_postgresql.js`).
  SQL Server, Firebird, Access, generic file-DB and SQLite CE have no supported connection type
  since the Go migration and keep no icon at all now (see Removed).

### Fixed
- Every Settings save (the old manual "Save" button included, not just the new auto-save) silently
  failed with "Invalid or missing request data.": `header_actions.js` sent `p_font_size` as a JSON
  number, but `saveConfigUserRequest.PFontSize` (`appdb_workspace_handlers.go`) is typed `string`,
  so `json.Unmarshal` rejected the whole request. Found while wiring up Settings' auto-save; fixed
  by sending `String(v_font_size)`.
- `select.form-control` elements (e.g. Settings' CSV Encoding, Connections' Connection
  Type/Environment) rendered a few px shorter than `input.form-control` siblings on the same row —
  a native `<select>` ignores `line-height` for its own intrinsic height in Chromium/WebKit, so the
  same padding produced a shorter box. Fixed by giving `select.form-control` an explicit `height`
  using the same formula `input.form-control` resolves to.
- Settings sidebar icons for the new Appearance/Export/Autocomplete/Shortcuts/Password/Account
  categories rendered as solid colored squares instead of glyphs — those `fa-*` classes had no
  corresponding shape in the generated icon set (`_icons.scss`/`gen-icons.mjs`'s Font-Awesome→lucide
  mapping only covered icons already used elsewhere in the app). Added `fa-paint-brush`,
  `fa-file-csv`, `fa-magic`, `fa-keyboard`, `fa-lock` and `fa-user-shield` to the mapping.
- macOS-styled dialog headers (`.modal-header`) rendered at ~44px instead of the correct ~28px
  native title-bar height.
- Welcome page logo's draw-in animation briefly flashed fully colored before animating, due to a
  CSS specificity collision with an unrelated hover-icon rule (`.animated-omnis__group--to-blue
  path`); the whole animation was moved self-contained into the logo SVG's own `<style>` tag
  under uniquely-named classes.
- Horizontal Database tab-strip tooltips (e.g. "Add Connection") rendered at the wrong
  horizontal position (`getBoundingClientRect().right` instead of `offsetWidth`, in
  `workspace.js`).
- Tutorial content: a missing FontAwesome class rendered as a black square in two places
  (`fa-user-circle` → `fa-user`); stale "About" references updated to "Getting Started".
- Snippets tree items shifted horizontally depending on selection state and on whether a row had
  an expand arrow — Aimara's `selectNode()` swaps a row's class from `.node` to `.node_selected`,
  which the indentation fix hadn't covered for both classes.
- Snippets panel: resize line was unusable due to a missing `position: relative` on its
  containing block, which made `position: absolute; right: 0` anchor to a much wider ancestor.
- Snippets panel: spurious scrollbars appeared on window resize.
- Outer connection tab strip's trailing "+" Add Connection tab drifted into the middle of the
  strip as new tabs got appended past it (`tabs.js` gains a general "trailing tab" concept so new
  tabs insert before it instead), and its icon no longer sits off-center (a phantom empty label
  span was throwing off the centering).
- Query/Console tab strips' own trailing "+" tab rendered far wider (100px+) than intended,
  because — being nested inside `#omnidb_main_tablist` — it inherited a `min-width`/padding rule
  meant only for top-level connection tabs, via an unscoped descendant selector
  (`_topbar.scss`). Now uses the same compact, icon-only treatment as "Add Connection".
- Query result grid: an empty spacer `<td>` still reserved a full line-box height despite zeroed
  padding/border, rendering as a spurious blank row between the header and the first data row;
  fixed in `VirtualGrid.js` by also zeroing the cell's `height`, not just its `line-height`.
- Cmd+A (select-all) selected static GUI chrome text — the Properties grid's "Property"/"Value"
  column headers, the "Autocommit" checkbox label, and the "Not connected" status text — because
  they shared a CSS class with genuinely copyable status text (query duration, row counts);
  narrowed the exception in `user_select_guard.css` to exclude just those two static labels.
- macOS window's green "zoom" title-bar button was non-functional; added Wails `Mac` options
  (`wails-app/main.go`) — Wails only wires up the zoom button when `Mac` options are non-nil.
- README's screenshot images pointed at `docs/assets/screenshot.png`/`screenshot-dark.png`, which
  had just been replaced by `.webp` versions in the same change — broken images once pushed.
- Query tab layout: the "Console | Query | +" tab strip above the SQL editor stopped ~80px short
  of the editor's own right edge, because `.omnidb__tab-menu--secondary` (`_base.scss`) still
  reserved `padding-right: 80px` for the old floating `.omnidb__utilities-menu`, which no longer
  exists anywhere in the JS. And expanding a query result panel to full-screen (the "expand" button
  on Data/Messages/Explain) forced `left: 0`/`top: 0` on `.omnidb__panel-view--full`
  (`_topbar.scss`), which made it cover the left icon rail and slide under the top connection-tabs
  bar, hiding the only button that un-maximizes it. Added a `--section-nav-width` custom property
  (`_variables.scss`) as the single source of truth for the rail's width and positioned the panel
  relative to it instead of hardcoding `left: 0`; restored the original `top: 40px` so the panel
  (and its restore button) clears the connection-tabs bar again.

### Removed
- 185 unused image assets: ~107 orphaned `docs/assets/img/image_NNN.webp` files (leftovers from a
  document export, never referenced by any doc page in any language), 3 unused top-level
  `docs/assets/*.png`, and 75 dead files under `go-server/static_assets/OmniDB_app/images/` —
  old pre-Go-migration UI icons (AG-Grid tree/status icons, `omnidb_logotype.svg`, `bdr.png`,
  `replication_set.png`, etc.), the raster icons for DB technologies no longer supported since the
  Go migration (SQL Server, Firebird, Access, generic file-DB, SQL Server CE), the 5 `_medium.png`
  icons replaced by SVG above, and the entire `msdropdown/` vendored plugin's orphaned image
  assets (43 files) — the plugin's own JS/CSS was already gone, leaving only sprite images behind.

## [4.2.2] - 2026-08-28

### Changed
- Release archives (built by `Makefile`, uploaded by `scripts/release.sh`) no longer embed the
  version number in the filename (`OmniDB-4.2.1-macOS-osx-arm64.zip` → `OmniDB-macOS-osx-arm64.zip`,
  etc.), enabling GitHub's stable `releases/latest/download/<filename>` URLs instead of always
  routing through the releases page. `scripts/gen_cask.sh`'s checksum lookup and cask URL
  templates updated to match (the version still appears in the release tag path). The landing
  page's primary "Download" button now auto-detects the visitor's OS
  (`docs/assets/download-links.js`) and links straight to the matching archive; the "GitHub
  Releases" install card and each `installation.html`'s "Direct download" section now list all
  four stable per-platform links instead of sending users to browse the releases page by hand.
- Landing page footer (`docs/{en,cs,de,es,fr,it,pt}/index.html`): the author's name is now a link
  to `https://www.80.cz`, "creator of PgArachne" became "author of PgArachne and other projects"
  (adding a link to `https://www.80.cz/projects/`), and the copyright line now reads "© 2026
  Zbyněk Vanžura" instead of "© 2026 OmniDB Project" — the Go rewrite means `LICENSE` already
  lists his portions copyright alongside the original OmniDB Team and 2ndQuadrant. The hero
  sentence ("revived by the creators of PgArachne") was changed to singular "author of" to match.
  JSON-LD `author.url` updated from `pgarachne.com` to `80.cz` accordingly.

### Fixed
- `README.md`: the screenshot link pointed at a malformed URL
  (`raw.githubusercontent.com/docs/assets/dashboard.png`, missing the owner/repo/branch segments)
  and referenced a stale March-2026 screenshot of the pre-rewrite UI; replaced with the current
  light/dark workspace screenshots already used on the landing page.

### Security
- Autocomplete popup: table/view/column/function/index names from the database catalog were
  spliced into the match-highlighting markup with a raw string `.replace()` and rendered via
  `innerHTML` (`VirtualGrid.js`'s `renderer: "html"` column), so a quoted identifier containing
  HTML (e.g. a table named `<img src=x onerror=...>`) would execute in the browser of anyone who
  opened autocomplete against that connection. Fixed by escaping the value and its complement
  through the same safe DOM-based (`textContent`/`innerHTML` round-trip) pattern the keyword
  branch already used, before highlighting the match.

## [4.2.1] - 2026-08-26

### Changed
- Wails bumped v2.12.0 → v2.15.0 (both the `wails-app` runtime dependency and the CLI pinned in
  `Makefile`/`linux-build.Dockerfile`), fixing a build crash (`internal error: package "context"
  without types was imported`) under Go 1.27 — the older CLI's `golang.org/x/tools` (v0.30.0)
  couldn't parse export data from that Go version's compiler; v2.15.0 carries v0.47.0.
- `modernc.org/sqlite` (go-server) bumped v1.53.0 → v1.57.0 — no CVEs in the gap, routine
  upstream fixes and features.

### Security
- `github.com/labstack/echo/v4` (transitive, via `wails-app`) bumped v4.13.3 → v4.15.3, fixing
  CVE-2026-55677 (GHSA-vfp3-v2gw-7wfq): an encoded slash (`%2F`) in a request path could bypass
  route-level auth middleware and let the static file handler serve files outside the intended
  route prefix.
- `nanoid` (npm, dev-only build tooling behind `vite`/`postcss` in both frontends) bumped
  v3.3.16 → v3.3.18+ via `npm audit fix`, fixing GHSA-2v37-7h3g-55p8 (indefinite loop when a
  custom generator's size is zero). Never reached the shipped bundle — build-time only.

## [4.2.0] - 2026-08-07

### Added
- Query tab: a "Run Statement at Cursor" button that runs just the statement the cursor is
  currently in, with cursor-to-statement matching fixed so a cursor sitting right after a `;`
  always picks the following statement instead of only doing so when whitespace happens to
  separate the two.
- Edit/view cell dialog (Edit Data grid and "View Content" on a query result) now
  syntax-highlights JSON/JSONB and XML values instead of showing them as plain text, based on
  the cell's column type.
- Frontend now has a real `.scss` source for its compiled CSS
  (`go-server/frontend/scss/{omnidb,login}.scss`) — transcribed byte-for-byte from the CSS that
  actually ships rather than restoring the old, already-drifted pre-Go-migration source, which
  no longer matched several since-tuned values (a scrollbar width, some alpha values, the whole
  dark-theme block).
- TypeScript checking (`@ts-check`) now covers all 45 frontend JS files (up from 6), catching a
  number of real bugs along the way — see Fixed.

### Changed
- The ~39,000-line workspace frontend now builds through Vite instead of loading as 72
  hand-ordered `<script>` tags. Every cross-file reference is now a real ES module import instead
  of a lookup through the global object, the bundle runs in strict mode, and a release build is
  minified (666 kB) while the copy committed to the repo stays readable (1.2 MB) so future diffs
  stay reviewable.
- Every inline (`on*=`) event handler in the frontend — in `workspace.html`, in HTML strings built
  by JS, and in Go-generated markup — is now a real `addEventListener` binding or, for markup
  injected into grid cells or by widgets after the fact, goes through a small allowlisted
  delegated dispatcher. No inline handler remains anywhere in this project's own code; the only
  one left in the rendered page belongs to vendored AimaraJS, now set as a property instead of an
  attribute. This closes off the last blocker to a Content-Security-Policy without
  `unsafe-inline`.
- jQuery, Bootstrap, moment.js, and Chart.js's original vendored files are now real npm
  dependencies instead of hand-dropped scripts (each confirmed byte-identical to its released
  package before the swap, so this is a pure delivery-mechanism change on its own).
- Chart.js upgraded 2.9.4 → 4.5.1, dropping its previously-forced moment.js dependency — v2's
  "time" scale needed moment.js internally even though every chart in this app is a plain
  category scale — and the now-confirmed-unused `chartjs-plugin-annotation`. Monitoring dashboard
  and custom-monitor-query chart configs, theme switching, and legend rendering updated for v4's
  renamed options and APIs.
- AG Grid — brought in back in 3.2.0 to replace deprecated Handsontable — is now gone entirely,
  replaced by a hand-rolled, virtualized `VirtualGrid.js` behind the same Handsontable-compatible
  API surface. Drops `ag-grid-community` (356KB gzip, the largest remaining frontend dependency)
  and covers every grid in the app: query results, Edit Data, autocomplete dropdowns, and
  monitoring/list grids.
- The vendored 3.1MB Font Awesome icon font is replaced by a generated stylesheet
  (`scss/_icons.scss`) of hand-mapped inline SVGs, masked over `currentColor` so they still
  inherit color/theme the same way the font glyphs did. Every existing `fa-*` class name keeps
  working unchanged.
- jQuery usage inside the application's own code (as opposed to just its delivery mechanism) has
  been fully removed and replaced with plain DOM APIs (`classList`, `querySelectorAll`/`forEach`,
  `addEventListener`, `getBoundingClientRect`, native `bootstrap.Modal`/`Tooltip` helpers, etc.)
  across every file in `go-server/frontend/src/`. The only remaining exceptions are `console.js`
  and `command_history.js`, which each keep a single call into the third-party, moment.js-based
  `daterangepicker` plugin — there is no vanilla replacement available, so this is a deliberate,
  permanent exception rather than deferred work. Along the way, a handful of leftover
  commented-out dead code blocks (from earlier, unrelated refactors) were also removed.
- Tree context-menu SQL templates (SELECT/INSERT/UPDATE, PostgreSQL routine calls) now use
  trailing commas, `AS` table aliases (Oracle excepted — it rejects `AS` before a table alias),
  and the user's own indent Settings, instead of a hardcoded leading-comma/no-`AS`/4-space style.
- `scss/omnidb.scss` (5,757 lines) is split into `scss/omnidb/{base,theme-light,theme-dark,
  variables,topbar}.scss`, cut along boundaries that already existed in the transcription
  (structural rules, then the light-theme color pass, then the dark-theme
  `@media (prefers-color-scheme: dark)` pass, then the CSS custom properties and the newer Topbar
  redesign) rather than an invented grouping, so the reorganization carries no cascade risk.
  `omnidb.scss` itself is now just the license header plus five `@use` statements; compiled CSS
  output confirmed byte-identical before/after in both expanded and compressed styles.

### Fixed
- Query tab Cancel was a no-op for the case it matters most: a slow initial query (e.g. a `SELECT`
  with no `WHERE`/no index) ran with no way to abort it, and its cursor was only published after
  the query returned, so clicking Cancel mid-run found nothing to close. Also fixes mid-stream
  cancellation of "Fetch all", previously a documented gap.
- "Fetch all" duplicated every row already loaded on screen instead of continuing from where the
  grid left off — it re-executed the query from scratch and appended the whole result onto rows
  already loaded by the initial run. It now resumes the same query cursor "Fetch more" uses.
- Ctrl-F/Ctrl-H (find/replace) did nothing in any Ace-based editor (query, console, snippets,
  edit-data filter, monitoring dashboard) — the search/replace commands were still bound to those
  keys, but the Go migration never bundled Ace's search-box UI module, so invoking them silently
  failed. Restored.
- The Users dialog's Add/Remove/Edit was broken in three independent ways since the Go migration,
  none of which logged anything or told the user a save had failed: adding a user sent a JSON
  shape the backend couldn't decode (and silently discarded any pending edits to existing users in
  the same request); removing a user sent an id type the backend no longer accepted; and deleting
  a user always tried to delete from four Django-only tables the app database never creates,
  aborting the whole transaction.
- Several actions appeared to succeed but silently did nothing, because a browser `<select>`/
  `<input>` value is always a string and the Go side couldn't decode a quoted number into its
  integer field: renaming/deleting a connection group, saving a group's connection list, saving
  the monitoring dashboard/unit refresh interval, and terminating a PostgreSQL/MySQL/MariaDB
  backend from the monitoring grid. All now accept either form.
- Edit Data was completely non-functional against the Go backend on every database engine —
  opening it on any table reported "This feature is not available" outright, traced to the
  row-limit field arriving as a quoted string the backend's decoder rejected. Editing and saving
  now also work end-to-end (insert/update/delete verified against a live PostgreSQL server).
- The Edit cell content dialog's Save silently discarded every edit instead of writing it back to
  the grid — the only way to edit a multi-line value, so this affected every such edit made
  through it.
- Edit Data's Cancel button and its filter-editor autocomplete both threw and got stuck: a
  leftover call to a long-removed WebSocket API, and a variable referenced before it was declared.
- Console tab: command history dates weren't formatted for display, unlike the same column in the
  Query tab's Command History.
- Tree nodes for a failed catalog lookup showed the error as literal, unclickable escaped HTML
  instead of a "View Detail" link — the label was already correctly escaped for XSS safety, which
  incidentally also broke the link that safety measure sat inside of.
- Several dead call sites that threw when actually clicked are removed rather than left as silent
  dead ends: a monitoring dashboard chart-legend click handler and a duplicate "Alter Table" menu
  entry in the MySQL/MariaDB/Oracle trees, both calling functions never defined anywhere in this
  codebase's history.
- Login page was missing `<meta charset="utf-8">`.
- The tutorial walkthrough's "Query Result" step referenced a `divResult` property that doesn't
  exist on a query tab's tag object (the real property is `div_result`) — jQuery's
  `$(undefined).find(...)` had been silently swallowing that typo indefinitely, so the step never
  highlighted anything; surfaced as a real crash only once converted to a direct DOM lookup (see
  jQuery removal above). Fixed the property name.
- The Users dialog referenced a `#div_users` element to toggle an `isActive` class on open/close,
  but that id has never existed in `workspace.html` — another jQuery-selector-on-nothing case
  masked by `$("#div_users")`'s silent no-op. Left as a no-op rather than adding markup for a class
  nothing else reads.

### Removed
- Advanced Object Search — 1,064 lines in `tree_postgresql.js` plus its two dedicated request
  codes. Its only entry point was a commented-out context-menu item, and its body called three
  functions that don't exist anywhere in this codebase's git history; it has been unreachable and
  non-functional since the Go migration.
- Dead vendored assets that were never actually loaded: `lib/popper`, `lib/json_html`, and
  `lib/omnis_legere` — the features they used to back were migrated to real ES modules a while
  ago, leaving these `go:embed`-ded copies as pure dead weight in the server binary.

### Security
- Every inline event handler in this project's own frontend and Go-generated markup is gone (see
  Changed) — the only inline handler left anywhere in the rendered page belongs to vendored
  AimaraJS, and even that one no longer uses an inline attribute. This was the last requirement
  standing in the way of a Content-Security-Policy without `unsafe-inline`.
- Addressed the open GitHub code-scanning alerts as of 2026-08-06: the console's `\d NAME` catalog
  lookup now binds the table/schema name as a query parameter instead of splicing it into the SQL
  text (`console_meta.go`); the desktop shell's save-dialog file copy now opens the source file
  through an `os.Root` rooted at the export temp dir instead of a string-checked path
  (`wails-app/savedialog.go`), so containment is enforced by the OS on every path component
  instead of resting on a `filepath.Rel` comparison; and the icon-build script's HTML-comment
  stripping now loops to a fixpoint instead of a single regex pass (`gen-icons.mjs`). The SQL
  console/query-editor alerts on `console.go`/`querycursor.go` were left as-is and annotated
  in-line — they flag the user's own typed SQL reaching the database, which is the tool's intended
  function, not a privilege boundary crossing (same call already made for that file's sibling
  alerts). `querycursor.go`'s multi-statement runner had two more call sites doing the exact same
  thing (the per-statement `Exec` in its statement-splitting loop, both the autocommit and
  transaction branches) that were missed in the first pass and kept surfacing as new alerts on
  every push; annotated the same way.
- `npm run check` (the legacy-globals bridge script) crashed the `go-server` CI job outright: it
  still scanned `static_assets/OmniDB_app/js/` for legacy files, a directory a prior commit emptied
  and removed entirely once the last third-party scripts moved into `lib/`. Removed the dead
  reference; the bridge check now only has `workspace.html` left to scan on the legacy side.

## [4.1.0] - 2026-07-30

### Added
- Properties panel's DDL tab now shows each object's comment and privileges below its `CREATE`
  statement, not just the bare statement. Previously only PostgreSQL tables/views/foreign tables
  (and table columns, triggers, constraints, rules) included them, because their DDL came from
  one big query that already did; everything else — schemas, sequences, functions/procedures/
  aggregates, domains, types, materialized views, roles, databases, tablespaces, extensions and
  the whole FDW/replication long tail — showed neither, even when both were set. Now all of them
  emit `COMMENT ON …` (plus per-column comments for materialized views) and `GRANT …`
  statements, with a role's memberships standing in for its privileges. MySQL/MariaDB gets
  `GRANT` statements for tables, views and routines (`SHOW CREATE` already carries the comments),
  and Oracle gets both `COMMENT ON TABLE`/`COMMENT ON COLUMN` and object/column grants, which
  `DBMS_METADATA.GET_DDL` leaves out entirely. Every generated `COMMENT ON` breaks the line
  before `IS`, so a long comment doesn't push the object it belongs to off the right edge of the
  DDL panel (which doesn't soft-wrap).
- PostgreSQL object tree now distinguishes login roles ("users") from group roles in the Roles
  list with a different icon, based on `rolcanlogin` — previously every role showed the same
  single-user icon regardless of whether it could actually log in.
- Query tab now asks for confirmation before running `DROP`/`TRUNCATE` or a `DELETE`/`UPDATE`
  with no `WHERE` clause — a best-effort, comment-stripped check (the same tradeoff as the
  backend's read-only-query guard: a safety net against an honest mistake, not a security
  boundary) routes the statement through the existing confirmation modal before it reaches the
  backend.
- SQL editor autocomplete: a per-user setting for which suggestion categories to show,
  unambiguous keyword suffixes (`SELECT` → `SELECT `, `COALESCE` → `COALESCE(`, etc.), a `::`
  popup that only offers data types, a single results column for schema/database/role/
  tablespace/extension suggestions (their second column was always empty), and the `VARBIT`/
  `ELSIF` keywords.

### Changed
- CI now builds the Wails frontend (`npm ci && npm run build`) before compiling `wails-app`,
  matching what `wails build` already does via the Wails CLI — the plain `go build ./...` step
  CI used had no way to satisfy `//go:embed all:frontend/dist` on a fresh checkout, since
  `frontend/dist` is generated and gitignored.
- `SECURITY.md` updated to reflect the Go backend (scope now points at `go-server/`/
  `wails-app/`) instead of the pre-4.0 Python/Django/plugin-system era.

### Fixed
- Properties/DDL panel failed outright ("object does not exist anymore. Please refresh the tree
  view") for any PostgreSQL schema, role, tablespace, extension, database, type, domain, event
  trigger, publication, subscription, extended-statistics object or foreign table whose name needs
  quoting — mixed case, a space, a reserved word. Those catalog queries compared the raw name
  against a `p_object` the tree had already run through `quote_ident()`, so the object was never
  found; the same names are now matched (and emitted in the DDL text) the way the sequence and
  table-column queries already were. A failure in the new comment/privileges lookups is also
  swallowed rather than turned into an error dialog now, so an unreadable catalog costs that
  section of the DDL text and not the whole panel.
- PostgreSQL trigger and rule DDL emitted an invalid `COMMENT ON … ON "schema.table"` — the
  qualified table name was passed through `quote_ident()` as a whole, quoting it into a single
  identifier — and a trigger's `CREATE TRIGGER` had no `;` before that appended comment. A
  constraint's comment likewise didn't quote the constraint name. All three are now emitted the
  way `regclass`/`quote_ident` intend, so the text is valid SQL for names needing quoting too.
- Oracle DDL was cut off after 4000 characters — `DBMS_METADATA.GET_DDL`'s CLOB was read through
  `dbms_lob.substr(..., 4000, 1)`, so a wide or partitioned table, or a long function/package
  body, showed a statement truncated mid-line with nothing saying so. The CLOB is now read whole,
  falling back to the old truncated read if the driver refuses the LOB fetch.
- Query tab: running multiple statements separated by semicolons (e.g. `select 1; select 2;`)
  against PostgreSQL failed outright with `cannot insert multiple commands into a prepared
  statement (SQLSTATE 42601)`, since the whole editor text was handed to the driver as one query
  going through pgx's extended query protocol (implicit `Prepare`), which Postgres rejects for
  more than one command. Fixed by splitting the text into individual statements (same splitter
  the console tab already uses), running every statement but the last via `Exec` on a pinned
  connection/transaction, and using the last statement's result set for the tab's grid.
- SQL editor autocomplete: the macOS manual-trigger shortcut collided with the native "start of
  line" binding (moved to Option+Space); suggestions only triggered after 3+ characters typed;
  the wrong entry could get selected on Enter/click due to a row-index-vs-filtered-list mismatch
  in the AG Grid popup; AG Grid's async cell-focus tracking stole keyboard focus from the editor
  after any grid rebuild (schema/table/function lists, and right after typing `::`); and Tab lost
  editor focus entirely because the handler never called `preventDefault()`.
- `postgresqlChangeRolePassword` only ever generated the legacy md5 password-verifier format,
  never the SCRAM-SHA-256 verifier Postgres has defaulted new passwords to since version 10 —
  changing a role's password against a server whose `pg_hba.conf` requires `scram-sha-256`
  silently set a password nobody could actually log in with. Fixed by reading the target
  server's own `password_encryption` setting and generating whichever verifier format it
  actually uses; live-verified end-to-end against a real PostgreSQL 16 server under both auth
  methods, including that a wrong password is still correctly rejected.

### Removed
- Legacy NW.js deploy scripts (`deploy/linux/{deploy.sh,build_images.sh,pkgbuild/,tarbuild/}`,
  `deploy/windows/{deploy.sh,win-icon.ico}`, `deploy/macosx/deploy.sh`) — hardcoded old NW.js
  versions, predated the current Makefile build system, and weren't invoked by the Makefile or
  any CI workflow.

### Security
- Closed a family of defense-in-depth SQL-injection gaps flagged by CodeQL where a
  request-controlled identifier (table/column/role/schema name) was properly quoted/escaped but
  the original, unvalidated string — not the validated one — still flowed into a query with no
  bind-parameter form for that identifier (`PRAGMA`, `ALTER ROLE`, `SHOW CREATE`, etc.). None
  were exploitable at runtime (escaping was already correct), but none were provably safe to
  static analysis either. Fixed across every flagged site by verifying the identifier against
  the connection's own catalog first and building the query from *that returned, trusted value*
  instead of the original parameter: SQLite PRAGMA table/index names
  (`sqliteTableExists`/`sqliteTableOrViewExists`), Postgres `ALTER ROLE` role names (looked up in
  `pg_roles`), MySQL `SHOW CREATE`'s schema/object and DDL kind keyword, edit-data grid column
  names and PK values, and Oracle's kill-session `sid`/`serial#` (now parsed into integers and
  rebuilt rather than only regex-guarded). The Wails desktop shell's native save-dialog relay got
  the same treatment for its `srcPath`, since the loopback listener can't authenticate that its
  caller really is go-server.
- Aimara.js's tree widget and omnis-legere.js's EXPLAIN visualizer built `innerHTML` from raw
  object names / EXPLAIN JSON fields with no HTML escaping (Aimara only stripped quotes) — any
  table/column/role/snippet name containing markup could execute JS for anyone browsing that
  connection's tree, including other users on a shared/public connection. Both now escape before
  rendering.
- go-server's double-submit CSRF check previously only applied to `/sign_in/`; a single
  `requireCSRF` middleware now covers every native state-changing POST route (save/delete
  connection, users, snippets, monitor units, role passwords, kill-backend, edit-data, etc.)
  instead of relying solely on the `SameSite=Lax` cookie attribute. The desktop shell's loopback
  `/open-url` relay now validates the URL scheme (http/https only) itself rather than relying
  solely on the caller and Wails' own sanitizer. Session and CSRF cookies now set `Secure` based
  on the actual request (TLS or `X-Forwarded-Proto: https`) instead of leaving it off
  unconditionally.
- The docs site's language redirect (`docs/index.html`, `docs/assets/lang-switcher.js`) read a
  language code from `localStorage`/a click target and, despite an existing whitelist check,
  still passed the original tainted string to `window.location.href` — reworked so the value
  that actually reaches `location.href` is always the literal whitelisted array entry, never the
  original candidate.
- Dependency updates: Vite 3.0.7 → 6.4.3 (13 Dependabot advisories in the Wails frontend dev
  server: `@fs`/`?raw`/`?inline&import`/`.svg` path-traversal bypasses), `golang.org/x/crypto`
  0.33.0 → 0.52.0 (CVE-2024-45337, SSH server source-address-validation bypass),
  `golang.org/x/net` 0.54.0 → 0.56.0 (HTML parser CPU-exhaustion DoS).
- Pinned `wails install` to v2.12.0 and `typolima` to v1.3.0 in the build tooling, instead of
  installing whatever is latest on every build.

## [4.0.0] - 2026-07-27

### Added
- Console Tab: `\dt`, `\d`/`\d NAME`, `\du`, `\l`, and `\df` — psql-style catalog-browsing
  backslash commands (list tables, describe a table/view, list roles, list databases, list
  functions), implemented across PostgreSQL, MySQL/MariaDB, Oracle and SQLite. Where an engine
  has no equivalent concept (e.g. SQLite has no roles or multiple databases), the command says
  so directly instead of erroring or returning a misleading result.

### Changed
- The server binary is now named `omnidb-server` (was `omnidb-go-server`) — the `-go-` was a
  leftover from the Python-to-Go migration with no meaning to an end user. Applies to the
  release archive's binary name, the Go module name, and the `OMNIDB_SERVER_PATH` dev override
  (was `OMNIDB_GO_SERVER_PATH`).

### Fixed
- SQL editor autocomplete only ever showed the static keyword list, never tables/columns/schemas/
  etc., and kept the wrong item highlighted while typing. Root cause: three Handsontable-API
  calls (`deselectCell`, `getSettings`/`updateSettings`, `getCell`) the autocomplete popup still
  makes were never ported to `AgGridAdapter.js` during the Handsontable → AG Grid migration,
  so each one threw immediately — the first (`deselectCell`, inside `renew_autocomplete`) before
  the code that even requests catalog completions from the backend ever ran, the second
  (`getSettings`, inside the response handler) before the code that merges those results into
  the popup ever ran. Added all three to `AgGridAdapter.js`.
- Tree "Doc: ..." menu items (e.g. right-click a database → "Doc: Databases") and the About
  dialog's "OmniDB"/"GitHub" links opened an embedded panel that stayed permanently blank, with
  no visible error. Root cause: they rendered the target page inside an `<iframe>`, and every
  site they point at (postgresql.org confirmed via response headers, also applies to github.com)
  sends `X-Frame-Options`/CSP `frame-ancestors` headers that refuse to be framed at all — there is
  no way to embed such a page, so the iframe approach could never have worked. Changed
  `website_tab.js` to open these links externally instead (first fix used `window.open()`
  directly, which turned out to be a silent no-op inside the desktop app's own webview — see the
  next entry).
- The `window.open()` fix above did nothing when run inside the packaged desktop app (no popup,
  no new window, no console error) — Wails' webview doesn't support it. Added a native relay: the
  desktop app now runs a tiny loopback listener (`wails-app/openurl.go`, sharing the save-dialog
  server) that calls `wailsruntime.BrowserOpenURL`, and go-server's new `/open_external_url/`
  (`open_external_url.go`) forwards requests to it. The frontend (`website_tab.js`) picks between
  that relay and a plain `window.open()` based on `gv_desktopMode`, mirroring the existing
  `/export_save_dialog/` pattern used for native "Save As" dialogs.

### Removed
- The interactive PL/pgSQL step debugger: the "Debug Function"/"Debug Procedure" tree menu
  entries, their frontend (`debug.js`, `inner_debugger_tab.js`), and the two Go handlers behind
  them. It was never ported to Go during the 3.6.x rewrite — clicking it always returned "This
  feature is not available." — and reviving it would mean building it again from scratch, not
  just wiring it up, since it depended on a `shared_preload_libraries` PostgreSQL C extension
  that can't be loaded on any managed/cloud Postgres anyway. See Legacy Features & History in
  the public docs.

## [3.9.0] - 2026-07-23

### Added
- First column in query result tables is now pinned (frozen) so it stays visible when scrolling
  horizontally through wide result sets.
- Result tables with many columns now scroll horizontally instead of squeezing all columns into
  the available space; each column has a 120px minimum width. Tables with few columns still
  expand to fill the full width.
- Column headers in query result tables now show a native tooltip on hover with the full column
  name and database type (e.g. `created_at [TIMESTAMP]`), making truncated headers explorable
  without widening columns. The tooltip text is served from `rows.ColumnTypes().DatabaseTypeName()`
  for native Go connections.
- Reduced padding in AG Grid header cells (`4px` left/right) so columns use available width more
  efficiently; truncated header text now shows `…` ellipsis via `text-overflow: ellipsis`.
- Configurable SQL formatting settings in a new "Formatting" tab under Settings: indent character
  (spaces or tab), indent size (2/3/4), comma style (leading/trailing), and keyword case
  (preserve/uppercase/lowercase). Previously all three were hardcoded (4 spaces, leading comma,
  preserve case) with the indent unit limited to 2/4/8 spaces or tab. The conservative heuristic
  only changes recognized SQL keywords, not identifiers or values; unknown edge cases still
  degrade to leaving the input unchanged.
- Intel Mac (x86_64) build target (`build-mac-intel`) and Homebrew Cask support — the macOS release
  now ships separate archives for Apple Silicon and Intel, and the Homebrew cask auto-detects the
  correct architecture on install. CI builds Intel on `macos-13` runners.
- SQL editor code folding beyond plain brackets: `$$...$$` / `$tag$...$tag$` dollar-quoted blocks,
  `IF...END IF`, `CASE...END CASE` (with nesting support), and an indentation-based fallback for
  blocks without explicit delimiters (e.g. a `SELECT` with many indented output columns).

### Fixed
- A query execution error (e.g. a SQL syntax error) showed a modal dialog instead of being routed
  to the query tab's "Messages" panel, and left the "Cancel" button stuck visible with the editor
  read-only, since that code path (`queueQueryError` → `MessageException`) never went through the
  normal query-completion handling that resets tab state. Fixed by routing context-bound query
  errors to a new `queryError` handler that resets the tab (re-enables the editor, hides
  Cancel/commit/rollback), writes the error into the Messages panel, and switches to it — the modal
  is now only shown for errors with no associated query tab.
- Right-clicking a cell in the query results grid and choosing "View Content" or "Copy" did
  nothing, a regression from the Handsontable → AG Grid migration. "View Content" built the
  Bootstrap 5 modal but never called `.modal("show")`; "Copy" called `document.execCommand("copy")`
  against a nonexistent DOM selection, since the AG Grid adapter's `selectCell` only sets grid
  focus/row-selection state, not a browser `Selection`/`Range`. Fixed by showing the modal
  explicitly and by building the copied text from the selected cell range and writing it via the
  existing `uiCopyTextToClipboard` helper.
- `handleChangeActiveDatabase` silently swallowed a malformed/missing request body and still replied
  with a success envelope, instead of the `writeBadRequest` every sibling handler in the same file
  uses — a malformed call would leave the tab's active-database override unset while the frontend
  believed the switch had succeeded, the same class of silent-no-op bug fixed elsewhere in 3.8.0.
- `randomLowerAlnum` used `int(b)%36` to map a random byte to the 36-character token alphabet;
  `256 = 36×7 + 4` gave indices 0–3 (a–d) a probability of 8/256 and the rest 7/256, a mild
  modulo bias. Fixed with rejection sampling — bytes ≥ 252 are discarded and re-rolled, making
  every alphabet character equally probable.
- Expired native sessions persisted in the `nativeSessions` map forever unless the same session
  key happened to be looked up or destroyed again, causing a slow memory leak on long-running
  server deployments. Fixed with a background goroutine (`startSessionReaper`) that removes
  expired entries once per hour, started lazily on the first login.
- Race condition in `querycursor.go`: `continueCursor` loaded the cursor from the sync.Map and
  returned it without synchronization; a concurrent `closeCursor` could `LoadAndDelete` and close
  `sql.Rows` between the lookup and `fetchBlock`'s mutex acquisition, causing undefined driver
  behavior. Fixed by having `continueCursor` return the cursor with its mutex already held; mode 1
  callers use `fetchBlockLocked` directly and unlock after.
- `forwardConn` in `ssh_tunnel.go` spawned two `io.Copy` goroutines but only waited for one;
  the second goroutine could leak indefinitely if `defer remote.Close()` was slow. Fixed by
  moving one `io.Copy` inline and closing the connection in the remaining goroutine.
- `runNativeQueryAllData` in `longpolling.go` used `defer tx.Commit()` — the deferred commit
  ran even when `tx.Query()` failed, silently committing an empty/failed transaction. Fixed by
  switching to `defer tx.Rollback()` with an explicit `tx.Commit()` only on success.
- `pollingClients` map entries in `native_polling.go` were never cleaned up when a browser tab
  crashed or `/clear_client/` didn't fire, causing a slow memory leak on server deployments.
  Fixed with `startPollingReaper`, a background goroutine that removes entries with no update
  in over an hour, started lazily from the first long-poll request.
- `handleRefreshMonitoring` in `generic_handlers.go` ran arbitrary user SQL with no read-only
  guard, unlike the custom monitoring query path; an INSERT/UPDATE/DELETE sent as a monitoring
  refresh would execute silently. Fixed by adding the same `isReadOnlyQuery` check used in
  `custom_monitor_query.go`.
- `writeEnvelope` silently dropped JSON encoding errors, making response truncation invisible
  in logs. Fixed by logging the error when encoding fails.
- `openAppDB` opened a fresh `*sql.DB` pool per request without capping connections, letting
  concurrent requests pile up SQLite lock contention on busy servers. Fixed by capping each
  pool to `SetMaxOpenConns(1)` / `SetMaxIdleConns(1)`; callers still open and close their own
  handle per request.
- `quoteMySQLIdent` in `mysql_routines.go` wrapped identifiers in backticks without escaping
  embedded backticks, allowing SQL injection through database object names containing backticks.
  Fixed with `strings.ReplaceAll(name, "`", "``")`.
- `handleTestConnection` called `openAppDB` then `appDB.Close()` before checking the error from
  `resolveTestConnectionSecrets`, so a panic there would leak the connection. Fixed by closing
  it with `defer` instead.
- `handleClientKeepAlive` created a new `pollingClient` entry on every heartbeat, even when
  no session had ever started polling. Fixed by only updating `lastUpdate` when the client
  already exists in the map.
- `randomLowerAlnum` read one CSPRNG byte per iteration (50+ syscalls for a token). Fixed by
  batch-reading into a larger buffer and iterating in-memory.
- `readFormData` replaced the request body with partial data even when `io.ReadAll` failed,
  so downstream code would process a truncated request body. Fixed by only restoring the body
  on success.
- `reindentSQLSafe` caught `runtime.Error` panics (nil pointer dereference, index out of
  bounds), silently hiding real programming bugs. Fixed by re-panicking on `runtime.Error`.
- `handleGetMonitorUnitList` interpolated user-supplied plugin names directly into JavaScript
  string literals in `onclick` attributes without escaping, allowing HTML injection through
  database-stored monitor unit names. Fixed with a `jsString` helper that escapes `\`, `"`,
  `\n`, and `\r`.
- Running a statement with no result rows (DDL like `CREATE OR REPLACE FUNCTION`, or a DML
  statement with no matching rows) against a native connection left the query tab spinning
  forever with the Cancel button stuck visible, even though the statement had already completed
  successfully server-side. `fetchBlockLocked` in `querycursor.go` returned a nil `[][]string`
  for a zero-row result, which encodes to JSON `null`; the frontend's chunk accumulator
  (`long_polling.js`) does `tempData.concat(v_data.v_data)`, and `[].concat(null)` produces
  `[null]` instead of `[]`, so the grid renderer tried to read `.length` off that `null` "row"
  and threw — an exception silently swallowed by an empty `catch` in the long-polling loop,
  before the code that hides the spinner/Cancel button ever ran. Fixed by initializing the
  block as `make([][]string, 0, blockSize)` so an empty result always encodes as `[]`, matching
  the convention already used by `runNativeQueryAllData` and `handleCommitOrRollback`.
- `resolveTestConnectionSecrets` (test_connection.go) fetched a saved connection's stored
  password/SSH-tunnel credentials by id with no ownership or public check at all — any
  authenticated user could point `/test_connection/` at a connection id belonging to another
  user, override the target server/port with one they control, and leave the password blank to
  reuse the victim's stored secret, which would then be dialed straight to the attacker's host.
  Fixed by applying the same owner-or-public check `connection_info.go`/`terminal.go` already use
  for every other route that reads a saved connection's secrets.
- `renderWorkspacePage` substituted the username and several user-configurable settings (CSV
  delimiter, theme, indent character/size, comma style, keyword case — none validated against a
  charset or enum before being saved) into `workspace.html` with no escaping at all, both as raw
  HTML and inside single-quoted JS string literals, unlike the Django template this replaced
  (auto-escaped by default). A superuser could plant a malicious username to XSS any user who
  later loaded their workspace (session/credential theft); any user could self-XSS via a crafted
  setting. Fixed with HTML escaping for the HTML context and a dedicated JS-string escaper (also
  guarding against a `</script` breakout) for the JS context.
- `handleTempFiles`'s sibling-directory check used `strings.HasPrefix(filePath, dir)` with no
  trailing-separator check — the classic bug where a sibling directory whose name happens to
  start with the same prefix (e.g. `temp` vs. a future `temp-secret`) would incorrectly pass the
  check. Fixed to use `filepath.Rel` + explicit `..`-prefix rejection, the pattern already used
  correctly next door in `export_save_dialog.go`.
- Several PostgreSQL queries silently returned no rows for any schema/table/column/sequence
  needing identifier quoting (mixed case, reserved words): `postgresqlPrimaryKeys`/
  `postgresqlUniques`/`postgresqlSequences` filtered their schema via
  `quote_ident(relnamespace::regnamespace::text)`, which double-quotes a schema that already
  needed quoting; `postgresqlPropertiesTableField`/`postgresqlDDLTableField` compared a raw
  catalog column name against an already quote_ident()-quoted parameter; `postgresqlRoutineFields`'s
  "returns" pseudo-row and `postgresqlTemplateSelectFunction`'s function-id match were missing a
  `quote_ident()` every other producer of that id string applies. Fixed across all of them and
  live-verified against real quoted schema/table/column/sequence/function names.
- `GetObjectDescription`'s "role" spec queried `shobj_description` against `pg_roles` (a view)
  instead of `pg_authid` (the real catalog backing role comments), so `COMMENT ON ROLE` always
  showed as empty. Its "rule" spec matched only by rule name, which is only unique per table, so
  two tables with an identically-named rule could misattribute the comment to the wrong table.
  Both fixed — the latter by reading straight off `pg_rewrite`'s own oid instead of joining by name.
- `postgresqlExcludes`' attribute list wasn't guaranteed to come back in the same order as its
  paired operator list for a multi-column `EXCLUDE` constraint, which could scramble which
  operator applies to which column. Fixed with explicit `unnest(...) with ordinality` ordering on
  both sides.
- `postgresqlChangeRolePassword` re-quoted an already quote_ident()-quoted role name a second
  time, so changing the password of any role needing quoting (mixed case, reserved word) failed
  outright with "role does not exist" (verified live). It also hashed the md5 password verifier
  against that same still-quoted string rather than the real role name, meaning even a successful
  change would have set a verifier the real login flow could never match. Fixed by unquoting back
  to the raw role name before hashing, then re-quoting only for the DDL text; live-verified
  end-to-end (password changed, then logged in with it).
- `mysqlFunctionFields`/`mysqlProcedureFields` ordered their parameter list by `seq desc`,
  reversing the declared parameter order and putting a function's return type last instead of
  first (a copy-paste inversion — Oracle's equivalents already used ascending order). Fixed.
- `oracleFunctionDefinition`/`oracleProcedureDefinition` ignored `p_schema` when asking
  `dbms_metadata.get_ddl` for a function/procedure's DDL, so viewing one owned by any schema other
  than the connected user's own silently failed or returned the wrong object — the same class of
  bug already fixed elsewhere in this file's Properties/DDL/FK queries. Fixed by threading the
  schema through as `get_ddl`'s third argument.
- `sqlitePrimaryKeys` emitted one row per primary-key *column* instead of one per constraint, so
  any table with a composite primary key showed duplicate "Primary Key" tree nodes. Fixed.
- `handleTerminalRequest`/`openOrReuseConsoleSession` had no guard against two near-simultaneous
  requests for the same brand-new tab both seeing "no live session" and both opening one — the
  loser's SSH client/PTY (or DB connection) then leaked forever, since only whichever session won
  the final map store could ever be closed later. Fixed with a per-tab lock shared by both.
- `activeDatabaseMap` (active_database.go) and `passwordMemoryMap` (password_prompt.go) had no
  cleanup at all, unlike `nativeSessions`/`pollingClients` (each already fixed with their own
  reaper) — the latter held a remembered plaintext password in memory indefinitely, well past its
  own timeout window. Fixed by sweeping both alongside the existing hourly session reaper.

## [3.8.0] - 2026-07-16

### Added
- Native application menu bar for the Wails desktop shell (OmniDB/Edit/View/Window/Help), wired
  through `WindowExecJS` so menu items reach the loaded page regardless of which origin served it
  (`workspace.html` is served entirely by `go-server` via a full top-level navigation, never through
  Wails' own asset server, so the more obvious `window.runtime` event-bridge approach silently never
  worked). Covers About, Settings, Connections, Snippets, Switch Menu, toggling the database tree and
  Properties/DDL panel, Getting Started, Keyboard Shortcuts, and external links; Quit and the external
  links are native. Deliberately a fully custom top-level menu instead of `menu.AppMenu()`'s macOS role,
  to keep a proper app-level About/Settings entry instead of a generic native About panel.
- `Cmd`/`Ctrl+Shift+C`/`S`/`M` keyboard shortcuts for Connections/Snippets/Switch Menu, matching the
  existing Shift-qualified pattern used for Toggle Properties/DDL Panel.
- Properties/DDL support for PostgreSQL database nodes and all other previously-unported object types
  in the tree (role, tablespace, extension, schema, sequence, function/procedure/aggregate/trigger
  function, domain, composite/enum type, materialized view, fdw/foreign server/foreign table/user
  mapping, event trigger, publication, subscription, statistics object) — expanding any of these
  always dead-ended in "This feature is not available." since the Go migration; now reuses existing
  DDL infrastructure where PostgreSQL has it and hand-synthesizes the rest the same way pgAdmin/DBeaver
  do, live-verified against a real PostgreSQL 16 server.
- Native OS "Save As" dialog for exporting query results in the desktop app: `go-server` relays the
  request over a loopback HTTP hop to a tiny server the Wails process now runs
  (`wails-app/savedialog.go`), since `workspace.html`'s origin never gets a direct Wails runtime
  binding. Browser/server (`-H`) mode is unaffected and keeps the previous "the file is ready, click
  to download" link.
- Query tabs opened through the native Go query path are now actually persisted (`OmniDB_app_tab`,
  including a new `last_used` column with an automatic schema migration for existing installs) and
  restored in most-recently-used order on reconnect — the frontend already sent the fields needed for
  this on every run, but the Go query handler silently dropped all of them since the migration, so no
  native query ever created or updated a tab record.
- Switching to a sibling database within a PostgreSQL connection tab (the tree's "this node is a
  different database" prompt) now actually changes which database subsequent queries/listings in that
  tab hit, not just the tab's title — previously a no-op left over from an incorrect assumption during
  the Go migration that no route needed it.
- The desktop app now feels less like a bare web page: the native/system right-click context menu and
  text selection (drag-highlight, iOS-style press-and-hold callout) are suppressed everywhere except
  editable fields, the Ace-based SQL/console/DDL editors, Handsontable grids, and query status/error
  text.
- New public documentation chapter, "24. Editor Keyboard Shortcuts", listing the Ace editor's own
  shortcut set (line operations, selection, multicursor, navigation, find/replace, folding) — this
  content used to live only on an in-app `/shortcuts/` help page (see Removed).

### Fixed
- Custom and built-in monitoring units' live charts threw `v_object.labels[0] is undefined` starting
  on their second refresh — `handleRefreshMonitorUnits` kept returning the full Chart.js constructor
  shape instead of the flat labels/datasets shape the frontend expects after the first refresh.
- PostgreSQL connections created via the "Connection string" field (server/port/database left blank)
  had that string silently discarded everywhere it mattered, so every such connection actually hit
  whatever database libpq's empty-host default resolves to (a local Unix socket) instead of the
  configured target.
- Running a query from the Query tab never wrote anything to Command History (the insert side was
  never ported during the PostgreSQL long-tail migration), and once history rows did start being
  saved, a string-vs-string date comparison bug meant every row silently failed the default "Last 6
  Hours" filter (and every other date range) regardless of its actual time-of-day, affecting both
  Query and Console history.
- The Settings dialog could hang or stack a second modal backdrop if reopened while already open, and
  Esc didn't close it at all (`keyboard: false` was left over from an unrelated change). Both fixed;
  the equivalent Plugins-dialog bug is moot now that the Plugins dialog is gone entirely (see Removed).
- Three separate bugs in the PostgreSQL "switch to a sibling database" tree flow each left the clicked
  node's spinner stuck forever: dismissing the confirmation dialog via Escape/the X button/a backdrop
  click (rather than Yes/No) never resolved the pending callback; `selectedDatabaseNode` being unset
  threw instead of being guarded; and the tab title update used raw DOM calls (`.innerHTML`/
  `.appendChild`) against what is actually a jQuery collection, which silently no-ops/throws. A related
  root-cause fix keeps the tab's notion of "currently selected database" in sync with
  `current_database()` as queried live by the backend, instead of only ever the saved connection's
  static field, which could never match for connection-string-only connections or a renamed database.
- Two dialogs still showed literal escaped HTML (`&lt;br/&gt;`, `&lt;b&gt;...&lt;/b&gt;`) instead of
  rendered markup — the "please close any tabs of type X before changing connection" message and the
  copy-to-clipboard confirmation — both missed by 3.7.0's fix for the same class of bug (the shared
  `showAlert` helper itself needed a new opt-in `p_is_html` parameter, defaulting to plain-text-safe).
- The Settings dialog was missing its `<h5>` title entirely (only the close button showed), the
  Connections/Edit Connection modals now resize smoothly instead of jumping at Bootstrap's fixed
  breakpoints, and dark theme now styles the modal title text color, which had no rule at all.
- Graceful shutdown could block for up to `httpServer.Shutdown`'s full timeout waiting on any
  in-flight long-polling request; those requests now also select on a shutdown-scoped context and
  return immediately once shutdown begins.
- `/static/temp/` (generated export files) is now served through an explicit handler that verifies the
  resolved path can't escape the temp directory and forces `Content-Disposition: attachment` so a
  CSV/XML/etc. export downloads instead of rendering inline in the browser, instead of a bare
  `http.FileServer`.
- `/save_config_user/` silently failed to persist font size: the frontend sends it as a JSON string,
  which failed to unmarshal into the handler's previous `int` field.

### Changed
- Boolean values in query result grids now display as `true`/`false` instead of `1`/`0`, and in
  the console transcript as `true`/`false` instead of `True`/`False`, matching PostgreSQL's own
  text output convention.
- `TIMESTAMPTZ` values in query result grids and the console transcript no longer include the
  timezone abbreviation (`CET`/`CEST`/etc.) — they now render with the numeric UTC offset only
  (e.g. `2026-07-17 14:30:00.123456+02:00`), matching PostgreSQL's own text output.
- Documentation nav (`docs/en/docs/*.html`, `docs/llms.txt`, `docs/llms-full.txt`, `docs/sitemap.xml`)
  updated for the new "Editor Keyboard Shortcuts" chapter, with a cross-reference added from the
  "Writing SQL Queries" chapter.

### Removed
- The entire plugin system: the Plugins dialog and toolbar link, the native menu's "Plugins" item, all
  six backend routes and the `plugins_stub.go` fallback, and the documented "Plugin API" — it always
  showed an empty grid and any upload attempt always failed, with no Go equivalent to Django's dynamic
  plugin loading and no path forward, so removing it outright was more honest than leaving a dead
  dialog in place.
- The in-app `/shortcuts/` static help page — its Ace-editor shortcut reference now lives in the public
  docs instead (see Added).

## [3.7.0] - 2026-07-15

### Added
- Custom monitoring units now actually run: a unit's "script" is a single SQL query
  (`SELECT`/`WITH` only) instead of the old Python `script_chart`/`script_data` pair, which had
  no equivalent since the Go migration and always returned "not supported". Supports the same
  three shapes the 17 built-in units already use — `grid` (raw columns/rows), `chart`
  (one row per category, Bar/Pie/Doughnut/Line picked from a dropdown), and `timeseries`
  (one row, each numeric column becomes an appended line series). The `graph` unit type is
  dropped for custom units — it never had a working implementation or a built-in example to
  model one on.
- `-H`/`--host` CLI flag for `go-server`, restoring the documented "OmniDB Server"
  network-accessible deployment mode, which was actually impossible until now (the listener was
  hardcoded to `127.0.0.1` with no way to change it). Ignored in desktop app mode (`-A`), which
  always stays loopback-only. The loopback-only `/internal/shutdown/` endpoint is now only
  registered when the effective listen host is actually loopback.

### Fixed
- Several dialogs showed literal escaped HTML (`&lt;input ...&gt;`) instead of a real input
  field or formatted text: "New Group"/"Rename Group" and the SSH password prompt in
  Connections, renaming a tab, creating/renaming a snippet and the snippet overwrite warning,
  changing a PostgreSQL role's password, and the "change active database" confirmation. All
  were broken by an earlier XSS-hardening pass that switched the shared modal helpers from
  `innerHTML` to `textContent`; each caller now builds its own DOM nodes instead of the shared
  helper re-interpreting HTML strings.
- The monitoring-unit "Test" modal threw silently for `grid`/`chart`/`timeseries` results (a
  variable was read before being assigned), leaving the modal blank — never previously
  reachable since custom units always errored out first.

### Changed
- Documentation (`docs/en/docs/`, `docs/llms.txt`, `docs/llms-full.txt`) updated to match the Go
  backend: removed stale WebSocket, Django/CherryPy/Tornado, PyInstaller, Oracle Instant Client,
  and plugin-system content, rewrote the OmniDB Server deployment page around `-A`/`-H`/`-p`/`-d`,
  and replaced the monitoring dashboard's Python-script tutorial with the new SQL-query one.
- Existing custom monitoring units saved before this release still hold Python source in their
  query field; they'll now fail with a SQL syntax error instead of "not supported" and need to be
  rewritten as SQL queries.

### Removed
- `support_matrix.xlsx` and the empty, already-gitignored `build_deps/` directory.

## [3.6.0] - 2026-07-14

### Removed
- Django, CherryPy, and PyInstaller entirely — from the build, the runtime, and the source tree.
  The Go backend (`go-server/`) is now the sole server implementation; the Wails shell only ever
  spawns `omnidb-go-server`, never a Python process. The old Django source tree, `requirements.txt`,
  `pyproject.toml`, `Dockerfile`, and the Python virtualenv are all gone from the repository.

### Fixed
- The desktop app could get stuck on the loading screen indefinitely: a fast-starting Go backend
  could emit its "ready" event before the frontend had finished registering its listener, and the
  event was silently dropped. This never surfaced while Django (slow to start) was the backend.
  The frontend now explicitly signals the backend once it's listening, instead of the backend
  guessing when that's safe.
- The loading screen's version label was hardcoded and had drifted out of sync with the app's
  actual version; it's now kept in sync automatically on every build.
- A brand-new install (no pre-existing `~/.omnidb`) had no way to create the app database's schema
  or a default account, now that Django's `manage.py migrate` no longer exists to do it — the Go
  backend now bootstraps the schema and a default `admin`/`admin` account itself on first run
  against an empty database, and is a no-op against any existing one.

### Changed
- CI (`tests.yml`) now builds, vets, and tests the Go backend and Wails shell directly, instead of
  testing the now-removed Django application.

### Added
- Native login/session handling in the Go backend (Django-compatible PBKDF2 password
  verification), replacing Django as the browser-facing auth front door via a trusted-header
  interop mechanism, while every still-unmigrated Django route keeps working unchanged.
- Native `/workspace/` page render and root `/` (`check_session`/`check_session_message`).
- Native static asset serving — fonts, images, CSS, and JS are now embedded directly into the Go
  binary instead of served by CherryPy.
- Full PostgreSQL "long-tail" natively in Go: ~45 previously Django-only routes (checks,
  exclude/rule constraints, event triggers, inheritance/partitions, extended statistics,
  materialized views, functions/procedures/aggregates, sequences/types/domains, replication
  slots/publications/subscriptions, foreign data wrappers) and its ~123-template DDL wizard.
- Native user management and monitoring dashboard (16 built-in PostgreSQL monitoring units plus
  1 MySQL unit reimplemented natively).
- `kill_backend` for MySQL/MariaDB/Oracle and `get_sqlite_version`, natively in Go.
- Data export extended with XLSX, TSV, Markdown, JSON, and XML output formats alongside CSV.

### Fixed
- `delete_connection` left orphaned `Tab`/`QueryHistory`/`ConsoleHistory`/`MonUnitsConnections`/
  `GroupConnection` rows behind instead of cascading the delete.

### Security
- Oracle's `kill_backend` now validates its `sid,serial#` argument against a strict pattern before
  use, since `ALTER SYSTEM KILL SESSION` has no bind-parameter form.
- Desktop auto sign-in is no longer reachable at all unless the server is actually running in app
  mode, closing an unauthenticated login backdoor that existed for server/web deployments.

## [3.4.0] - 2026-07-13

### Added
- New Go backend (`go-server/`) that progressively takes over the Django/CherryPy backend as a
  strangler-fig migration, with zero change to the frontend or its JSON API contract:
  - Native tree introspection, DDL, properties, and query execution for SQLite, PostgreSQL,
    MySQL, MariaDB, and Oracle.
  - Edit-data grid, explicit transaction support (`COMMIT`/`ROLLBACK`) for the native query path,
    and a resumable multi-statement SQL console.
  - A native SSH terminal and SSH-tunneled connection testing.
  - DB-agnostic workspace routes (`get_database_list`, `draw_graph`, `get_autocomplete_results`,
    `change_active_database`, `save_config_user`) and connections/groups/snippets CRUD
    (`save_connection`/`test_connection`/`delete_connection` and friends).

### Changed
- `wails-app/backend.go` now launches the new Go proxy instead of spawning the Django server
  directly.

### Fixed
- PostgreSQL properties' "Referenced Columns" for foreign keys resolved the wrong table's
  attribute numbers whenever the two tables' column orderings differed.
- The PostgreSQL properties panel's "Cache Offset" column, based on a system column removed in
  PostgreSQL 18, is no longer shown (it already silently failed against current PostgreSQL either
  way).
- Several MySQL/MariaDB tree-introspection queries used `SELECT DISTINCT ... ORDER BY` on a column
  outside the selected list, which MySQL 8/MariaDB reject outright.
- MariaDB-only `algorithm` column no longer queried against MySQL 8's `information_schema.views`,
  where it doesn't exist.
- Oracle's foreign-key introspection used `user_constraints`/`user_cons_columns` (only the
  connected user's own constraints) instead of `all_constraints`/`all_cons_columns`, unlike the
  matching PK/unique queries in the same file.
- Oracle's `GetProperties`/`GetDDL` ignored the schema argument passed in from the frontend,
  silently returning empty properties/DDL for any object outside the connected user's own schema.
- Deleting a snippet folder or a connection group left orphaned rows behind instead of cascading
  the delete, since SQLite doesn't enforce Django ORM's `on_delete=CASCADE` at the schema level.
- Saving an existing SQL snippet doubled every single quote in its text on each edit.
- `get_groups` returned `null` instead of an empty list for a group with no connections.

### Security
- The query editor's autocomplete and the edit-data grid no longer interpolate cell/filter values
  directly into SQL text — both now use real bind parameters, closing a SQL injection gap present
  in the original implementation.

## [3.3.0] - 2026-07-03

### Fixed
- Properties and DDL panels showing nothing for any tree item (table, column, role, etc.) across
  all database types — `outer_connection_tab.js` initialized a new connection tab's
  `treeTabsVisible` flag to `false` while the panel is actually visible by default, so every
  `tree.clickNodeEvent` handler silently no-opped its properties/DDL fetch
- Static JS/CSS fixes not taking effect after an app rebuild — `omnidb-server.py` serves static
  assets with a 24h `Expires` header, and the cache-busting query string only changed on a manual
  version bump, so a browser/webview could keep serving a stale cached copy of a file across app
  restarts for up to a day. Static asset URLs now carry a `STATIC_CACHE_BUST` token generated fresh
  on every server process start, forcing a refetch after every restart

## [3.2.2] - 2026-07-03

### Fixed
- Connections dialog failing to open with an HTTP 500 error — `connections.py` was missing the
  `_parse_post_data()` / `_bad_request()` helpers introduced in 3.2.1, causing a `NameError` on
  every request to `/get_connections/`
- Tooltips rendering raw HTML tags as literal text instead of formatted content —
  `getAttributesOmniDBTooltip()` in workspace.js was escaping pre-built HTML fragments instead of
  just their user-supplied data

### Security
- Escape connection alias, connection string, and tunnel details before interpolating them into
  tooltip and tab-title HTML in workspace.js, outer_connection_tab.js, and outer_terminal_tab.js,
  closing a stored-XSS gap left by the 3.2.1 hardening pass
- Replace the deprecated Homebrew Cask `depends_on macos: ">= :ventura"` string-comparison syntax
  with `depends_on macos: :ventura` in the release Cask generator

## [3.2.1] - 2026-06-30

### Fixed
- Replace unsafe `innerHTML` assignments with `escapeHtml()`, `textContent`, or DOM API across
  query, debug, connections, monitoring, users, notification_control, workspace, console,
  autocomplete, tree (PostgreSQL/MySQL/Oracle/MariaDB/SQLite), edit_data, and tree_snippets
- Add `sanitizeLegend()` to strip event handlers from Chart.js `generateLegend()` output
- Add null guards before `getSelected()[0][0]` in console, autocomplete, plugin_hook, and edit_data
- Replace `bare except: None` with `except Exception` + `logger.error()` in all views
- Normalize `== None` / `!= None` comparisons to `is None` / `is not None` across all views
- Apply consistent code formatting (Prettier) across all JS, SCSS, and CSS files

### Security
- Replace `window[fn]()` dynamic dispatch with an explicit function whitelist in workspace.js
- Add `_parse_post_data()` / `_bad_request()` helpers to all view endpoints — validates POST body
  and returns HTTP 400 on malformed or missing input instead of crashing with an unhandled exception
- Add `user=request.user` ownership filter to Connection, Group, Tab, MonUnits,
  MonUnitsConnections, SnippetFile, and SnippetFolder ORM queries to prevent IDOR
- Set `os.chmod(0o600)` with `try/finally` cleanup for SSH key temporary files

## [3.2.0] - 2026-05-08

### Added
- AG Grid v28 to replace the deprecated Handsontable data grid
- `AgGridAdapter` — custom wrapper providing backwards-compatible API and a custom context menu
- ACE editor upgraded to v1.37.3 with native light/dark theme support
- Bootstrap 5.3.3 migration (from v4), including a jQuery shim for modal compatibility
- `PickleSerializer` for Django sessions to maintain compatibility with non-JSON-serializable data
- GitHub Actions workflows for automated testing, linting, and PyInstaller build checks
- Comprehensive test suite covering models, views, and utilities (75 tests)
- `llms.txt` and `llms-full.txt` with SEO link tags across documentation pages
- Vertical resizable splitter between the database tree and the editor panel
- 12px padding to the query editor for improved readability

### Changed
- Django upgraded from 4.2 to 6.0.4
- `psycopg2-binary`, `social-auth-app-django`, and `pgspecial` updated for better stability
- Redesigned icons and their placement in the main menu
- Redesigned "About" dialog and monitoring dashboard aesthetics
- macOS UI: softer button colors, rounded corners (8px), subtle shadows, transparency/blur for
  modals and panels
- Scrollbar styling reduced to 6px subtle bars; native OS appearance enforced for text inputs
- Over 200 documentation images converted to WebP, reducing asset size by ~35%

### Fixed
- PostgreSQL connection issues in bundled macOS application
- Sorting inversion and numeric detection in AgGridAdapter
- Dark mode: use CSS variables consistently across all themed components, context menus, and grids
- macOS bundled library rpaths and app launcher environment
- `SyntaxWarnings` related to invalid escape sequences (Python 3.14 compatibility)

### Removed
- Handsontable (replaced by AG Grid)
- Bootstrap 4 CSS and JavaScript
- Vagrant configuration files and unused hardcoded OAuth credentials
- Unminified `bootstrap.css` from static files

### Security
- Properly signed macOS server native libraries with ad-hoc code signing

## [3.1.2] - 2026-01-30

### Added
- `sqlserver-dark` theme for SQL Server syntax highlighting
- `FUNDING.yml`

### Changed
- ACE editor upgraded to 1.43.6
- Bootstrap upgraded to 4.6.2
- Chart.js upgraded to 2.9.4
- FontAwesome upgraded to 5.15.4
- Popper.js upgraded to 1.16.1
- Roboto upgraded to v3.015; Roboto Mono upgraded to v3.001
- Documentation moved to new domain omnidb.net with improved mobile responsive navigation
- Default editor theme changed to `sqlserver` (light) with automatic dark variant
- Refactored Makefile for improved cross-platform support and build reliability
- `chromium-args` added to `package.json` for correct panel and data persistence in packaged builds
- Replaced hardcoded asset versioning with dynamic variable

### Removed
- Unminified `bootstrap.css` from static files

### Security
- Bootstrap 4.6.2 addresses multiple XSS vulnerabilities
- ACE editor 1.43.6 fixes unsafe dynamic method access
- Chart.js 2.9.4 resolves prototype pollution vulnerability (CVE-2020-7746)

## [3.1.1] - 2026-01-22

### Added
- PostgreSQL 17+ compatibility: fixed checkpoint monitoring query

### Changed
- Django upgraded to 4.2.27
- `social-auth-app-django` pinned to 5.4.1 to restore working OAuth flows
- Documentation: full dark mode support synced with system preference, responsive design
- Makefile now automatically calls `pip install -r requirements.txt` from build targets

### Fixed
- CSS padding — tab button is now properly centered

## [3.1.0] - 2026-01-16

### Added
- Native Apple Silicon (arm64) support via NW.js v0.107.0
- Automatic OS theme switching (light/dark) — removed manual theme selector
- Comprehensive HTML documentation suite
- Makefile: zero-config build with automatic NW.js dependency download and caching
- Makefile: `make dist` target to package the app into a ZIP archive

### Changed
- NW.js updated to v0.107.0 (arm64)
- jQuery upgraded to 3.7.1
- Chart.js upgraded to 2.7.3
- Bundle ID set to `cz.80.omnidb` to resolve keychain conflicts
- Improved responsiveness and macOS integration
- Refactored layout panels for a cleaner interface

### Fixed
- Application now displays as "OmniDB" (not "nwjs") in the macOS menu bar with the correct icon
- Ad-hoc signing and quarantine removal fix "Safe Storage" permission prompts on macOS

## [3.0.3] - 2023-05-10

### Added
- `--password` option to `--createconnection` CLI flag

### Changed
- Improved connection management UI
- Reduced false-positives from security tools

### Fixed
- Query tab: editor key behaviour for up/down arrows
- Console tab: `\describe` command for tables in PostgreSQL 12+
- Console tab: background theme color on console output

## [3.0.0] - 2022-08-01

### Added
- PostgreSQL 13 support
- Database structure tree and Properties/DDL tabs
- LDAP/Active Directory authentication
- PostgreSQL as backend database option
- Graphical explain component
- Connection sharing between users

### Changed
- Switched from WebSocket to Long Polling
- Better connection pooling
- NW.js replaces Electron
- Enhanced keyboard shortcuts per OS
