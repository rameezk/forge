#!/usr/bin/env bash
set -euo pipefail

forge="$(git rev-parse --show-toplevel)"
workflow="$forge/.github/workflows/close-complete-specs.yml"
scratch="$(cd "$(mktemp -d)" && pwd -P)"
trap 'rm -rf "$scratch"' EXIT

fail=0

if [ ! -f "$workflow" ]; then
	echo "FAIL: workflow file not found: $workflow"
	exit 1
fi

script="$scratch/script.sh"
awk '
	found && /^$/ { print ""; next }
	found && substr($0, 1, 10) == "          " { print substr($0, 11); next }
	found { exit }
	/^ *- run: \|$/ || /^ *run: \|$/ { found = 1 }
' "$workflow" >"$script"
if ! grep -q '[^[:space:]]' "$script"; then
	echo "FAIL: no run script found in $workflow"
	exit 1
fi

mkdir -p "$scratch/bin"
cat >"$scratch/bin/gh" <<'FAKE'
#!/usr/bin/env bash
data="$FAKE_GH_DIR"
echo "$*" >>"$data/calls.log"
pages() {
	if [ "$2" = --paginate ]; then
		jq -c 'if length == 0 then [] else . as $all | range(0; length; 2) | $all[.:. + 2] end' "$1"
	else
		jq -c '.[0:2]' "$1"
	fi
}
case "$1" in
api)
	endpoint="$3"
	case "$endpoint" in
	repos/"$GITHUB_REPOSITORY"/issues\?*)
		[ -e "$data/fail-read" ] && { echo "boom" >&2; exit 1; }
		pages "$data/specs.json" "$2"
		;;
	repos/"$GITHUB_REPOSITORY"/issues/*/sub_issues\?*)
		n="${endpoint#repos/"$GITHUB_REPOSITORY"/issues/}"
		n="${n%%/*}"
		pages "$data/tickets-$n.json" "$2"
		;;
	repos/"$GITHUB_REPOSITORY"/issues/*/events\?*)
		n="${endpoint#repos/"$GITHUB_REPOSITORY"/issues/}"
		n="${n%%/*}"
		if [ -e "$data/events-$n.json" ]; then pages "$data/events-$n.json" "$2"; else echo "[]"; fi
		;;
	*)
		echo "unexpected endpoint $endpoint" >&2
		exit 1
		;;
	esac
	;;
issue)
	if [ "$2" = close ]; then
		n="$3"
		if [ -e "$data/fail-close-$n" ]; then echo "refused" >&2; exit 1; fi
		echo "close $*" >>"$data/closes.log"
		exit 0
	fi
	echo "unexpected issue command $*" >&2
	exit 1
	;;
*)
	echo "unexpected command $*" >&2
	exit 1
	;;
esac
FAKE
chmod +x "$scratch/bin/gh"

new_case() {
	case_dir="$scratch/case-$1"
	mkdir -p "$case_dir"
	: >"$case_dir/closes.log"
	echo "[]" >"$case_dir/specs.json"
}

spec() {
	local list
	list="$(jq -c --argjson n "$1" --arg t "$2" '. + [{number: $n, title: $t}]' "$case_dir/specs.json")"
	echo "$list" >"$case_dir/specs.json"
	echo "[]" >"$case_dir/tickets-$1.json"
}

ticket() {
	local spec_number="$1" state="$2" reason="$3" closed_at="$4" list
	list="$(jq -c --arg s "$state" --arg r "$reason" --arg c "$closed_at" \
		'. + [{state: $s, state_reason: (if $r == "" then null else $r end), closed_at: (if $c == "" then null else $c end)}]' \
		"$case_dir/tickets-$spec_number.json")"
	echo "$list" >"$case_dir/tickets-$spec_number.json"
}

reopened() {
	local spec_number="$1" at="$2" list
	if [ -e "$case_dir/events-$spec_number.json" ]; then list="$(cat "$case_dir/events-$spec_number.json")"; else list="[]"; fi
	list="$(jq -c --arg at "$at" '. + [{event: "reopened", created_at: $at}]' <<<"$list")"
	echo "$list" >"$case_dir/events-$spec_number.json"
}

run_script() {
	status=0
	output="$(cd "$scratch" && PATH="$scratch/bin:$PATH" FAKE_GH_DIR="$case_dir" GITHUB_REPOSITORY=acme/widgets GH_TOKEN=token bash -e "$script" 2>&1)" || status=$?
}

check() {
	local description="$1" condition="$2"
	if eval "$condition"; then
		echo "ok: $description"
	else
		echo "FAIL: $description"
		echo "--- output (exit $status) ---"
		echo "$output"
		echo "--- closes ---"
		cat "$case_dir/closes.log"
		fail=1
	fi
}

closed_with() {
	grep -qE -- "^close issue close $1 --repo acme/widgets --reason $2\$" "$case_dir/closes.log"
}

closed_none() {
	[ ! -s "$case_dir/closes.log" ]
}

