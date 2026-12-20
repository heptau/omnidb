# OmniDB

[![License](https://img.shields.io/badge/License-MIT-green.svg)](LICENSE)
[![Release](https://img.shields.io/github/v/release/heptau/omnidb.svg?label=Release)](https://github.com/heptau/omnidb/releases)
[![Install with Homebrew](https://img.shields.io/badge/install%20with-Homebrew-orange?logo=homebrew&logoColor=white)](https://www.omnidb.net#installation)
[![docs](https://img.shields.io/badge/docs-OmniDB.net-darkgreen?logo=read-the-docs&logoColor=white&label=Docs)](https://www.omnidb.net)
[![PostgreSQL](https://img.shields.io/badge/PostgreSQL-9.2%2B-336791?logo=postgresql&logoColor=white)](https://www.postgresql.org/)

An open-source database client and administration tool for PostgreSQL, MySQL, MariaDB, Oracle, SQL Server, Firebird and SQLite. It runs as a **desktop app** (macOS, Windows, Linux) or as **`omnidb-server`**, a single-binary, self-hosted **multi-user web server** with SSH tunnelling. Written in Go.

> **Not the legacy OmniDB (Python/Django).** This is the actively maintained Go rewrite of the original Python/Django [OmniDB/OmniDB](https://github.com/OmniDB/OmniDB), whose development stopped around 2020. It continues the same repository and git history: the backend was rewritten in Go and the desktop shell replaced with Wails. See [Legacy Features & History](https://www.omnidb.net/en/legacy_features_and_history.html).

**Website**: https://www.omnidb.net

> **Note:** Large parts of this project's code and documentation are developed with the assistance of AI/LLM tools (e.g. Claude). Every change is reviewed by a human maintainer before release — see [CONTRIBUTING.md](CONTRIBUTING.md#ai-assisted-development).

## Features

- **Multi-Database Support**: PostgreSQL, MySQL, MariaDB, SQLite, Oracle, MS SQL Server, Firebird
- **Cross-Platform**: Runs on Windows, macOS, and Linux
- **Modern UI**: Dark/Light theme, either following the OS preference or set manually
- **Advanced SQL Editor**: Syntax highlighting, context-aware completion on every engine, live inspections (`UPDATE` without `WHERE`, `= NULL`, unknown tables…), go to definition / find usages / rename, live templates, named `:parameters`, local history, code formatting
- **Query Results**: Filter, record view, copy as `INSERT`/JSON/Markdown/CSV, column statistics, chart (bar, line, pie, doughnut), export as SQL `INSERT`
- **Table Tools**: Edit Data with go-to-referenced-row, import CSV/TSV/JSON, dump and restore to SQL, generate JOIN/CRUD scripts
- **Compare**: Schema and table-data comparison between two connections, with a sync script you review and run
- **Scheduled Queries**: Run SQL on a connection every N minutes, with a history of the runs
- **Version Control**: Snippets, custom monitoring units and scheduled queries kept in a git repository (built in, no `git` install needed)
- **Workspace**: Search Everywhere (double Shift), bookmarks, read-only connections, and a navigation panel whose items, order and divider you configure
- **Visual Explain**: Graphical display of query execution plans
- **Notify Panel**: Live `LISTEN`/`NOTIFY` (PostgreSQL), `DBMS_ALERT` (Oracle) and `POST_EVENT` (Firebird) message streaming
- **SSH Tunneling**: Secure database connections via SSH
- **User Management**: Built-in user system (users and superusers) for the multi-user server
- **Passkeys**: Passwordless WebAuthn sign-in for `omnidb-server` (Touch ID, Windows Hello, security keys, synced passkeys), enforced per user, with single-use invitation links for new users

## Desktop app or web server

| | Desktop app | `omnidb-server` |
|---|---|---|
| For | One person, local use | A team, self-hosted |
| Login | Automatic, local only | Users and roles |
| Install | Homebrew, installer, release archive | Release archive (single binary) |
| Docs | [Desktop App](https://www.omnidb.net/en/desktop_app.html) | [Deploying omnidb-server](https://www.omnidb.net/en/deploying_omnidb-server.html), [Security and Multi-user Server](https://www.omnidb.net/en/security.html) |

How it compares with pgAdmin, DBeaver, PgManage and DbGate: [Compare with Other Tools](https://www.omnidb.net/en/compare.html). Who maintains it and how it is released: [About the Project](https://www.omnidb.net/en/about.html).

## Quick Start

The easiest way to get OmniDB is a prebuilt release — see
[Installation](https://www.omnidb.net#installation) (Homebrew cask on macOS,
or a direct download from
[Releases](https://github.com/heptau/omnidb/releases)).

To build from source:

```bash
git clone https://github.com/heptau/omnidb.git
cd omnidb
export PATH="$PATH:$(go env GOPATH)/bin"   # picks up the Wails CLI once installed

make build-mac-arm64    # macOS Apple Silicon
make build-linux        # Linux x64 — must run ON Linux
make build-win          # Windows x64 — cross-compiles from macOS/Linux
```

Run `make help` for the full list of targets. The only prerequisite is Go —
the Makefile installs the Wails CLI itself if it's missing.

## Tech Stack

- **Backend**: Go — see `go-server/` and `AGENTS.md` for details
- **Frontend**: HTML, CSS, JavaScript (server-rendered, no SPA framework)
- **Desktop shell**: Wails/Go — see `wails-app/` and `AGENTS.md` for details
- **Database**: PostgreSQL, MySQL, MariaDB, Oracle, MS SQL Server, Firebird, SQLite
- **Libraries**: ACE Editor, Chart.js, Bootstrap

## Requirements

- Go (to build from source) — see `AGENTS.md` for the exact toolchain notes

## License

MIT License - See LICENSE file

## Screenshots

![OmniDB workspace, light theme](https://raw.githubusercontent.com/heptau/omnidb/master/docs/assets/screenshot.webp)
![OmniDB workspace, dark theme](https://raw.githubusercontent.com/heptau/omnidb/master/docs/assets/screenshot-dark.webp)
