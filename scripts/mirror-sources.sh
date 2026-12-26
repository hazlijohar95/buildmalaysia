#!/usr/bin/env bash
# Uploads the source PDFs under data/raw to a GitHub release, each named <sha256>.pdf, for machines a publisher
# does not answer. CI reads it when the repository variable PIPELINE_SOURCE_MIRROR is
# https://github.com/<owner>/<repo>/releases/download/source-pdfs. Every file is still checked against the hash
# pinned in pipeline/src/pipeline/sources.py and state_sources.py, so the mirror cannot change a figure.
#
#   scripts/mirror-sources.sh                       # every PDF under data/raw
#   scripts/mirror-sources.sh data/raw/states/*/*.pdf
#
# Needs gh, logged in with permission to create releases. Safe to rerun: a file already uploaded is skipped.
set -euo pipefail

tag=source-pdfs
cd "$(dirname "$0")/.."
files=("$@")
if [ ${#files[@]} -eq 0 ]; then mapfile -t files < <(find data/raw -name '*.pdf' | sort); fi

gh release view "$tag" >/dev/null 2>&1 ||
  gh release create "$tag" --title "Source PDFs" --latest=false \
    --notes "Copies of the government PDFs the pipeline reads, each named by its sha256. See scripts/mirror-sources.sh."
uploaded=$(gh release view "$tag" --json assets --jq '.assets[].name')

staging=$(mktemp -d)
trap 'rm -rf "$staging"' EXIT
for f in "${files[@]}"; do
  name="$(sha256sum "$f" | cut -d' ' -f1).pdf"
  if grep -qx "$name" <<<"$uploaded"; then echo "kept     $f"; continue; fi
  ln -s "$PWD/$f" "$staging/$name"
  gh release upload "$tag" "$staging/$name"
  echo "uploaded $f as $name"
done
