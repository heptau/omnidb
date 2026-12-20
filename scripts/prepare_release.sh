#!/usr/bin/env bash
set -euo pipefail
# =============================================================================
# prepare_release.sh — Bump VERSION, roll CHANGELOG.md's [Unreleased] section
#                       into a dated release entry, commit and push.
#
# Called by: make prepare-release VERSION=X.Y.Z
#            make release VERSION=X.Y.Z (as the first step)
# =============================================================================

DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cd "$DIR/.."

VERSION="${VERSION:?VERSION is required, e.g. make prepare-release VERSION=4.0.0}"

if grep -q "^## \[${VERSION}\]" CHANGELOG.md; then
  echo "Error: CHANGELOG.md already has an entry for [${VERSION}]. Did you already" >&2
  echo "prepare this release, or forget to bump VERSION?" >&2
  exit 1
fi

if ! awk '/^## \[Unreleased\]/{f=1; next} /^## \[/{if(f) exit} f{if ($0 !~ /^[[:space:]]*$/) found=1} END{exit !found}' CHANGELOG.md; then
  echo "Error: CHANGELOG.md's [Unreleased] section is empty (or missing). Add" >&2
  echo "changelog entries before releasing." >&2
  exit 1
fi

echo "==> Checking docs/whats_new.json has an entry for ${VERSION}..."
if ! go run scripts/gen_whats_new.go -version "${VERSION}"; then
  exit 1
fi

echo "==> Bumping VERSION to ${VERSION}..."
echo "${VERSION}" > VERSION

echo "==> Rolling CHANGELOG.md's [Unreleased] section into [${VERSION}]..."
DATE="$(date +%Y-%m-%d)"
awk -v ver="$VERSION" -v date="$DATE" '
  /^## \[Unreleased\]/ {
    print "## [Unreleased]"
    print ""
    print "## [" ver "] - " date
    next
  }
  { print }
' CHANGELOG.md > CHANGELOG.md.tmp && mv CHANGELOG.md.tmp CHANGELOG.md

mkdir -p build
awk -v ver="$VERSION" '
  $0 ~ "^## \\[" ver "\\]" { found=1; next }
  /^## \[/ { if (found) exit }
  found { print }
' CHANGELOG.md > build/release-notes.md

echo "==> Syncing version into go-server/version.go, wails-app/frontend/index.html and wails-app/wails.json..."
make _sync_version VERSION="$VERSION"

echo "==> Regenerating the What's New pages and RSS feeds..."
go run scripts/gen_whats_new.go

git add docs/whats_new.json docs/*/whats_new.html docs/*/whats_new.xml VERSION CHANGELOG.md go-server/version.go wails-app/frontend/index.html wails-app/wails.json
git commit -m "chore(release): v${VERSION}"
git push origin HEAD

echo "==> Prepared release v${VERSION} (commit pushed)."