new_case complete
spec 10 "Spec ten"
ticket 10 closed completed 2026-01-01T00:00:00Z
ticket 10 closed not_planned 2026-01-02T00:00:00Z
spec 11 "Spec eleven"
ticket 11 closed not_planned 2026-01-01T00:00:00Z
ticket 11 closed not_planned 2026-01-02T00:00:00Z
run_script
check "complete spec closes as completed" 'closed_with 10 completed'
check "all-dropped spec closes as not planned" 'closed_with 11 "not planned"'
check "closes leave no comment" '! grep -q -- "--comment\|--body" "$case_dir/closes.log" && ! grep -q "comment" "$case_dir/calls.log"'
check "the log names number, title and reason" 'grep -q "#10" <<<"$output" && grep -q "Spec ten" <<<"$output" && grep -q "completed" <<<"$output" && grep -q "#11" <<<"$output" && grep -q "Spec eleven" <<<"$output" && grep -q "not planned" <<<"$output"'
check "a clean run exits successfully" '[ "$status" -eq 0 ]'

new_case incomplete
spec 20 "Has an open ticket"
ticket 20 closed completed 2026-01-01T00:00:00Z
ticket 20 open "" ""
spec 21 "Has no tickets"
run_script
check "incomplete specs stay open" 'closed_none'
check "incomplete specs are not a failure" '[ "$status" -eq 0 ]'

new_case reopen
spec 30 "Reopened, no new work"
ticket 30 closed completed 2026-01-01T00:00:00Z
reopened 30 2026-02-01T00:00:00Z
spec 31 "Reopened, more work finished"
ticket 31 closed completed 2026-01-01T00:00:00Z
ticket 31 closed completed 2026-03-01T00:00:00Z
reopened 31 2026-02-01T00:00:00Z
reopened 31 2026-01-15T00:00:00Z
run_script
check "a reopen stands until more work finishes" '! closed_with 30 completed && ! closed_with 30 "not planned"'
check "a reopened spec closes once more work finishes" 'closed_with 31 completed'

new_case later-pages
spec 60 "Open ticket on a later page"
ticket 60 closed completed 2026-01-01T00:00:00Z
ticket 60 closed completed 2026-01-02T00:00:00Z
ticket 60 closed completed 2026-01-03T00:00:00Z
ticket 60 open "" ""
spec 61 "Latest reopen on a later page"
ticket 61 closed completed 2026-03-01T00:00:00Z
reopened 61 2026-01-01T00:00:00Z
reopened 61 2026-01-02T00:00:00Z
reopened 61 2026-04-01T00:00:00Z
run_script
check "an open ticket on a later page keeps the spec open" '! closed_with 60 completed'
check "a reopen on a later page is honoured" '! closed_with 61 completed'

new_case close-failure
spec 40 "First"
ticket 40 closed completed 2026-01-01T00:00:00Z
spec 41 "Refused"
ticket 41 closed completed 2026-01-01T00:00:00Z
spec 42 "Third"
ticket 42 closed completed 2026-01-01T00:00:00Z
touch "$case_dir/fail-close-41"
run_script
check "other specs close when one close fails" 'closed_with 40 completed && closed_with 42 completed'
check "the failed close is logged" 'grep -q "#41" <<<"$output" && grep -qi "fail" <<<"$output"'
check "a failed close fails the run" '[ "$status" -ne 0 ]'

new_case read-failure
spec 50 "Complete"
ticket 50 closed completed 2026-01-01T00:00:00Z
touch "$case_dir/fail-read"
run_script
check "a failed read closes nothing" 'closed_none'
check "a failed read fails the run" '[ "$status" -ne 0 ]'

new_case large-tickets
spec 70 "Tickets too large for an argument"
jq -nc '[{state: "closed", state_reason: "completed", closed_at: "2026-01-01T00:00:00Z", body: ("x" * 1500000)}]' >"$case_dir/tickets-70.json"
spec 71 "After the large one"
ticket 71 closed completed 2026-01-01T00:00:00Z
run_script
check "a spec with large ticket data closes" 'closed_with 70 completed'
check "the spec after a large one closes" 'closed_with 71 completed'
check "large ticket data is not a failure" '[ "$status" -eq 0 ]'

new_case evaluation-failure
spec 80 "Malformed tickets"
echo '["malformed"]' >"$case_dir/tickets-80.json"
spec 81 "After the malformed one"
ticket 81 closed completed 2026-01-01T00:00:00Z
run_script
check "other specs close when one cannot be evaluated" 'closed_with 81 completed'
check "the failed evaluation is logged" 'grep -q "Failed to evaluate #80 Malformed tickets" <<<"$output"'
check "a failed evaluation fails the run" '[ "$status" -ne 0 ]'

new_case many
for i in $(seq 100 130); do
	spec "$i" "Spec $i"
	ticket "$i" closed completed 2026-01-01T00:00:00Z
done
run_script
check "every matching spec is handled" '[ "$(wc -l <"$case_dir/closes.log")" -eq 31 ]'

exit "$fail"
