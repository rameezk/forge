{
  testers,
  writeText,
  nodejs,
  forge-runner,
  sopsModule,
  secretsFile,
  secretsHostKey,
}:
let
  recordLandedRun = writeText "record-landed-run.mjs" ''
    import { Store } from '${forge-runner}/lib/forge-runtime/packages/shared/src/index.ts';

    const at = new Date().toISOString();
    const store = Store.open('/var/lib/forge/forge.db');
    store.runs.insertRun({
      id: 'run-landed',
      worker: 'builder',
      harness: 'pi',
      model: 'stub/landed',
      reasoningEffort: null,
      startTime: at,
      endTime: at,
      status: 'success',
      costStatus: 'billed',
      costUsd: 0,
      costEstimated: false,
      unconfirmedEstimateUsd: 0,
      listPrice: null,
      inputTokens: 0,
      outputTokens: 0,
      cacheReadTokens: null,
      cacheWriteTokens: null,
      transcriptRef: 'run-landed.jsonl',
      sessionId: null,
      error: null,
      ticket: null,
      aliveAt: null,
      harnessStartTime: at,
      timeoutSeconds: null,
      maxCostUsd: null,
      exceededLimit: null,
      unrecognizedModel: null,
      counters: null,
    });
    const url = 'https://github.com/rameezk/forge/issues/1';
    const { started } = store.workloads.startDispatch(
      { repository: 'forge', number: 1, url },
      'run-landed',
      at,
      Number.POSITIVE_INFINITY,
      null,
    );
    store.workloads.endDispatch(
      started,
      { state: 'done', pullRequest: { number: 2, url: 'https://github.com/rameezk/forge/pull/2' } },
      at,
    );
    store.close();
  '';
in
testers.runNixOSTest {
  name = "run-directories";

  nodes.box = {
    imports = [
      sopsModule
      ../nixos/runtime.nix
    ];
    services.timesyncd.enable = false;
    system.activationScripts.hostKey.text = ''
      install -D -m 0600 ${secretsHostKey} /etc/ssh/ssh_host_ed25519_key
    '';
    system.activationScripts.setupSecrets.deps = [ "hostKey" ];
    sops.age.sshKeyPaths = [ "/etc/ssh/ssh_host_ed25519_key" ];
    forge.runtime.secretsFile = secretsFile;
    forge.runtime.package = forge-runner;
    forge.runtime.harnesses.pi.command = "/run/current-system/sw/bin/pi";
    forge.runtime.workers.builder = {
      harness = "pi";
      model = "stub/landed";
      prompt = "/work-on {url}";
    };
  };

  testScript = ''
    from datetime import timedelta

    def write_run(run, name):
        box.succeed(f"install -d -o forge-runtime -g forge-runtime /var/lib/forge/work/{run}")
        box.succeed(f"runuser -u forge-runtime -- sh -c 'echo report > /var/lib/forge/work/{run}/{name}'")

    box.wait_for_unit("multi-user.target")

    with subtest("the box deletes a landed run directory on its own"):
        write_run("run-landed", "report.md")
        write_run("run-unrecorded", "report.md")
        box.succeed("runuser -u forge-runtime -- sh -c 'echo turn > /var/lib/forge/transcripts/run-landed.jsonl'")
        box.succeed("runuser -u forge-runtime -- ${nodejs}/bin/node ${recordLandedRun}")

        box.wait_until_fails("test -e /var/lib/forge/work/run-landed", timeout=timedelta(minutes=7))

        box.succeed("test -f /var/lib/forge/work/run-unrecorded/report.md")
        box.succeed("test -f /var/lib/forge/transcripts/run-landed.jsonl")
        timers = box.succeed("systemctl show -P TimersMonotonic forge-clean-up.timer")
        assert "OnUnitActiveUSec=5min" in timers, f"the clean-up timer must run every 5 minutes, but is set to {timers}"

    with subtest("systemd-tmpfiles ages out agent directories and leaves run directories whole"):
        box.succeed("systemctl stop forge-clean-up.timer")
        write_run("run-old", "report.md")
        box.succeed("install -d -o forge-runtime -g forge-runtime /var/lib/forge/agent/run-old")
        box.succeed("runuser -u forge-runtime -- sh -c 'echo {} > /var/lib/forge/agent/run-old/models.json'")
        box.succeed("date -s '+15 days'")

        box.succeed("systemctl start systemd-tmpfiles-clean.service")

        box.fail("test -e /var/lib/forge/agent/run-old")
        box.succeed("test -f /var/lib/forge/work/run-old/report.md")

    with subtest("the clean-up deletes old run directories whole and keeps recent ones whole"):
        write_run("run-today", "report.md")
        write_run("run-today", "vendored.txt")
        box.succeed("touch -d '15 days ago' /var/lib/forge/work/run-today/vendored.txt")

        box.succeed("systemctl start forge-clean-up.service")

        box.fail("test -e /var/lib/forge/work/run-old")
        box.fail("test -e /var/lib/forge/work/run-unrecorded")
        box.succeed("test -f /var/lib/forge/work/run-today/report.md")
        box.succeed("test -f /var/lib/forge/work/run-today/vendored.txt")
  '';
}
