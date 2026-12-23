.PHONY: check check-no-vm flake-check flake-check-no-vm vm-tests tofu-test test-generic test-scaffold test-forge-bump test-failed-build-log test-markdown-only test-em-dash-check em-dash-check test-close-complete-specs

TESTS = tofu-test test-generic test-scaffold test-forge-bump test-failed-build-log test-markdown-only test-em-dash-check em-dash-check test-close-complete-specs

check: flake-check vm-tests $(TESTS)

ifeq ($(shell uname -s),Darwin)
VM_SYSTEM = aarch64-linux
else
VM_SYSTEM = $(shell nix eval --raw --impure --expr builtins.currentSystem)
endif

check-no-vm: flake-check-no-vm $(TESTS)

flake-check:
	nix flake check

flake-check-no-vm:
	nix flake check --print-build-logs

vm-tests:
	names="$$(nix eval --json .#vmTests.$(VM_SYSTEM) --apply builtins.attrNames)" && installables="$$(printf '%s' "$$names" | jq -r '.[] | ".#vmTests.$(VM_SYSTEM)." + .')" && test -n "$$installables" && { nix build --print-build-logs --no-link $$installables || { echo "If Nix found no Linux builder with KVM for the VM tests, see README.md#run-the-checks, or run 'make check-no-vm' and rely on CI." >&2; exit 1; }; }

tofu-test:
	cd infra/opentofu && tofu init -input=false >/dev/null && tofu test

test-generic:
	bash tests/repo-generic.sh

test-scaffold:
	bash tests/template-scaffold.sh

test-forge-bump:
	bash tests/forge-bump.sh

test-failed-build-log:
	bash tests/failed-build-log.sh

test-markdown-only:
	bash tests/markdown-only.sh

test-em-dash-check:
	bash tests/em-dash-check.sh

em-dash-check:
	bash scripts/em-dash-check.sh

test-close-complete-specs:
	bash tests/close-complete-specs.sh
