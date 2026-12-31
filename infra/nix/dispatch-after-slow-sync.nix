{
  testers,
  runCommand,
  symlinkJoin,
  writeShellScriptBin,
  writeText,
  coreutils,
  nodejs,
  forge-runner,
  sopsModule,
  secretsFile,
  secretsHostKey,
}:
let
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
          {
            number = 13;
            forgeReady = true;
            blocked = false;
            forHuman = false;
            blockedBy = [ ];
            unreadableBlockers = 0;
            assignees = [ ];
            title = "Ticket 13";
            url = "https://github.com/rameezk/forge/issues/13";
            parent = null;
            createdAt = "2026-09-28T10:00:13Z";
          }
        ];
      }
    });
    store.frontier.recordBranchRules({ repository: 'forge', github: 'rameezk/forge', failures: [] });
    store.close();
  '';

  runtime = symlinkJoin {
    name = "forge-runtime-dispatch-after-slow-sync";
    paths = [
      (writeShellScriptBin "forge-frontier" ''
        [ "$1" = sync ] || exit 2
        echo "start $(${coreutils}/bin/date +%s.%N)" >> /var/lib/forge/sync-log
        ${nodejs}/bin/node ${snapshot}
        ${coreutils}/bin/sleep 15
        echo "end $(${coreutils}/bin/date +%s.%N)" >> /var/lib/forge/sync-log
        if [ -e /var/lib/forge/fail-sync ]; then
          exit 1
        fi
      '')
      (writeShellScriptBin "forge-dispatch" ''
        echo "$@" > "/var/lib/forge/dispatched-$1-$2"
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
  name = "dispatch-after-slow-sync";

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
    systemd.timers.forge-frontier-sync.timerConfig.AccuracySec = "1s";
    forge.runtime.secretsFile = secretsFile;
    forge.runtime.package = runtime;
    forge.runtime.frontier.pollInterval = "10s";
    forge.runtime.harnesses.pi.command = "/run/current-system/sw/bin/pi";
    forge.runtime.workers.builder = {
      harness = "pi";
      model = "stub/dispatch";
      prompt = "/work-on {url}";
    };
    forge.runtime.repositories.forge = {
      github = "rameezk/forge";
      on.ticket = "builder";
    };
  };

  testScript = builtins.readFile ./oneshot.py + ''
    def sync_log():
        events = []
        for line in box.succeed("cat /var/lib/forge/sync-log").splitlines():
            kind, stamp = line.split()
            events.append((kind, float(stamp)))
        return events

    def dispatch_passes_succeeded():
        return int(box.succeed(
            f"journalctl -q -o cat _PID=1 UNIT=forge-dispatch-pass.service MESSAGE_ID={UNIT_SUCCEEDED} | wc -l"
        ).strip())

    def report_units():
        print(box.execute(
            "systemctl list-timers --all --no-pager; "
            "systemctl status forge-frontier-sync.timer forge-frontier-sync.service forge-dispatch-pass.service --no-pager -l; "
            "journalctl -b --no-pager -u forge-frontier-sync -u forge-dispatch-pass | tail -n 80; "
            "cat /var/lib/forge/sync-log"
        )[1])

    def expect(wait):
        try:
            wait()
        except Exception:
            report_units()
            raise

    box.wait_for_unit("multi-user.target")

    with subtest("a sync that outlasts the poll interval is followed by a dispatch pass after more than one sync, which dispatches the ready ticket"):
        expect(lambda: box.wait_until_succeeds("test \"$(grep -c '^end' /var/lib/forge/sync-log)\" -ge 2", timeout=300))
        expect(lambda: retry(lambda _last_try: dispatch_passes_succeeded() >= 2, 120))
        expect(lambda: box.wait_until_succeeds("test -e /var/lib/forge/dispatched-forge-13", timeout=60))
        assert box.succeed("cat /var/lib/forge/dispatched-forge-13").strip() == "forge 13"

    with subtest("the next sync starts only a full poll interval after the previous one ended"):
        events = sync_log()
        ends = [stamp for kind, stamp in events if kind == "end"]
        starts = [stamp for kind, stamp in events if kind == "start"]
        assert len(ends) >= 2 and len(starts) >= 2, events
        for ended, started in zip(ends, starts[1:]):
            assert started - ended >= 10, (ended, started, events)

    with subtest("a sync that fails is still followed by a dispatch pass"):
        box.succeed("touch /var/lib/forge/fail-sync")
        before_failure = cursor(box)
        expect(lambda: box.wait_until_succeeds(
            f"journalctl -q -o cat --after-cursor={shlex.quote(before_failure)} _PID=1 UNIT=forge-frontier-sync.service MESSAGE_ID={UNIT_FAILED} | grep -q .",
            timeout=300,
        ))
        passes_after_failure = dispatch_passes_succeeded()
        expect(lambda: retry(lambda _last_try: dispatch_passes_succeeded() > passes_after_failure, 120))
  '';
}
