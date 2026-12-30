#!/bin/sh
# Assembles the Artifact build: the same game, as a body-only page with the
# stylesheet inlined (the Artifact host supplies <!doctype>, <head> and <body>).
set -e
cd "$(dirname "$0")"   # the server runs this from its own directory
out="${1:-build/page.html}"
mkdir -p "$(dirname "$out")"
{
  echo '<title>Word War 3</title>'
  echo '<link rel="preconnect" href="https://fonts.googleapis.com">'
  echo '<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>'
  echo '<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Saira+Stencil+One&family=Oswald:wght@400;600&family=IBM+Plex+Mono:wght@400;600&display=swap">'
  echo '<style>'
  cat styles.css
  echo '</style>'
  # everything between <body> and </body> of index.html
  sed -n '/<body>/,/<\/body>/p' index.html | sed '1d;$d'
} > "$out"
echo "wrote $out"
