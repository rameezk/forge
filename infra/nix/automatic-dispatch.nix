{
  testers,
  runCommand,
  symlinkJoin,
  writeShellScriptBin,
  writeText,
  nodejs,
  forge-runner,
  sopsModule,
  secretsFile,
  secretsHostKey,
}:
let
  ticket = number: forgeReady: blocked: {
    inherit number forgeReady blocked;
    forHuman = false;
    blockedBy = [ ];
    unreadableBlockers = 0;
    assignees = [ ];
    title = "Ticket ${toString number}";
    url = "https://github.com/rameezk/forge/issues/${toString number}";
    parent = null;
    createdAt = "2026-09-28T10:00:${toString number}Z";
  };

  snapshot = writeText "snapshot.mjs" ''
    import { Store } from '${forge-runner}/lib/forge-runtime/packages/shared/src/index.ts';
    const store = Store.open('/var/lib/forge/forge.db');
    store.frontier.replaceFrontier(${
      builtins.toJSON {
        repository = "forge";
        github = "rameezk/forge";
        polledAt = "2026-09-29T08:00:00.000Z";
        closed = [ ];
        requests = [ ];
        tickets = [
          (ticket 13 true false)
          (ticket 14 true true)
          (ticket 15 false false)
        ];
      }
    });
    store.frontier.recordBranchRules({ repository: 'forge', github: 'rameezk/forge', failures: [] });
    store.diagnoses.armDiagnosis('2000-01-01T00:00:00.000Z');
    const failedAt = new Date().toISOString();
    if (store.workloads.dispatchOfRun('failed-run', failedAt) === null) {
      const failed = store.workloads.startDispatch(
        { repository: 'forge', number: 99, url: 'https://github.com/rameezk/forge/issues/99' },
        'failed-run',
        failedAt,
        Number.POSITIVE_INFINITY,
        null,
      );
      store.workloads.endDispatch(failed.started, { state: 'failed', reason: 'check-failed', detail: 'build' }, failedAt);
    }
    store.close();
  '';

  runtime = symlinkJoin {
    name = "forge-runtime-automatic-dispatch";
    paths = [
      (writeShellScriptBin "forge-frontier" ''
        exec ${nodejs}/bin/node ${snapshot}
      '')
      (writeShellScriptBin "forge-dispatch" ''
        echo "$@" > "/var/lib/forge/dispatched-$1-$2"
      '')
      (writeShellScriptBin "forge-diagnose-run" ''
        if [ "$1" = "--rerun" ]; then
          echo "$@" > "/var/lib/forge/rediagnosed-$2"
        else
          echo "$@" > "/var/lib/forge/diagnosed-$1"
        fi
      '')
      (writeShellScriptBin "forge-frontend" ''
        exec sleep infinity
      '')
      (writeShellScriptBin "forge-billing" ''
        exit 0
      '')
      (writeShellScriptBin "forge-clean-up" ''
        exit 0
      '')
      (writeShellScriptBin "forge-box-sample" ''
        exit 0
      '')
      (writeShellScriptBin "forge-migrate" ''
        exit 0
      '')
      (runCommand "forge-dispatch-pass" { } ''
        mkdir -p $out/bin
        ln -s ${forge-runner}/bin/forge-dispatch-pass $out/bin/forge-dispatch-pass
      '')
    ];
  };
