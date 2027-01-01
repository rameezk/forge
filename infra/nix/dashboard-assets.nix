{
  lib,
  runCommand,
  curl,
  forge-runner,
}:
let
  runtime = "${forge-runner}/lib/forge-runtime";
in
runCommand "dashboard-assets"
  {
    nativeBuildInputs = [ curl ];
    meta.description = "Migrates a fresh state directory with the packaged forge-migrate, starts the packaged forge-frontend on a unix socket and fetches over it, checking a page links a content-hashed stylesheet that the dashboard serves as the package's Tailwind build, styling the page's classes, with an immutable cache header, that the new UI links its own the same way and serves its packaged font, with the font's licence text beside it, that it loads the packaged idiomorph and live client the same way, and that the build-only Tailwind toolchain does not ship.";
  }
  ''
    fail() { echo "$1"; shift; for file in "$@"; do cat "$file"; done; exit 1; }

    [ ! -e ${runtime}/node_modules/@tailwindcss/typography ] && [ ! -e ${runtime}/node_modules/tailwindcss ] && [ ! -e ${runtime}/node_modules/@tailwindcss/cli ] || fail "the packaged runtime ships the build-only Tailwind toolchain"

    font=${runtime}/packages/frontend/assets/fonts/JetBrainsMono.woff2
    licence=${runtime}/packages/frontend/assets/fonts/OFL.txt
    [ -s "$font" ] || fail "the packaged dashboard lacks the font file $font"
    [ -s "$licence" ] || fail "the packaged dashboard lacks the font's licence text $licence"
    grep -q 'SIL OPEN FONT LICENSE Version 1.1' "$licence" || fail "$licence is not the SIL Open Font License 1.1"

    export FORGE_STATE_DIR="$(mktemp -d)"
    export FORGE_FRONTEND_SOCKET="$FORGE_STATE_DIR/dashboard.sock"
    base="http://dashboard"
    fetch() { curl --unix-socket "$FORGE_FRONTEND_SOCKET" "$@"; }

    ${lib.getExe' forge-runner "forge-migrate"} || fail "forge-migrate failed"

    ${lib.getExe' forge-runner "forge-frontend"} > frontend.log 2>&1 &
    frontend=$!
    trap 'kill $frontend 2>/dev/null || true' EXIT

    for _ in $(seq 100); do
      fetch -sf "$base/workloads" -o page.html && break
      kill -0 $frontend 2>/dev/null || fail "forge-frontend exited:" frontend.log
      sleep 0.1
    done
    [ -s page.html ] || fail "forge-frontend never served the Runs page:" frontend.log

    href="$(grep -o '<link rel="stylesheet" href="[^"]*"' page.html | sed 's/.*href="//; s/"$//')"
    case "$href" in
      /assets/dashboard-*.css) ;;
      *) fail "the Runs page links no hashed stylesheet:" page.html ;;
    esac

    fetch -sf -D headers.txt "$base$href" -o served.css || fail "the linked stylesheet $href is not served"
    grep -qi '^content-type: text/css' headers.txt || fail "the stylesheet is not served as CSS:" headers.txt
    grep -qi '^cache-control:.*immutable' headers.txt || fail "the stylesheet is not cached as immutable:" headers.txt
    cmp -s served.css ${runtime}/packages/frontend/dist/dashboard.css || fail "the served stylesheet is not the package's build"
    grep -q 'tailwindcss v4' served.css || fail "the served stylesheet is not built by Tailwind v4"
    styles() {
      selector="$(printf '%s' "$1" | sed 's/[^A-Za-z0-9_-]/\\&/g; s/[][\.*^$+?(){}|]/\\&/g')"
      grep -qE "\.$selector([^-A-Za-z0-9_\\\\]|\$)" served.css
    }
    styled=""
    while read -r class; do
      styles "$class" && { styled=$class; break; }
    done < <(grep -o 'class="[^"]*"' page.html | sed 's/^class="//; s/"$//' | tr ' ' '\n' | grep -v '^$' | sort -u)
    [ -n "$styled" ] || fail "the served stylesheet styles none of the Runs page's classes:" page.html
    for rule in \
      '--tw-prose-body:var(--color-fg)' \
      '--tw-prose-links:var(--color-accent-text)' \
      '--tw-prose-pre-bg:var(--color-raised)' \
      'prose-pre\:overflow-x-auto' \
      'prose-table\:my-0' \
      'prose-code\:before\:content-none' \
      'prose-code\:after\:content-none' \
      'blockquote_p\]\:before\:content-none' \
      'blockquote_p\]\:after\:content-none' \
      '\[\&\>div\]\:my-6' \
      '\[\&\>\:first-child\]\:mt-0' \
      '\[\&\>\:last-child\]\:mb-0' \
      'prose-th\:min-w-32' \
      'prose-td\:min-w-32'; do
      grep -qF -- "$rule" served.css || fail "the served stylesheet does not generate the markdown rule $rule"
    done
    [ "$href" = "/assets/dashboard-$(sha256sum served.css | cut -c1-16).css" ] || fail "the stylesheet path $href does not hash its content"

    fetch -sf "$base/next" -o next.html || fail "forge-frontend does not serve the new UI:" frontend.log
    next_href="$(grep -o '<link rel="stylesheet" href="[^"]*"' next.html | sed 's/.*href="//; s/"$//')"
    case "$next_href" in
      /assets/next-*.css) ;;
      *) fail "the new UI links no hashed stylesheet of its own:" next.html ;;
    esac
    fetch -sf -D next-headers.txt "$base$next_href" -o next.css || fail "the new UI's stylesheet $next_href is not served"
    grep -qi '^content-type: text/css' next-headers.txt || fail "the new UI's stylesheet is not served as CSS:" next-headers.txt
    grep -qi '^cache-control:.*immutable' next-headers.txt || fail "the new UI's stylesheet is not cached as immutable:" next-headers.txt
    cmp -s next.css ${runtime}/packages/frontend/dist/next.css || fail "the served new UI stylesheet is not the package's build"
    grep -q 'tailwindcss v4' next.css || fail "the new UI's stylesheet is not built by Tailwind v4"
    grep -qF -- '.bg-surface' next.css || fail "the new UI's stylesheet does not style its own classes"
    [ "$next_href" = "/assets/next-$(sha256sum next.css | cut -c1-16).css" ] || fail "the stylesheet path $next_href does not hash its content"
    grep -qF 'JetBrains Mono' next.css || fail "the new UI's stylesheet does not set its text in JetBrains Mono"
    grep -q 'font-variant-ligatures: *none' next.css || fail "the new UI's stylesheet does not turn ligatures off"

    font_href="$(grep -o '@font-face{font-family:"JetBrains Mono";src:url("[^"]*")' next.html | sed 's/.*url("//; s/")$//')"
    case "$font_href" in
      /assets/jetbrains-mono-*.woff2) ;;
      *) fail "the new UI declares no hashed font of its own:" next.html ;;
    esac
    fetch -sf -D font-headers.txt "$base$font_href" -o font.woff2 || fail "the new UI's font $font_href is not served"
    grep -qi '^content-type: font/woff2' font-headers.txt || fail "the font is not served as WOFF2:" font-headers.txt
    grep -qi '^cache-control:.*immutable' font-headers.txt || fail "the font is not cached as immutable:" font-headers.txt
    cmp -s font.woff2 "$font" || fail "the served font is not the packaged $font"
    [ "$font_href" = "/assets/jetbrains-mono-$(sha256sum font.woff2 | cut -c1-16).woff2" ] || fail "the font path $font_href does not hash its content"

    script() {
      name="$1" source="$2"
      src="$(grep -o "<script src=\"/assets/$name-[^\"]*\" defer>" page.html | sed 's/.*src="//; s/".*//')"
      [ -n "$src" ] || fail "the Runs page loads no deferred, hashed $name script:" page.html
      fetch -sf -D "$name-headers.txt" "$base$src" -o "$name.js" || fail "the $name script $src is not served"
      grep -qi '^content-type: text/javascript' "$name-headers.txt" || fail "the $name script is not served as JavaScript:" "$name-headers.txt"
      grep -qi '^cache-control:.*immutable' "$name-headers.txt" || fail "the $name script is not cached as immutable:" "$name-headers.txt"
      cmp -s "$name.js" "$source" || fail "the served $name script is not the packaged $source"
      [ "$src" = "/assets/$name-$(sha256sum "$name.js" | cut -c1-16).js" ] || fail "the $name script path $src does not hash its content"
    }
    script idiomorph ${runtime}/node_modules/idiomorph/dist/idiomorph.min.js
    script live ${runtime}/packages/frontend/assets/live.js

    echo "the packaged dashboard serves its Tailwind-built stylesheets, its font and its live client scripts under content-hashed, immutable paths, without shipping the Tailwind toolchain" > $out
  ''