in
testers.runNixOSTest {
  name = "automatic-dispatch";

  nodes.box = {
    imports = [
      sopsModule
      ../nixos/runtime.nix
    ];
    system.activationScripts.hostKey.text = ''
      install -D -m 0600 ${secretsHostKey} /etc/ssh/ssh_host_ed25519_key
    '';
    system.activationScripts.setupSecrets.deps = [ "hostKey" ];
    sops.age.sshKeyPaths = [ "/etc/ssh/ssh_host_ed25519_key" ];
    systemd.timers.forge-frontier-sync.enable = false;
    forge.runtime.secretsFile = secretsFile;
    forge.runtime.package = runtime;
    forge.runtime.harnesses.pi.command = "/run/current-system/sw/bin/pi";
    forge.runtime.workers.builder = {
      harness = "pi";
      model = "stub/dispatch";
      prompt = "/work-on {url}";
    };
    forge.runtime.workers.diagnoser = {
      harness = "pi";
      model = "stub/diagnosis";
      prompt = "Look for the first wrong turn.";
    };
    forge.runtime.diagnosis.worker = "diagnoser";
    forge.runtime.repositories.forge = {
      github = "rameezk/forge";
      on.ticket = "builder";
    };
    forge.runtime.repositories.notes.github = "rameezk/notes";
  };

  testScript = builtins.readFile ./oneshot.py + ''
    as_runtime = "runuser -u forge-runtime -- systemctl --no-ask-password"

    box.wait_for_unit("multi-user.target")

    with subtest("a oneshot that ended before the cursor is never reported as succeeded"):
        before_run = cursor(box)
        box.succeed("systemd-run --unit=oneshot-ended --service-type=oneshot true")
        wait_until_oneshot_succeeded(box, "oneshot-ended.service", before_run)
        after_run = cursor(box)
        try:
            wait_until_oneshot_succeeded(box, "oneshot-ended.service", after_run, timeout=10)
        except Exception as error:
            assert "timed out" in str(error), error
        else:
            raise AssertionError("oneshot-ended.service was reported as succeeded after the cursor")

    with subtest("a oneshot that fails is reported at once with its failure"):
        before_run = cursor(box)
        box.fail("systemd-run --unit=oneshot-fails --service-type=oneshot false")
        try:
            wait_until_oneshot_succeeded(box, "oneshot-fails.service", before_run, timeout=30)
        except Exception as error:
            assert "Failed with result 'exit-code'" in str(error), error
        else:
            raise AssertionError("oneshot-fails.service was reported as succeeded")

    with subtest("a frontier sync is followed by a pass that dispatches only the forge:ready frontier ticket, through its forge-dispatch unit"):
        before_sync = cursor(box)
        box.succeed("systemctl start forge-frontier-sync.service")
        wait_until_oneshot_succeeded(box, "forge-dispatch-pass.service", before_sync)
        wait_until_oneshot_succeeded(box, "forge-dispatch@forge:13.service", before_sync)
        assert box.succeed("cat /var/lib/forge/dispatched-forge-13").strip() == "forge 13"
        box.fail("test -e /var/lib/forge/dispatched-forge-14")
        box.fail("test -e /var/lib/forge/dispatched-forge-15")

    with subtest("the same pass starts one forge-diagnose unit for the failed dispatch and no other, and a later pass starts none"):
        box.wait_until_succeeds("ls /var/lib/forge | grep -q '^diagnosed-'")
        assert box.succeed("ls /var/lib/forge | grep -c '^diagnosed-'").strip() == "1"
        before_second_sync = cursor(box)
        box.succeed("systemctl start forge-frontier-sync.service")
        wait_until_oneshot_succeeded(box, "forge-dispatch-pass.service", before_second_sync)
        assert box.succeed("ls /var/lib/forge | grep -c '^diagnosed-'").strip() == "1"

    with subtest("billing runs without failing in a box that declares a worker"):
        before_billing = cursor(box)
        box.succeed("systemctl start --no-block forge-billing.service")
        wait_until_oneshot_succeeded(box, "forge-billing.service", before_billing)

    with subtest("forge-runtime may start a forge-dispatch unit of a repository that declares on.ticket, and nothing else"):
        box.succeed(f"{as_runtime} start forge-dispatch@forge:7.service")
        assert box.succeed("cat /var/lib/forge/dispatched-forge-7").strip() == "forge 7"
        box.fail(f"{as_runtime} start forge-dispatch@notes:7.service")
        box.fail(f"{as_runtime} start forge-dispatch@forge:07.service")
        box.fail(f"{as_runtime} start forge-runner@builder.service")
        box.fail(f"{as_runtime} stop forge-frontend.service")
        box.fail(f"{as_runtime} restart forge-dispatch@forge:7.service")
        box.fail("runuser -u nobody -- systemctl --no-ask-password start forge-dispatch@forge:8.service")

    with subtest("forge-runtime may start a forge-diagnose unit named by a run id, and nothing else"):
        box.succeed(f"{as_runtime} start forge-diagnose@11111111-2222-3333-4444-555555555555.service")
        assert box.succeed("cat /var/lib/forge/diagnosed-11111111-2222-3333-4444-555555555555").strip() == "11111111-2222-3333-4444-555555555555"
        box.fail(f"{as_runtime} start forge-diagnose@not-a-run.service")

    with subtest("forge-diagnose re-runs a diagnosis with the configured worker, or the one named by --worker, and refuses a malformed run or worker"):
        box.succeed("forge-diagnose old-run")
        assert box.succeed("cat /var/lib/forge/rediagnosed-old-run").strip() == "--rerun old-run diagnoser"
        box.succeed("forge-diagnose other-run --worker builder")
        assert box.succeed("cat /var/lib/forge/rediagnosed-other-run").strip() == "--rerun other-run builder"
        box.fail("forge-diagnose 'bad;run'")
        box.fail("forge-diagnose old-run --worker 'bad;worker'")
        box.fail("forge-diagnose old-run --model builder")
        box.fail(f"{as_runtime} start forge-diagnose@old-run:builder.service")
  '';
}
