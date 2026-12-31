{
  lib,
  config,
  options,
  pkgs,
  ...
}:
let
  cfg = config.forge.runtime;

  operatorSystemFeatures =
    let
      fromOperator = lib.filter (
        definition:
        !(lib.hasSuffix "/infra/nixos/runtime.nix" (toString definition.file))
        && !(lib.hasSuffix "/modules/config/nix.nix" (toString definition.file))
      ) options.nix.settings.definitionsWithLocations;
    in
    lib.filter (features: (features._type or null) != "override") (
      lib.concatMap (
        definition: lib.optional (definition.value ? system-features) definition.value.system-features
      ) fromOperator
    );

  harnessProviders = lib.importJSON ../../runtime/packages/runner/src/harness-providers.json;
  harnessEfforts = lib.importJSON ../../runtime/packages/runner/src/reasoning-efforts.json;
  allEfforts = lib.unique (lib.concatLists (lib.attrValues harnessEfforts));

  forgeGitShaVariable = lib.optional (cfg.gitSha != null) "FORGE_GIT_SHA=${cfg.gitSha}";

  timeSpanUnits = {
    s = 1;
    sec = 1;
    second = 1;
    seconds = 1;
    m = 60;
    min = 60;
    minute = 60;
    minutes = 60;
    h = 3600;
    hr = 3600;
    hour = 3600;
    hours = 3600;
    d = 86400;
    day = 86400;
    days = 86400;
    w = 604800;
    week = 604800;
    weeks = 604800;
  };
  maxTimeSpanSeconds = 2147483;
  timeSpanPart = "([0-9]+)[[:space:]]*([a-z]+)";
  timeSpanParts =
    value:
    if builtins.match "[[:space:]]*([0-9]+)[[:space:]]*" value != null then
      [
        [
          (lib.head (builtins.match "[[:space:]]*([0-9]+)[[:space:]]*" value))
          "s"
        ]
      ]
    else if builtins.match "[[:space:]]*(${timeSpanPart}[[:space:]]*)+" value != null then
      lib.filter builtins.isList (builtins.split timeSpanPart value)
    else
      [ ];
  timeSpanSeconds =
    value:
    lib.foldl' (total: part: total + lib.toInt (lib.elemAt part 0) * timeSpanUnits.${lib.elemAt part 1}) 0 (
      timeSpanParts value
    );
  isTimeSpan =
    value:
    let
      parts = timeSpanParts value;
    in
    parts != [ ] && lib.all (part: timeSpanUnits ? ${lib.elemAt part 1}) parts && timeSpanSeconds value > 0
    && timeSpanSeconds value <= maxTimeSpanSeconds;
  timeSpan = lib.types.addCheck lib.types.str isTimeSpan // {
    description = "systemd time span of whole seconds, minutes, hours, days or weeks, at most 2147483 seconds, just under 25 days, such as \"2h\" or \"1h 30min\"";
  };

  positiveNumber = lib.types.addCheck lib.types.number (value: value > 0) // {
    description = "positive number";
  };

  harnessModule = lib.types.submodule {
    options = {
      command = lib.mkOption {
        type = lib.types.strMatching "/.+";
        description = "Executable that runs this harness headlessly and emits its event stream. It must be an absolute path, and it is resolved to its real path before the workload sandbox starts, so it must resolve into the Nix store.";
      };
      args = lib.mkOption {
        type = lib.types.listOf lib.types.str;
        default = [ ];
        description = "Operator extra arguments for the harness, passed after the invocation the runner builds and before the prompt. The runner owns the harness's own CLI contract. The harness runs in the workload sandbox, so any path an argument names must be in the Nix store.";
      };
    };
  };

  workerModule = lib.types.submodule ({ config, ... }: {
    options = {
      harness = lib.mkOption {
        type = lib.types.str;
        description = "Name of the harness this worker binds to.";
      };
      model = lib.mkOption {
        type = lib.types.str;
        description = "Model the harness runs, as the provider addresses it.";
      };
      prompt = lib.mkOption {
        type = lib.types.lines;
        description = "Prompt the worker runs on. It must not start with `-` or `@`, which the harness would parse as an option or a file; the runner rejects such a worker.";
      };
      provider = lib.mkOption {
        type = lib.types.enum (lib.importJSON ../../runtime/packages/runner/src/providers.json);
        default = harnessProviders.${config.harness} or "openrouter";
        defaultText = lib.literalExpression ''the provider its harness takes, `openrouter` for pi and `anthropic` for claude-code, and `openrouter` for any other harness'';
        description = "Where this worker's model is served from, which its harness fixes: pi takes `openrouter` only and claude-code `anthropic` only, and a worker pairing a harness with the other provider is rejected. `openrouter` bills each generation. `anthropic` runs on the operator's Claude subscription, needs Anthropic's own model id and the `anthropic_oauth_token` secret, and is never billed.";
      };
      reasoningEffort = lib.mkOption {
        type = lib.types.nullOr (
          lib.types.enum allEfforts
        );
        default = null;
        description = "Reasoning effort, or null to run at the provider default. Each harness takes its own levels: ${
          lib.concatStringsSep "; " (
            lib.mapAttrsToList (harness: levels: "${harness} ${lib.concatStringsSep ", " levels}") harnessEfforts
          )
        }. A worker whose effort its harness does not take is rejected.";
      };
      maxCost = lib.mkOption {
        type = lib.types.nullOr positiveNumber;
        default = cfg.workload.maxCost;
        defaultText = lib.literalExpression "config.forge.runtime.workload.maxCost";
        example = 2.5;
        description = "Most this worker's workload may spend, subagents included, as a positive number of USD, or null for unlimited. Spend is each generation's billed cost where known and its estimated cost otherwise, checked after every generation, so a workload can overshoot it by the generations in flight. A workload that passes it is hard-stopped and ends as exceeded, and one whose model's list price cannot be fetched at start is refused before it spends anything. Defaults to `forge.runtime.workload.maxCost`.";
      };
      timeout = lib.mkOption {
        type = lib.types.nullOr timeSpan;
        default = cfg.workload.timeout;
        defaultText = lib.literalExpression "config.forge.runtime.workload.timeout";
        example = "30min";
        description = "Longest this worker's workload may run, as a systemd time span of whole seconds, minutes, hours, days or weeks such as `\"2h\"`, or null for unlimited. It counts from the harness's start, so checkout and devShell setup do not use it, and a workload that passes it is hard-stopped, its subagents included, and ends as exceeded. Setup is bounded by `forge.runtime.workload.setupTimeout` instead. A scheduled run's systemd unit also stops 15 minutes past the setup timeout plus this timeout, as a backstop for a runner that hangs, and the run then ends interrupted; dispatched, revised and conflict-resolved workloads share one backstop from the setup timeout plus the longest timeout of the workers concerned, and none when any of them is unlimited. Defaults to `forge.runtime.workload.timeout`.";
      };
    };
  });

  repositoryModule = lib.types.submodule {
    options = {
      worker = lib.mkOption {
        type = lib.types.nullOr lib.types.str;
        default = null;
        visible = false;
        description = "Removed: name the worker per trigger with `on.ticket` instead. Setting it fails evaluation.";
      };
      github = lib.mkOption {
        type = lib.types.strMatching "[A-Za-z0-9-]+/[A-Za-z0-9._-]+";
        example = "rameezk/forge";
        description = "The repository on GitHub as `owner/name`, whose issues track its tickets.";
      };
      on.ticket = lib.mkOption {
        type = lib.types.nullOr lib.types.str;
        default = null;
        example = "builder";
        description = "Worker that `forge-dispatch` runs against this repository's tickets, in a fresh clone of its default branch, or null to only poll its frontier. Its prompt is a template filled in for each ticket: `{repo}` becomes the repository's `owner/name`, `{issue}` the ticket's number and `{url}` its URL, and it must hold `{issue}` or `{url}`. A leading `/<name>` runs the checkout's skill of that name, and the dispatch fails if the checkout has none. If the checkout has a `flake.nix`, the workload runs in its flake's default devShell for the box's system: its variables apply over the box's locale and under forge's deliberate ones (the path of the GitHub token file, the OpenRouter credential, the git environment and pi's own), its path comes ahead of the workload toolset, and the dispatch fails if nix cannot print it, including when the flake has no `devShells.<system>.default`.";
      };
      on.feedback = lib.mkOption {
        type = lib.types.nullOr lib.types.str;
        default = null;
        example = "reviser";
        description = "Worker that revises this repository's pull requests in a fresh clone of the pull request's head branch, or null to turn revisions off for the repository. The dispatch pass starts it when feedback on a pull request forge's App opened has been quiet for `forge.runtime.feedback.quietPeriod`, and `forge-revise` starts it by hand. Within a frontier poll of a maintainer leaving feedback on such a pull request, forge's App also adds a 👀 reaction to it to show forge has seen it. Its prompt is a template filled in for each pull request: `{repo}` becomes the repository's `owner/name`, `{pr}` the pull request's number, `{url}` its URL and `{branch}` its head branch, and it must hold `{pr}` or `{url}`. A leading `/<name>` runs the branch's skill of that name, and the revision fails before the harness starts if the branch has none. Skills, project instructions and the devShell come from the branch, as for `on.ticket`. The worker is told that a person reviews the pull request: it proceeds where the feedback settles a skill's confirmation, and otherwise asks its question as a reply on the pull request and ends its run at once. Budget and timeout come from the worker.";
      };
      on.conflict = lib.mkOption {
        type = lib.types.nullOr lib.types.str;
        default = null;
        example = "resolver";
        description = "Worker that resolves merge conflicts on this repository's pull requests in a fresh clone of the pull request's head branch, or null to turn conflict resolutions off for the repository. The dispatch pass starts conflict resolutions, and `forge-resolve-conflicts` starts one by hand. Its prompt is a template filled in for each pull request as for `on.feedback`, and it must hold `{pr}` or `{url}`. A leading `/<name>` runs the branch's skill of that name, and the conflict resolution fails before the harness starts if the branch has none. Forge first trial-merges the default branch into the branch: a clean merge ends the conflict resolution ok without starting the worker. Otherwise the prompt ends with the pull request, the default branch, the sha it must merge and the files that conflicted. The conflict resolution is then ok only once GitHub reports the pull request's head as containing that sha, not conflicting with it and with every required check green. Any other outcome leaves the pull request open and untouched. Budget and timeout come from the worker.";
      };
      grading = lib.mkOption {
        type = lib.types.bool;
        default = false;
        description = "Whether forge grades the risk of every pull request its App opens in this repository, with Jev through OpenRouter (ADR-0103). Each settled head commit, one with no forge workload running on its pull request and not a draft, gets a `forge/risk` check run from forge's App that always concludes neutral, so it never gates a dispatch or a merge. Needs `forge.runtime.grading.model`, and the GitHub App needs the Checks: write permission. Turning it on grades the repository's open forge pull requests on the next pass. Human pull requests are never graded.";
      };
      autoMerge = lib.mkOption {
        type = lib.types.bool;
        default = false;
        description = "Whether forge's Reviewer App auto-merges this repository's trivial and low risk pull requests (ADR-0115, ADR-0116). Off by default, and no repository is treated specially. On, `forge-auto-merge` approves and merges, pinned to the head commit it checked, every forge pull request whose current head is graded trivial or low and not uncertain, is settled (not a draft, no forge workload running on it), has every required check green, has no open feedback and no unresolved review thread, touches no protected path (`protectedPaths` adds to forge's defaults), changes at most `autoMergeSizeCap` lines (300 by default) and had every changed file's content in Jev's input, so a lockfile or generated file never auto-merges. The merge is a squash merge. The Reviewer App comments on the pull request with the grade, the head commit and the gates it passed, closes the open issues in this repository that the pull request closes (ADR-0130), and the grade settles as `auto-merged`, which counts neither for nor against it. A maintainer's `forge:hold` label stops it auto-merging a pull request until the label is removed, and forge removes a `forge:hold` anyone without write access applied. Needs `grading` on for the repository, and the Reviewer App (`github_reviewer_app_id` and `github_reviewer_app_private_key`, Issues: read and write, Pull requests: write, Contents: write, Checks: write and Commit statuses: read) installed on it. Turning it off stops all auto-merge in the repository on the next pass.";
      };
      trackReviewableSize = lib.mkOption {
        type = lib.types.bool;
        default = true;
        description = "Whether forge measures the reviewable size of every ticket pull request it opened in this repository once the pull request closes, merged or not (ADR-0134). `forge-pr-size` fetches the pull request's base and final head into a clone it keeps under the state directory and records the changed lines with lockfiles and generated files and recorded test data (`testDataPaths`) left out, and those lines apart. Only pull requests closing after the pass first ran for the repository are measured, with no backfill, and pull requests opened by hand, docs pull requests and dependency bumps never are. Turning it off stops the measuring from the next pass and keeps the rows already recorded. Turning it on again starts from the next pass, so pull requests that closed meanwhile are never measured.";
      };
      testDataPaths = lib.mkOption {
        type = lib.types.listOf lib.types.str;
        default = [ ];
        example = [ "recordings/" ];
        description = "Globs of paths, matched against a pull request's changed file paths from the repository root, whose changed lines `forge-pr-size` counts as recorded test data, apart from the reviewable lines (ADR-0134). A glob with no slash except a trailing one, such as `*.snap`, matches at any depth, and a trailing slash means everything under the folder. They add to forge's default test data patterns, `fixtures/`, `__fixtures__/`, `testdata/`, `cassettes/` and `*.snap`, and can never remove one: the defaults apply to every repository. Lockfiles and generated files are counted apart before test data is.";
      };
      protectedPaths = lib.mkOption {
        type = lib.types.listOf lib.types.str;
        default = [ ];
        example = [ "billing/**" ];
        description = "Globs of paths, matched against a pull request's changed file paths from the repository root, that stop `forge-auto-merge` merging any pull request touching them, whatever its risk grade (ADR-0115). They add to forge's default protected paths, which cover CI workflows, nix and flake files, infra, agent instructions and skills, secrets and sops files, and dependency manifests and lockfiles, and can never remove one: the defaults apply to every repository.";
      };
      autoMergeSizeCap = lib.mkOption {
        type = lib.types.nullOr lib.types.ints.positive;
        default = null;
        example = 500;
        description = "The most changed lines (additions plus deletions) of the diff Jev saw that a pull request may have and still auto-merge in this repository. Forge's default is 300.";
      };
      description = lib.mkOption {
        type = lib.types.nullOr lib.types.str;
        default = null;
        example = "A live billing service that other teams' checkouts depend on.";
        description = "Free text saying what this repository is and who depends on it, sent to Jev with every ticket of the repository when it grades the ticket's urgency (ADR-0117), because how urgent a ticket is often hinges on context the ticket does not state, such as whether the repository is live. Forge grades the urgency of every approved ticket of every managed repository once `forge.runtime.grading.model` is set, and labels the ticket `forge:urgency-<level>` with the GitHub App's Issues: write permission.";
      };
      autoApprove = lib.mkOption {
        type = lib.types.bool;
        default = false;
        description = "Whether this is an auto-approving repository (ADR-0118): a maintainer applying `ready-for-agent` to a ticket is its approval. Off by default, so only a maintainer applying `forge:ready` approves. On, the frontier sync applies `forge:ready` itself to every `ready-for-agent` ticket with no `forge:*` label, blocked or not, once per maintainer `ready-for-agent` label event and only while that approval stands: the latest `ready-for-agent` came from a maintainer, and no one else edited the title or body of the ticket or its parent spec after it. A ticket whose approval does not stand is left unlabelled, with no failure and no comment. A maintainer removing `forge:ready` holds the ticket until a maintainer applies `forge:ready` or `ready-for-agent` again, and forge never applies it after `forge:failed`. Dispatch accepts an approval anchored on a maintainer's `ready-for-agent`, and a maintainer applying `forge:ready` by hand approves in every repository. Turning it on labels every existing `ready-for-agent` ticket whose approval stands, so the repository's whole backlog becomes dispatchable. Writing `ready-for-agent` becomes a decision to dispatch: tooling that applies it on a maintainer's behalf approves work directly.";
      };
      priority = lib.mkOption {
        type = lib.types.int;
        default = 0;
        example = 10;
        description = "This repository's priority when `forge.runtime.dispatch.order` is `urgency` (ADR-0117): among tickets of the same urgency grade, the ticket of the higher priority repository is dispatched first, and equal priorities go oldest first. An integer, 0 by default, higher first, and it never outranks urgency. A frontier ticket takes the highest priority of any queued ticket it blocks. It has no effect while the order is `oldest`.";
      };
      workflows = lib.mkOption {
        type = lib.types.bool;
        default = false;
        description = "Whether a workload's GitHub token in this repository carries Workflows: write (ADR-0106). Off by default, so a push touching `.github/workflows` is refused by GitHub, and a ticket that needs a workflow change fails at push until you opt the repository in or make the change by hand. Turning it on lets a workload, and anyone holding its leaked token for up to an hour, push a workflow that runs at once on its branch with every repository-level Actions secret, so opt in only a repository whose default branch meets ADR-0105's rules: it requires at least one approving review and approval of the most recent push, forge's App cannot bypass it, and GitHub Actions cannot approve pull requests. The App installation keeps Workflows: write, so opting in needs no change on GitHub.";
      };
    };
  };

  runtimeConfig = {
    harnesses = lib.mapAttrs (_: h: { inherit (h) command args; }) cfg.harnesses;
    workers = lib.mapAttrs (
      _: w:
      {
        inherit (w) harness model prompt provider;
        timeoutSeconds = if w.timeout == null then null else timeSpanSeconds w.timeout;
        maxCostUsd = w.maxCost;
      }
      // lib.optionalAttrs (w.reasoningEffort != null) { inherit (w) reasoningEffort; }
    ) cfg.workers;
    repositories = lib.mapAttrs (
      _: r:
      { inherit (r) github; }
      // lib.optionalAttrs r.grading { grading = true; }
      // lib.optionalAttrs r.autoMerge { autoMerge = true; }
      // lib.optionalAttrs (!r.trackReviewableSize) { trackReviewableSize = false; }
      // lib.optionalAttrs (r.testDataPaths != [ ]) { inherit (r) testDataPaths; }
      // lib.optionalAttrs (r.protectedPaths != [ ]) { inherit (r) protectedPaths; }
      // lib.optionalAttrs (r.autoMergeSizeCap != null) { inherit (r) autoMergeSizeCap; }
      // lib.optionalAttrs (r.description != null) { inherit (r) description; }
      // lib.optionalAttrs r.workflows { workflows = true; }
      // lib.optionalAttrs r.autoApprove { autoApprove = true; }
      // lib.optionalAttrs (r.priority != 0) { inherit (r) priority; }
      // lib.optionalAttrs (r.on.ticket != null || r.on.feedback != null || r.on.conflict != null) {
        on = lib.filterAttrs (_: worker: worker != null) { inherit (r.on) ticket feedback conflict; };
      }
    ) cfg.repositories;
  }
  // {
    workload.setupTimeoutSeconds = timeSpanSeconds cfg.workload.setupTimeout;
    workload.sharedMemoryMax = cfg.workload.sharedMemoryMax;
  }
  // lib.optionalAttrs (declaredTriggers != { }) {
    dispatch = {
      inherit (cfg.dispatch) maxConcurrent maxOpenPullRequests order;
    };
  }
  // lib.optionalAttrs triggerSet.feedback.declared {
    feedback.quietPeriodSeconds = timeSpanSeconds cfg.feedback.quietPeriod;
  }
  // lib.optionalAttrs hasDiagnosis {
    diagnosis.worker = cfg.diagnosis.worker;
  }
  // lib.optionalAttrs hasGradingService {
    grading = {
      inherit (cfg.grading) model confidenceThreshold;
    };
  };

  runtimeConfigFile = pkgs.writeText "forge-runtime.json" (builtins.toJSON runtimeConfig);

  repositoriesView = lib.mapAttrsToList (name: r: {
    inherit name;
    inherit (r) github;
    ticketPrompt = if r.on.ticket == null then null else cfg.workers.${r.on.ticket}.prompt;
  }) cfg.repositories;

  repositoriesFile = pkgs.writeText "forge-repositories.json" (builtins.toJSON repositoriesView);

  hasWorkers = cfg.workers != { };
  hasRepositories = cfg.repositories != { };
  hasDashboard = hasWorkers || hasRepositories;
  triggers = import ../nix/triggers.nix;
  hasDiagnosis = cfg.diagnosis.worker != null;
  gradedRepositories = lib.filterAttrs (_: r: r.grading) cfg.repositories;
  hasGrading = gradedRepositories != { };
  prioritisedRepositories = lib.filterAttrs (_: r: r.priority != 0) cfg.repositories;
  autoMergeRepositories = lib.filterAttrs (_: r: r.autoMerge) cfg.repositories;
  hasAutoMerge = autoMergeRepositories != { };
  feedbackRepositories = lib.filterAttrs (_: r: r.on.feedback != null) cfg.repositories;
  hasFeedback = feedbackRepositories != { };
  ticketRepositories = lib.filterAttrs (_: r: r.on.ticket != null) cfg.repositories;
  conflictRepositories = lib.filterAttrs (_: r: r.on.conflict != null) cfg.repositories;

  autoMergeAssertions = lib.mapAttrsToList (name: r: {
    assertion = !r.autoMerge || r.grading;
    message = "forge.runtime.repositories.${name}.autoMerge needs forge.runtime.repositories.${name}.grading, because forge auto-merges only graded pull requests";
  }) cfg.repositories;
  hasGradingService = hasGrading || (cfg.grading.model != null && hasRepositories);

  gradingAssertions = [
    {
      assertion = !hasGrading || cfg.grading.model != null;
      message = "forge.runtime.grading.model must be set when any repository turns on grading";
    }
    {
      assertion = cfg.grading.model == null || builtins.match "typesafe/jev-[0-9]+(\\.[0-9]+)*" cfg.grading.model != null;
      message = "forge.runtime.grading.model must be a Jev version id such as `typesafe/jev-1.13`, never `jev-latest` and never a dated snapshot";
    }
    {
      assertion = cfg.dispatch.order != "urgency" || (cfg.grading.model != null && hasRepositories);
      message = "forge.runtime.dispatch.order urgency needs urgency grading: set forge.runtime.grading.model (the OpenRouter key comes with it) and declare a managed repository";
    }
    {
      assertion = cfg.grading.confidenceThreshold > 0 && cfg.grading.confidenceThreshold <= 1;
      message = "forge.runtime.grading.confidenceThreshold must be above 0 and at most 1";
    }
  ];

  backstopMarginSeconds = 15 * 60;
  backstopSeconds =
    w:
    if w.timeout == null then
      null
    else
      timeSpanSeconds cfg.workload.setupTimeout + timeSpanSeconds w.timeout + backstopMarginSeconds;
  startTimeout = seconds: lib.optionalAttrs (seconds != null) { TimeoutStartSec = seconds; };
  scheduledBackstops = lib.mapAttrs' (
    name: w:
    lib.nameValuePair "forge-runner@${name}" {
      overrideStrategy = "asDropin";
      path = lib.mkForce cfg.toolset;
      serviceConfig.TimeoutStartSec = backstopSeconds w;
    }
  ) (lib.filterAttrs (_: w: w.timeout != null) cfg.workers);
  longestBackstop =
    workers:
    let
      backstops = map backstopSeconds workers;
    in
    if lib.elem null backstops || backstops == [ ] then null else lib.foldl' lib.max 0 backstops;

  diagnosisBackstop = longestBackstop (lib.attrValues cfg.workers);

  diagnosisWorkerAssertion = {
    assertion = !hasDiagnosis || cfg.workers ? ${cfg.diagnosis.worker};
    message = "forge.runtime.diagnosis.worker names '${toString cfg.diagnosis.worker}', which is not declared in forge.runtime.workers";
  };

  removedGitIdentityAssertion = {
    assertion = cfg.dispatch.gitIdentity == null;
    message = "forge.runtime.dispatch.gitIdentity was removed: commits are authored by the GitHub App's bot, so drop the option";
  };

  removedMemoryMaxAssertion = {
    assertion = cfg.workload.memoryMax == null;
    message = "forge.runtime.workload.memoryMax was removed: workloads and the nix daemon now share one memory budget, so set forge.runtime.workload.sharedMemoryMax instead";
  };

  workerPairingAssertions = lib.concatLists (
    lib.mapAttrsToList (
      name: w:
      lib.optionals (harnessProviders ? ${w.harness}) [
        {
          assertion = w.provider == harnessProviders.${w.harness};
          message = "forge.runtime.workers.${name} pairs harness '${w.harness}' with provider '${w.provider}': harness '${w.harness}' only takes provider ${harnessProviders.${w.harness}}";
        }
      ]
      ++ lib.optionals (harnessEfforts ? ${w.harness} && w.reasoningEffort != null) [
        {
          assertion = lib.elem w.reasoningEffort harnessEfforts.${w.harness};
          message = "forge.runtime.workers.${name} reasoning effort '${w.reasoningEffort}' must be one of ${lib.concatStringsSep ", " harnessEfforts.${w.harness}} for harness '${w.harness}'";
        }
      ]
    ) cfg.workers
  );

  tzdataNames =
    let
      fields = line: lib.splitString " " line;
      nameOf =
        line:
        let
          f = fields line;
        in
        if builtins.elemAt f 0 == "Z" then
          [ (builtins.elemAt f 1) ]
        else if builtins.elemAt f 0 == "L" then
          [ (builtins.elemAt f 2) ]
        else
          [ ];
    in
    lib.concatMap nameOf (lib.splitString "\n" (builtins.readFile "${pkgs.tzdata}/share/zoneinfo/tzdata.zi"));

  dashboardTimeZoneAssertion = {
    assertion = lib.elem cfg.dashboard.timeZone tzdataNames;
    message = "forge.runtime.dashboard.timeZone is '${cfg.dashboard.timeZone}', which is not an IANA time zone in tzdata: use a name such as 'Africa/Johannesburg' or 'UTC'";
  };

  workerNameAssertions = lib.mapAttrsToList (name: _: {
    assertion = builtins.match "[A-Za-z0-9_-]+" name != null;
    message = "forge.runtime.workers.${name} must have a name of only letters, digits, `_` and `-`: it names the unit instance forge-runner@${name} and its backstop drop-in";
  }) cfg.workers;

  removedWorkerAssertions = lib.mapAttrsToList (name: r: {
    assertion = r.worker == null;
    message = "forge.runtime.repositories.${name}.worker was removed: name the worker per trigger with forge.runtime.repositories.${name}.on.ticket instead";
  }) cfg.repositories;

  mkTrigger =
    key: t:
    let
      repositories = lib.filterAttrs (_: r: r.on.${key} != null) cfg.repositories;
      workerOf = r: r.on.${key};
    in
    {
      declared = repositories != { };
      assertions = lib.concatLists (
        lib.mapAttrsToList (
          name: r:
          let
            option = "forge.runtime.repositories.${name}.on.${key}";
            worker = workerOf r;
            declared = cfg.workers ? ${worker};
          in
          [
            {
              assertion = builtins.match "[A-Za-z0-9_-]+" name != null;
              message = "forge.runtime.repositories.${name} declares on.${key}, so its name must use only letters, digits, `_` and `-`: it names the repository in ${t.name} and its unit";
            }
            {
              assertion = declared;
              message = "${option} names undeclared worker '${worker}'";
            }
            {
              assertion =
                !declared
                || lib.hasInfix "{${t.placeholder}}" cfg.workers.${worker}.prompt
                || lib.hasInfix "{url}" cfg.workers.${worker}.prompt;
              message = "worker '${worker}', named by ${option}, has no ${t.subject} placeholder: its prompt must hold {${t.placeholder}} or {url}";
            }
          ]
        ) repositories
      );
      backstop = longestBackstop (map (r: cfg.workers.${workerOf r}) (lib.attrValues repositories));
      unitPattern = "${t.name}@(?:${lib.concatStringsSep "|" (lib.attrNames repositories)})";
      instance = pkgs.writeShellScript "${t.name}-instance" ''
        exec ${cfg.package}/bin/${t.name} "''${1%:*}" "''${1##*:}"
      '';
      command = pkgs.callPackage ../nix/trigger-command.nix { trigger = t; };
    };
  triggerSet = lib.mapAttrs mkTrigger triggers;
  declaredTriggers = lib.filterAttrs (_: trigger: trigger.declared) triggerSet;

  workloadUnit =
    {
      description,
      instance,
      backstop,
    }:
    {
      inherit description;
      after = [ "network-online.target" ];
      wants = [ "network-online.target" ];
      restartIfChanged = false;
      stopIfChanged = false;
      path = lib.mkForce cfg.toolset;
      serviceConfig = {
        Type = "oneshot";
        User = cfg.user;
        Group = cfg.user;
        WorkingDirectory = cfg.stateDir;
        EnvironmentFile = [
          (envFile "forge-runner.env")
          (envFile "forge-github-app.env")
        ];
        Environment = [
          "FORGE_RUNTIME_CONFIG=${cfg.configFile}"
          "FORGE_STATE_DIR=${cfg.stateDir}"
          credentialToolsVariable
          appKeyFileVariable
        ]
        ++ forgeGitShaVariable;
        ExecStart = "${instance} %i";
      }
      // startTimeout backstop
      // workloadMemory
      // appKeyCredential
      // workloadHardening;
    };

  runtimeUser = config.users.users.${cfg.user};
  runtimeGroups = lib.unique (
    [ runtimeUser.group ]
    ++ lib.attrNames (lib.filterAttrs (_: group: lib.elem cfg.user group.members) config.users.groups)
  );
  runtimeTrustNames = [
    cfg.user
    "*"
  ]
  ++ map (group: "@${group}") runtimeGroups;

  trustedUsers =
    lib.concatMap
      (entry: lib.filter (name: lib.isString name && name != "") (builtins.split "[[:space:]]+" entry))
      (config.nix.settings.trusted-users ++ lib.toList (config.nix.settings.extra-trusted-users or [ ]));
  extraOptionsSetTrust = lib.any (
    line: builtins.match "[[:space:]]*(extra-)?trusted-users[[:space:]]*=.*" line != null
  ) (lib.splitString "\n" config.nix.extraOptions);

  pullDeployRepositoryAssertion = {
    assertion =
      !cfg.pullDeploy.enable
      || !(lib.any (
        repository: lib.toLower repository.github == lib.toLower cfg.pullDeploy.repository
      ) (lib.attrValues cfg.repositories));
    message = "forge.runtime.pullDeploy.repository '${cfg.pullDeploy.repository}' is also declared in forge.runtime.repositories: the box runs that repository's main as root, so a workload that can push to it would be running code as root. Remove it from forge.runtime.repositories";
  };

  untrustedAssertion = {
    assertion =
      !(lib.any (name: lib.elem name runtimeTrustNames) trustedUsers) && !extraOptionsSetTrust;
    message = "${cfg.user} must never be a trusted nix user, by name, by group or through a wildcard in nix.settings.trusted-users or nix.settings.extra-trusted-users, and nix.extraOptions must not set either, since evaluation cannot check it there: a trusted user can add unsigned paths and change substituters, so one workload could plant a tool for a later one through the store";
  };

  pullRequestUnits = lib.mapAttrsToList (_: trigger: trigger.unitPattern) declaredTriggers;
  pullRequestUnitPattern = "${
    if lib.length pullRequestUnits == 1 then
      lib.head pullRequestUnits
    else
      "(?:${lib.concatStringsSep "|" pullRequestUnits})"
  }:[1-9][0-9]*";
  diagnosisUnitPattern = "forge-diagnose@[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}";
  startableUnitPattern =
    let
      alternatives =
        lib.optional (pullRequestUnits != [ ]) pullRequestUnitPattern ++ lib.optional hasDiagnosis diagnosisUnitPattern;
    in
    "^${
      if lib.length alternatives == 1 then lib.head alternatives else "(?:${lib.concatStringsSep "|" alternatives})"
    }\\.service$";

  diagnoseInstance = pkgs.writeShellScript "forge-diagnose-instance" ''
    case "$1" in
      *:*) exec ${cfg.package}/bin/forge-diagnose-run --rerun "''${1%:*}" "''${1##*:}" ;;
      *) exec ${cfg.package}/bin/forge-diagnose-run "$1" ;;
    esac
  '';

  usesAnthropic = lib.any (worker: worker.provider == "anthropic") (lib.attrValues cfg.workers);
  envFile = name: config.sops.templates.${name}.path;
  envTemplateOf = variables: {
    content = lib.concatMapStrings (
      { variable, secret }: "${variable}=${config.sops.placeholder.${secret}}\n"
    ) variables;
    owner = cfg.user;
    mode = "0400";
  };
  envTemplate = variable: secret: envTemplateOf [ { inherit variable secret; } ];
  openRouterKey = {
    variable = "OPENROUTER_API_KEY";
    secret = "openrouter_api_key";
  };

  appKeyCredentialId = "github-app-private-key";
  appKeyCredential = {
    LoadCredential = [ "${appKeyCredentialId}:${config.sops.secrets.github_app_private_key.path}" ];
  };
  boxAppKeyCredentialId = "github-box-app-private-key";
  reviewerAppKeyCredentialId = "github-reviewer-app-private-key";
  appKeyFileVariable = "FORGE_GITHUB_APP_PRIVATE_KEY_FILE=%d/${appKeyCredentialId}";

  hardening = {
    NoNewPrivileges = true;
    ProtectSystem = "strict";
    ProtectHome = true;
    PrivateTmp = true;
    ReadWritePaths = [ cfg.stateDir ];
    RestrictSUIDSGID = true;
    ProtectKernelTunables = true;
    ProtectControlGroups = true;
    InaccessiblePaths = [
      "/run/secrets"
      "/run/secrets.d"
    ];
  };

  tailnetAddresses = [
    "100.64.0.0/10"
    "fd7a:115c:a1e0::/48"
  ];

  workloadHardening = hardening // {
    ProtectKernelTunables = false;
    IPAddressDeny = tailnetAddresses;
  };

  workloadSlice = "forge-workloads.slice";

  workloadMemory = {
    Slice = workloadSlice;
    OOMPolicy = "continue";
  };

  baseToolset = [
    "bash"
    "coreutils"
    "findutils"
    "gnugrep"
    "gnused"
    "gawk"
    "diffutils"
    "gnutar"
    "gzip"
    "which"
    "git"
    "ripgrep"
    "jq"
    "curl"
    "python3"
  ];

  githubCli = pkgs.writeShellScriptBin "gh" ''
    if [ -n "''${FORGE_GITHUB_TOKEN_FILE-}" ]; then
      GH_TOKEN="$(< "$FORGE_GITHUB_TOKEN_FILE")" || exit 1
      export GH_TOKEN
    fi
    exec ${lib.getExe pkgs.gh} "$@"
  '';

  rerunCi = pkgs.writeShellApplication {
    name = "forge-rerun-ci";
    runtimeInputs = [
      pkgs.curl
      pkgs.jq
    ];
    text = ''
      run="''${1-}"
      case "$run" in
        "" | *[!0-9]*)
          echo "usage: forge-rerun-ci <run-id>" >&2
          exit 2
          ;;
      esac
      if [ -z "''${FORGE_RERUN_SOCKET-}" ]; then
        echo "forge-rerun-ci: this workload cannot ask the runner to re-run a run" >&2
        exit 1
      fi
      answer="$(curl --silent --show-error --unix-socket "$FORGE_RERUN_SOCKET" --header 'content-type: application/json' --data "{\"run\":$((10#$run))}" http://forge/rerun)"
      jq -r .message <<< "$answer"
      jq -e .rerun <<< "$answer" > /dev/null
    '';
  };

  credentialTools = pkgs.symlinkJoin {
    name = "forge-credential-tools";
    paths = [
      githubCli
      rerunCi
    ];
  };

  credentialToolsVariable = "FORGE_CREDENTIAL_TOOLS=${credentialTools}/bin";
in
{
  options.forge.runtime = {
    user = lib.mkOption {
      type = lib.types.str;
      default = "forge-runtime";
      readOnly = true;
      description = "Dedicated service user that owns the runtime state and runs the runner.";
    };

    gitSha = lib.mkOption {
      type = lib.types.nullOr lib.types.str;
      default = null;
      description = "The git revision of forge this host was built from, set for the runner and dispatch units as FORGE_GIT_SHA so each workload records it beside its config fingerprint. Null leaves the variable unset and workloads record no revision.";
    };

    stateDir = lib.mkOption {
      type = lib.types.path;
      default = "/var/lib/forge";
      readOnly = true;
      description = "State directory owned by the runtime service user, holding the SQLite store, per-run transcripts and the records beside them, run directories, and the agent directories pi reads each run's model from. Agent directories age out after 14 days. Only `forge-clean-up` deletes run directories, each one whole: it runs every 5 minutes and deletes a run directory once its run has ended and either its dispatch, revision or conflict resolution is `done` or it ended more than 14 days ago, keeping it while that outcome is missing or the run is being diagnosed. A directory with no run record is deleted 14 days after it was last changed. When less than 15% of the disk's space or inodes is free, it also deletes the oldest ended run directories early, until 20% of both is free, keeping any whose dispatch, revision or conflict resolution has no outcome yet or whose run is being diagnosed. The SQLite store, transcripts and the records beside them are kept.";
    };

    package = lib.mkOption {
      type = lib.types.package;
      default = pkgs.forge-runner;
      defaultText = lib.literalExpression "pkgs.forge-runner";
      description = "Runtime package providing the forge-run, forge-dispatch, forge-revise, forge-resolve-conflicts, forge-dispatch-pass, forge-billing, forge-grading, forge-auto-merge, forge-pr-size, forge-clean-up, forge-box-sample, forge-migrate, forge-frontier and forge-frontend entry points.";
    };

    dashboard.timeZone = lib.mkOption {
      type = lib.types.str;
      default = "UTC";
      example = "Africa/Johannesburg";
      description = "IANA time zone the dashboard shows every time in. Date filters and chart days stay UTC. The box, the store and all time logic stay UTC; hovering a time on the dashboard still shows its exact UTC instant.";
    };

    secretsFile = lib.mkOption {
      type = lib.types.path;
      description = "The operator's sops-encrypted runtime secrets file, decrypted on the box with its host key. It must hold `tailscale_auth_key` (the OAuth client secret the box joins the tailnet with as tag:forge) on every box, `openrouter_api_key` when any worker is declared, `anthropic_oauth_token` (a `claude setup-token` token, passed only to the runner) when any worker's provider is `anthropic`, and `github_app_id` and `github_app_private_key` (the id and private key of the operator's GitHub App, installed on every managed repository) when any repository is declared, and `github_box_app_id` and `github_box_app_private_key` (the id and private key of the operator's box App, installed on the operator repository alone) when `pullDeploy.enable` is set, and `github_reviewer_app_id` and `github_reviewer_app_private_key` (the id and private key of the operator's Reviewer App, installed on every repository that sets `autoMerge`) when any repository does. Only tailscaled-autoconnect reads `tailscale_auth_key`, from the decrypted file. No forge unit can see the decrypted secrets: each gets only what systemd reads for it, an EnvironmentFile or, for an App private key, a credential: `forge-frontier-sync`, `forge-pr-size`, `forge-grading`, `forge-dispatch@`, `forge-revise@`, `forge-resolve-conflicts@` and `forge-diagnose@` are given the GitHub App's, only the pull deploy is given the box App's, and only forge-auto-merge is given the Reviewer App's.";
    };

    dispatch.gitIdentity = lib.mkOption {
      type = lib.types.nullOr lib.types.attrs;
      default = null;
      visible = false;
      description = "Removed: commits are authored by the GitHub App's bot. Setting it fails evaluation.";
    };

    dispatch.maxConcurrent = lib.mkOption {
      type = lib.types.ints.positive;
      default = 1;
      example = 2;
      description = "How many workloads may run at once, across every managed repository: dispatches, revisions and conflict resolutions, whether started by the dispatch pass that follows each frontier sync or by hand with `forge-dispatch`, `forge-revise` or `forge-resolve-conflicts`. Tickets from the same repository may run in parallel. A ticket over the limit stays `forge:ready` until a later pass finds a free slot, and a manual dispatch, revision or conflict resolution over it is refused. Workloads running at once share the memory budget, `forge.runtime.workload.sharedMemoryMax`.";
    };

    dispatch.maxOpenPullRequests = lib.mkOption {
      type = lib.types.nullOr lib.types.ints.positive;
      default = 5;
      example = 3;
      description = "The review limit: the most dispatches forge may have in flight or awaiting review across every managed repository, counting its running dispatches plus the open pull requests it opened for dispatches. At the limit the dispatch pass starts no new dispatch, logging each ticket that waits, and `forge-dispatch` refuses to start one, while revisions and conflict resolutions keep running. A pull request stops counting once the frontier sync records it as merged or closed. `null` turns the limit off.";
    };

    dispatch.order = lib.mkOption {
      type = lib.types.enum [
        "oldest"
        "urgency"
      ];
      default = "oldest";
      example = "urgency";
      description = "The order forge takes ready tickets in, in the dispatch pass and on the Board (ADR-0117). `oldest` takes the oldest ticket first across every managed repository. `urgency` takes the highest urgency grade first (`critical`, `high`, `normal`, `low`), then the higher `priority` repository, then the oldest ticket. An uncertain grade and an ungraded ticket count as `normal`, and a ticket never waits for a grade. A frontier ticket takes the highest urgency and priority of any queued ticket it blocks, directly or through other blockers. Forge grades and labels tickets whatever the order, so switch to `urgency` once the `forge:urgency-*` labels on real tickets match your own judgement. `urgency` needs `forge.runtime.grading.model` and a managed repository, and fails evaluation without them. The review limit and `maxConcurrent` are unchanged.";
    };

    diagnosis.worker = lib.mkOption {
      type = lib.types.nullOr lib.types.str;
      default = null;
      example = "diagnoser";
      description = "Worker that diagnoses failed workloads, or null to run no diagnoses. When a dispatch, revision or conflict resolution fails with `errored`, `no-pull-request`, `draft`, `check-failed`, `check-pending`, `exceeded`, `unanswered`, `not-merged` or `still-conflicting`, the dispatch pass starts a workload of this worker on its own unit, which reads the failed run's transcript, request record and run directory read-only, reads GitHub through a read-only token, and writes one cause category, its evidence in the transcript and one suggested fix to `diagnosis.json`. Failures that explain themselves (`interrupted`, `crashed`, `devshell-failed`, `skill-not-found`, failed starts), manual workloads and failed diagnoses are never diagnosed, and failures from before the option was set are not. The diagnosis does not count toward `dispatch.maxConcurrent` or the review limit. Forge supplies the standing instruction, so the worker's prompt only shapes how it investigates; budget and timeout come from the worker. Diagnoses show on the dashboard only.";
    };

    grading = {
      model = lib.mkOption {
        type = lib.types.nullOr lib.types.str;
        default = null;
        example = "typesafe/jev-1.13";
        description = "The Jev model that grades pull requests' risk and approved tickets' urgency, a version id such as `typesafe/jev-1.13`, never `jev-latest` and never a dated snapshot, so that a grade says what produced it. It is global, like a worker's model, and changing it starts a new grading cohort. Required when any repository sets `grading`. Setting it also turns on urgency grading for every managed repository.";
      };
      confidenceThreshold = lib.mkOption {
        type = lib.types.float;
        default = 0.6;
        description = "Confidence below which a risk grade is uncertain, above 0 and at most 1. A grade below it still names its most likely level, and its check run also names the runner-up level.";
      };
    };

    feedback.quietPeriod = lib.mkOption {
      type = timeSpan;
      default = "10min";
      example = "2min";
      description = "How long a pull request's newest feedback must have been quiet before the dispatch pass starts a revision for it, as a systemd time span of whole seconds, minutes, hours, days or weeks such as `\"10min\"`. Feedback that keeps arriving, a review and then a comment, becomes one revision. `forge-revise` skips it. A revision starts within roughly this period plus a frontier poll interval of feedback being left, but forge's App acknowledges the feedback with a 👀 reaction within one frontier poll interval.";
    };

    frontier.pollInterval = lib.mkOption {
      type = timeSpan;
      default = "5min";
      example = "15min";
      description = "The gap between the end of one frontier sync and the start of the next, as a systemd time span of whole seconds, minutes, hours, days or weeks such as `\"5min\"`. The first sync after boot starts one minute after boot. The interval counts from the end of a sync, so a sync that takes longer than it never leaves the dispatch pass waiting: the dispatch pass runs after every sync, whether or not the sync succeeded, and the time between sync starts is the sync's duration plus this interval (ADR-0135).";
    };

    pullDeploy = {
      enable = lib.mkEnableOption "the pull deploy: every `pullDeploy.intervalSeconds` seconds the box compares the commit at the head of its operator repository's `main` with the operator commit it runs and builds and switches to `main` when they differ, recording the commit it runs, the head and the last switch error in `pullDeploy.statusFile`. A commit that fails to build or switch is not tried again until `main` moves or the `forge-pull-deploy` unit is restarted by hand. On the same pass the box checks the upstream of the operator repository's `forge` input with `git ls-remote`, reading the upstream and its branch from the forge input in the lock file on `main`, and when the upstream head differs from the forge commit locked on `main` it starts the operator repository's `forge-bump` workflow with `workflow_dispatch`. It starts the bump once for each new upstream commit, and again for the same commit only if the dispatch call itself failed; a failed dispatch never blocks the deploy of `main`, and the last dispatched upstream commit and the last bump error are recorded in `pullDeploy.statusFile` and the unit's journal. The box reads the operator repository and starts its workflow as the operator's box App (`github_box_app_id` and `github_box_app_private_key`), a second GitHub App you own, through an installation token narrowed to that repository with read access to contents and write access to actions. Create the box App with Contents: read and Actions: write and install it on the operator repository alone; forge's own App is not installed there. The pull deploy is the only unit given the box App's key and cannot read forge's App key";

      repository = lib.mkOption {
        type = lib.types.strMatching "[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+";
        example = "your-org/forge-operator";
        description = "The operator repository, as `owner/name`, whose `main` the box follows.";
      };

      remote = lib.mkOption {
        type = lib.types.str;
        default = "https://github.com/${cfg.pullDeploy.repository}.git";
        defaultText = lib.literalExpression ''"https://github.com/''${config.forge.runtime.pullDeploy.repository}.git"'';
        description = "The git remote the box clones the operator repository from. Only a test points it elsewhere.";
      };

      apiBase = lib.mkOption {
        type = lib.types.str;
        default = "https://api.github.com";
        description = "The GitHub API base the box mints its installation token from. Only a test points it elsewhere.";
      };

      upstreamBase = lib.mkOption {
        type = lib.types.str;
        default = "https://github.com";
        description = "The git host the box looks the `forge` input's upstream up on, as `<upstreamBase>/<owner>/<repo>.git`. Only a test points it elsewhere.";
      };

      intervalSeconds = lib.mkOption {
        type = lib.types.ints.positive;
        default = 60;
        description = "Seconds between two looks at the head of the operator repository's `main` and at the head of the `forge` input's upstream. Only a test shortens it.";
      };

      statusFile = lib.mkOption {
        type = lib.types.path;
        default = "/var/lib/forge-pull-deploy/status.json";
        readOnly = true;
        description = "The deploy status the box records, a JSON object with `running` (the operator commit the box runs), `head` (the commit at the head of `main`), `error` (the last switch error, or null), `errorSince` (when that error began, kept while the error lasts even if its text changes, null when there is no error or the file predates it), `dispatched` (the last upstream commit the box started the forge bump for, or null) and `bumpError` (the last error looking the upstream up or starting the forge bump, or null, cleared by the next pass that succeeds), `bumpErrorSince` (when that error began, kept and cleared the same way), `forge` (the forge commit locked in the operator commit the box runs), `upstream` (the `owner/repo` the locked `forge` input follows), `upstreamHead` (that repository's head commit) and `behind` (how many commits `forge` is behind `upstreamHead`), each null while unknown. A failed upstream lookup leaves `upstream`, `upstreamHead` and `behind` null and is not an error. The root-owned unit writes it into a root-owned directory and the dashboard only reads it.";
      };
    };

    workload.memoryMax = lib.mkOption {
      type = lib.types.nullOr lib.types.str;
      default = null;
      visible = false;
      description = "Removed: use `forge.runtime.workload.sharedMemoryMax`. Setting it fails evaluation.";
    };

    workload.sharedMemoryMax = lib.mkOption {
      type =
        lib.types.addCheck
          (lib.types.strMatching "[0-9]+|[0-9]+(\\.[0-9]+)?[KMGTPE]|[0-9]{1,2}(\\.[0-9]{1,2})?%|100(\\.0{1,2})?%|infinity")
          (value: builtins.match "[0.]+[KMGTPE%]?" value == null);
      default = "80%";
      example = "6G";
      description = "Memory every running workload, harness, subagents and commands included, and every build the nix daemon runs, deploy builds included, may use together, as a systemd `MemoryMax=` value: a size such as `6G`, or a percentage of the box's physical memory. The rest is kept for the box's own services. When the budget is reached the kernel kills commands before the harness, whatever their size: every command a workload runs, and everything that command starts, is the kernel's first choice, so the harness, the runner and the command broker are never killed while a command is, and the agent sees its command exit with 137 and carries on. A build the nix daemon runs is not a command, so the kernel kills the largest process among the daemon's builds and the workloads' other processes. Because the budget is shared, a workload can lose a command to another workload or build, and a deploy that builds while workloads are busy can fail (safe to re-run) or cause a workload's command to be killed. The box has no swap: size it for the heaviest set of workloads running at once with their builds.";
    };

    workload.maxCost = lib.mkOption {
      type = lib.types.nullOr positiveNumber;
      default = 5;
      example = 10;
      description = "Most a workload may spend unless its worker overrides it, subagents included, as a positive number of USD, or null for unlimited. Spend is each generation's billed cost where known and its estimated cost otherwise, checked after every generation, so a workload can overshoot it by the generations in flight. A workload that passes it is hard-stopped and ends as exceeded, and one whose model's list price cannot be fetched at start is refused before it spends anything; a dispatched one fails its dispatch and its ticket becomes `forge:failed` and gets forge's fixed failure comment.";
    };

    workload.timeout = lib.mkOption {
      type = lib.types.nullOr timeSpan;
      default = "2h";
      example = "30min";
      description = "Longest a workload may run unless its worker overrides it, as a systemd time span of whole seconds, minutes, hours, days or weeks, or null for unlimited. It counts from the harness's start, so setup is bounded by `forge.runtime.workload.setupTimeout` instead. A workload that passes it is hard-stopped, its subagents included, and ends as exceeded; a dispatched one fails its dispatch and its ticket becomes `forge:failed` and gets forge's fixed failure comment. Each systemd unit also stops 15 minutes past the setup timeout plus this timeout, as a backstop for a runner that hangs, and a run it kills ends interrupted.";
    };

    workload.setupTimeout = lib.mkOption {
      type = timeSpan;
      default = "30min";
      example = "1h";
      description = "Longest a workload's setup may take, as a systemd time span of whole seconds, minutes, hours, days or weeks. Setup is everything from the run starting to the harness starting: the clone, the checkout's skills and its devShell, plus a conflict resolution's trial merge, which runs before its run exists. It is global, with no per-worker or per-repository override, and it cannot be null, so setup is always bounded, even for a worker with no timeout. A setup that passes it is stopped, the child processes it started are killed, and the run ends as an error naming the limit and the stage that hung, never as exceeded, so the workload's own timeout does not count setup; a dispatch, revision or conflict resolution fails as errored, and a dispatched ticket becomes `forge:failed` and gets forge's fixed failure comment. A trial merge that passes it ends the conflict resolution failed as errored and leaves the pull request untouched. A repository whose cold devShell build takes longer needs this raised. It also sets each systemd backstop: the unit of a worker with a timeout stops 15 minutes past this plus that timeout.";
    };

    toolset = lib.mkOption {
      type = lib.types.listOf lib.types.package;
      default = map (name: pkgs.${name}) baseToolset ++ [ config.nix.package ];
      defaultText = lib.literalExpression "with pkgs; [ ${lib.concatStringsSep " " baseToolset} ] ++ [ config.nix.package ]";
      example = lib.literalExpression "options.forge.runtime.toolset.default ++ [ pkgs.ruby ]";
      description = "Workload toolset: the packages that make up a workload's `PATH`. It is not a limit on what a workload can run, since the Nix store and the nix daemon are reachable from the sandbox (ADR-0024, ADR-0027). A dispatched workload whose checkout has a flake gets its devShell's path ahead of these. Forge's own `gh`, which reads the workload's GitHub token from its token file, is not part of the toolset: it is always present, ahead of the devShell and the toolset (ADR-0073). Extend the base set with `options.forge.runtime.toolset.default ++ [ ... ]`, or set a list to replace it.";
    };

    harnesses = lib.mkOption {
      type = lib.types.attrsOf harnessModule;
      default = { };
      description = "Available harnesses, keyed by the name workers reference.";
    };

    workers = lib.mkOption {
      type = lib.types.attrsOf workerModule;
      default = { };
      description = "Declared workers, keyed by name; declaring one makes it runnable on demand.";
    };

    repositories = lib.mkOption {
      type = lib.types.attrsOf repositoryModule;
      default = { };
      example = lib.literalExpression ''{ forge.github = "rameezk/forge"; }'';
      description = "Managed repositories, keyed by a short name; declaring one makes forge poll its frontier, show it on the dashboard, and put the forge-frontier command on the path to list it on demand.";
    };

    settings = lib.mkOption {
      type = lib.types.attrs;
      readOnly = true;
      internal = true;
      default = runtimeConfig;
      description = "Structured runtime config (harnesses, workers and repositories) the runtime reads.";
    };

    configFile = lib.mkOption {
      type = lib.types.path;
      readOnly = true;
      default = runtimeConfigFile;
      defaultText = lib.literalExpression "generated from forge.runtime.harnesses, forge.runtime.workers and forge.runtime.repositories";
      description = "Generated runtime config the runner reads to resolve a worker by name and the frontier poller reads to find the managed repositories.";
    };
  };

  config = lib.mkMerge [
    {
      assertions = [
        removedGitIdentityAssertion
        removedMemoryMaxAssertion
        untrustedAssertion
        pullDeployRepositoryAssertion
        dashboardTimeZoneAssertion
      ]
      ++ workerNameAssertions
      ++ workerPairingAssertions
      ++ removedWorkerAssertions
      ++ lib.concatMap (trigger: trigger.assertions) (lib.attrValues triggerSet)
      ++ gradingAssertions
      ++ autoMergeAssertions
      ++ [ diagnosisWorkerAssertion ];

      security.allowUserNamespaces = true;

      nix.settings.system-features = lib.mkMerge (
        if operatorSystemFeatures != [ ] then
          map (lib.mkOverride 90) operatorSystemFeatures
        else
          [
            (lib.mkOverride 90 (
              lib.remove "kvm" (options.nix.settings.type.getSubOptions [ ]).system-features.default
            ))
          ]
      );

      nix.settings.experimental-features = [
        "nix-command"
        "flakes"
      ];

      systemd.services.nix-daemon.serviceConfig = {
        IPAddressDeny = tailnetAddresses;
        Slice = workloadSlice;
        OOMPolicy = "continue";
      };

      systemd.slices.forge-workloads = {
        wantedBy = [ "slices.target" ];
        sliceConfig.MemoryMax = cfg.workload.sharedMemoryMax;
      };

      nix.gc = {
        automatic = true;
        dates = [ "daily" ];
        options = "--delete-older-than 14d";
      };

      users.users.${cfg.user} = {
        isSystemUser = true;
        group = cfg.user;
        home = "/var/empty";
        description = "Forge runtime service user";
      };
      users.groups.${cfg.user} = { };

      systemd.tmpfiles.rules = [
        "d ${cfg.stateDir} 0750 ${cfg.user} ${cfg.user} - -"
        "d ${cfg.stateDir}/transcripts 0750 ${cfg.user} ${cfg.user} - -"
        "d ${cfg.stateDir}/work 0750 ${cfg.user} ${cfg.user} - -"
        "d ${cfg.stateDir}/agent 0750 ${cfg.user} ${cfg.user} 14d -"
      ];
    }

    { systemd.services = scheduledBackstops; }

    (lib.mkIf hasWorkers {
      sops.secrets = {
        openrouter_api_key.sopsFile = cfg.secretsFile;
      }
      // lib.optionalAttrs usesAnthropic {
        anthropic_oauth_token.sopsFile = cfg.secretsFile;
      };
      sops.templates = {
        "forge-billing.env" = envTemplateOf [ openRouterKey ];
        "forge-runner.env" = envTemplateOf (
          [ openRouterKey ]
          ++ lib.optional usesAnthropic {
            variable = "CLAUDE_CODE_OAUTH_TOKEN";
            secret = "anthropic_oauth_token";
          }
        );
      };

      systemd.services."forge-runner@" = {
        description = "Forge workload runner for worker %i";
        after = [ "network-online.target" ];
        wants = [ "network-online.target" ];
        restartIfChanged = false;
        stopIfChanged = false;
        path = lib.mkForce cfg.toolset;
        serviceConfig = {
          Type = "oneshot";
          User = cfg.user;
          Group = cfg.user;
          WorkingDirectory = cfg.stateDir;
          EnvironmentFile = envFile "forge-runner.env";
          Environment = [
            "FORGE_RUNTIME_CONFIG=${cfg.configFile}"
            "FORGE_STATE_DIR=${cfg.stateDir}"
            credentialToolsVariable
          ]
          ++ forgeGitShaVariable;
          ExecStart = "${cfg.package}/bin/forge-run %i";
        }
        // workloadMemory
        // workloadHardening;
      };

      systemd.services.forge-billing = {
        description = "Forge billing: settle runs' billed cost from OpenRouter";
        after = [ "network-online.target" ];
        wants = [ "network-online.target" ];
        serviceConfig = {
          Type = "oneshot";
          User = cfg.user;
          Group = cfg.user;
          WorkingDirectory = cfg.stateDir;
          EnvironmentFile = envFile "forge-billing.env";
          Environment = [ "FORGE_STATE_DIR=${cfg.stateDir}" ];
          ExecStart = "${cfg.package}/bin/forge-billing";
        }
        // hardening;
      };

      systemd.timers.forge-billing = {
        description = "Settle runs' billed cost";
        wantedBy = [ "timers.target" ];
        timerConfig = {
          OnBootSec = "1min";
          OnUnitActiveSec = "1min";
        };
      };
    })

    (lib.mkIf hasWorkers {
      systemd.services.forge-clean-up = {
        description = "Forge clean-up: delete the run directories of landed work and those that ended over 14 days ago, and the oldest ended ones when disk storage is low";
        serviceConfig = {
          Type = "oneshot";
          User = cfg.user;
          Group = cfg.user;
          WorkingDirectory = cfg.stateDir;
          Environment = [ "FORGE_STATE_DIR=${cfg.stateDir}" ];
          ExecStart = "${cfg.package}/bin/forge-clean-up";
          PrivateNetwork = true;
          IPAddressDeny = "any";
          RestrictAddressFamilies = [ "AF_UNIX" ];
          PrivateDevices = true;
          CapabilityBoundingSet = "";
        }
        // hardening;
      };

      systemd.timers.forge-clean-up = {
        description = "Delete the run directories of landed work and those that ended over 14 days ago, and the oldest ended ones when disk storage is low";
        wantedBy = [ "timers.target" ];
        timerConfig = {
          OnBootSec = "1min";
          OnUnitActiveSec = "5min";
        };
      };
    })

    (lib.mkIf hasRepositories {
      sops.secrets.github_app_id.sopsFile = cfg.secretsFile;
      sops.secrets.github_app_private_key = {
        sopsFile = cfg.secretsFile;
        owner = cfg.user;
        mode = "0400";
      };
    })

    (lib.mkIf cfg.pullDeploy.enable {
      sops.secrets.github_box_app_id.sopsFile = cfg.secretsFile;
      sops.secrets.github_box_app_private_key.sopsFile = cfg.secretsFile;

      sops.templates."forge-pull-deploy.env" = {
        content = "FORGE_GITHUB_BOX_APP_ID=${config.sops.placeholder.github_box_app_id}\n";
        owner = "root";
        mode = "0400";
      };

      systemd.services.forge-pull-deploy = {
        description = "Forge pull deploy: switch to the operator repository's main whenever it moves";
        after = [ "network-online.target" ];
        wants = [ "network-online.target" ];
        wantedBy = [ "multi-user.target" ];
        restartIfChanged = false;
        stopIfChanged = false;
        path = [ config.nix.package ];
        serviceConfig = {
          Type = "simple";
          Restart = "always";
          RestartSec = "10s";
          StateDirectory = "forge-pull-deploy";
          StateDirectoryMode = "0755";
          EnvironmentFile = envFile "forge-pull-deploy.env";
          Environment = [
            "FORGE_PULL_DEPLOY_REPOSITORY=${cfg.pullDeploy.repository}"
            "FORGE_PULL_DEPLOY_REMOTE=${cfg.pullDeploy.remote}"
            "FORGE_PULL_DEPLOY_API=${cfg.pullDeploy.apiBase}"
            "FORGE_PULL_DEPLOY_UPSTREAM=${cfg.pullDeploy.upstreamBase}"
            "FORGE_PULL_DEPLOY_HOSTNAME=${config.networking.hostName}"
            "FORGE_PULL_DEPLOY_INTERVAL=${toString cfg.pullDeploy.intervalSeconds}"
            "FORGE_PULL_DEPLOY_STATUS_FILE=${cfg.pullDeploy.statusFile}"
            "HOME=/var/lib/forge-pull-deploy"
            "FORGE_GITHUB_BOX_APP_PRIVATE_KEY_FILE=%d/${boxAppKeyCredentialId}"
          ];
          LoadCredential = [
            "${boxAppKeyCredentialId}:${config.sops.secrets.github_box_app_private_key.path}"
          ];
          ExecStart = lib.getExe (pkgs.callPackage ../nix/pull-deploy-command.nix { });
        };
      };
    })

    (lib.mkIf hasRepositories {
      sops.templates."forge-github-app.env" = envTemplate "FORGE_GITHUB_APP_ID" "github_app_id";

      environment.systemPackages = [
        (pkgs.callPackage ../nix/frontier-command.nix {
          forge-runner = cfg.package;
          inherit (cfg) configFile user;
          githubAppIdFile = envFile "forge-github-app.env";
          githubAppPrivateKeyFile = config.sops.secrets.github_app_private_key.path;
        })
      ];

      systemd.services.forge-frontier-sync = {
        description = "Forge frontier sync from GitHub";
        after = [ "network-online.target" ];
        wants = [ "network-online.target" ];
        serviceConfig = {
          Type = "oneshot";
          User = cfg.user;
          Group = cfg.user;
          WorkingDirectory = cfg.stateDir;
          EnvironmentFile = envFile "forge-github-app.env";
          Environment = [
            "FORGE_RUNTIME_CONFIG=${cfg.configFile}"
            "FORGE_STATE_DIR=${cfg.stateDir}"
            appKeyFileVariable
          ];
          ExecStart = "${cfg.package}/bin/forge-frontier sync";
        }
        // appKeyCredential
        // hardening;
      };

      systemd.timers.forge-frontier-sync = {
        description = "Poll the managed repositories' frontier";
        wantedBy = [ "timers.target" ];
        timerConfig = {
          OnBootSec = "1min";
          OnUnitInactiveSec = cfg.frontier.pollInterval;
        };
      };

      systemd.services.forge-pr-size = {
        description = "Forge pull request size: measure the reviewable size of closed forge ticket pull requests";
        after = [ "network-online.target" ];
        wants = [ "network-online.target" ];
        path = [ pkgs.git ];
        serviceConfig = {
          Type = "oneshot";
          User = cfg.user;
          Group = cfg.user;
          WorkingDirectory = cfg.stateDir;
          EnvironmentFile = envFile "forge-github-app.env";
          Environment = [
            "FORGE_RUNTIME_CONFIG=${cfg.configFile}"
            "FORGE_STATE_DIR=${cfg.stateDir}"
            appKeyFileVariable
          ];
          ExecStart = "${cfg.package}/bin/forge-pr-size";
        }
        // appKeyCredential
        // hardening;
      };

      systemd.timers.forge-pr-size = {
        description = "Measure the reviewable size of closed forge ticket pull requests";
        wantedBy = [ "timers.target" ];
        timerConfig = {
          OnBootSec = "2min";
          OnUnitActiveSec = "5min";
        };
      };
    })

    (lib.mkIf hasGradingService {
      sops.secrets.openrouter_api_key.sopsFile = cfg.secretsFile;
      sops.templates."forge-grading.env" = envTemplateOf [
        openRouterKey
        {
          variable = "FORGE_GITHUB_APP_ID";
          secret = "github_app_id";
        }
      ];

      systemd.services.forge-grading = {
        description = "Forge grading: grade the risk of settled forge pull requests and the urgency of approved tickets with Jev";
        after = [ "network-online.target" ];
        wants = [ "network-online.target" ];
        serviceConfig = {
          Type = "oneshot";
          User = cfg.user;
          Group = cfg.user;
          WorkingDirectory = cfg.stateDir;
          EnvironmentFile = envFile "forge-grading.env";
          Environment = [
            "FORGE_RUNTIME_CONFIG=${cfg.configFile}"
            "FORGE_STATE_DIR=${cfg.stateDir}"
            appKeyFileVariable
          ];
          ExecStart = "${cfg.package}/bin/forge-grading";
        }
        // appKeyCredential
        // hardening;
      };

      systemd.timers.forge-grading = {
        description = "Grade the risk of settled forge pull requests";
        wantedBy = [ "timers.target" ];
        timerConfig = {
          OnBootSec = "1min";
          OnUnitActiveSec = "1min";
        };
      };
    })

    (lib.mkIf hasAutoMerge {
      sops.secrets.github_reviewer_app_id.sopsFile = cfg.secretsFile;
      sops.secrets.github_reviewer_app_private_key.sopsFile = cfg.secretsFile;

      sops.templates."forge-auto-merge.env" = {
        content = "FORGE_GITHUB_APP_ID=${config.sops.placeholder.github_reviewer_app_id}\n";
        owner = "root";
        mode = "0400";
      };

      systemd.services.forge-auto-merge = {
        description = "Forge auto-merge: approve and merge settled trivial and low risk forge pull requests as the Reviewer App";
        after = [ "network-online.target" ];
        wants = [ "network-online.target" ];
        serviceConfig = {
          Type = "oneshot";
          User = cfg.user;
          Group = cfg.user;
          WorkingDirectory = cfg.stateDir;
          EnvironmentFile = envFile "forge-auto-merge.env";
          Environment = [
            "FORGE_RUNTIME_CONFIG=${cfg.configFile}"
            "FORGE_STATE_DIR=${cfg.stateDir}"
            "FORGE_GITHUB_APP_PRIVATE_KEY_FILE=%d/${reviewerAppKeyCredentialId}"
          ];
          LoadCredential = [
            "${reviewerAppKeyCredentialId}:${config.sops.secrets.github_reviewer_app_private_key.path}"
          ];
          ExecStart = "${cfg.package}/bin/forge-auto-merge";
        }
        // hardening;
      };

      systemd.timers.forge-auto-merge = {
        description = "Auto-merge settled trivial and low risk forge pull requests";
        wantedBy = [ "timers.target" ];
        timerConfig = {
          OnBootSec = "1min";
          OnUnitActiveSec = "1min";
        };
      };
    })

    (lib.mkIf (hasWorkers && hasRepositories) {
      environment.systemPackages = [
        (pkgs.callPackage ../nix/diagnose-command.nix { diagnosisWorker = if hasDiagnosis then cfg.diagnosis.worker else null; })
      ];

      systemd.services."forge-diagnose@" = workloadUnit {
        description = "Forge diagnosis %i";
        instance = diagnoseInstance;
        backstop = diagnosisBackstop;
      };
    })

    (lib.mkIf (hasWorkers && declaredTriggers != { }) {
      security.polkit.enable = true;
      security.polkit.extraConfig = ''
        polkit.addRule(function (action, subject) {
          if (
            action.id == "org.freedesktop.systemd1.manage-units" &&
            subject.user == "${cfg.user}" &&
            action.lookup("verb") == "start" &&
            /${startableUnitPattern}/.test(action.lookup("unit"))
          ) {
            return polkit.Result.YES;
          }
        });
      '';

      systemd.services.forge-frontier-sync = {
        wants = [ "forge-dispatch-pass.service" ];
        before = [ "forge-dispatch-pass.service" ];
      };

      systemd.services.forge-dispatch-pass = {
        description = "Forge dispatch pass: start the dispatch, revision and conflict resolution units that are due, up to dispatch.maxConcurrent: a forge-dispatch@ unit for each forge:ready frontier ticket, a forge-revise@ unit for each pull request whose feedback has gone quiet and a forge-resolve-conflicts@ unit for each pull request whose conflict is due. When a diagnosis worker is set, it also starts a forge-diagnose@ unit for each undiagnosed failure, which does not count toward dispatch.maxConcurrent";
        serviceConfig = {
          Type = "oneshot";
          User = cfg.user;
          Group = cfg.user;
          WorkingDirectory = cfg.stateDir;
          Environment = [
            "FORGE_RUNTIME_CONFIG=${cfg.configFile}"
            "FORGE_STATE_DIR=${cfg.stateDir}"
            "FORGE_SYSTEMCTL=${config.systemd.package}/bin/systemctl"
          ];
          ExecStart = "${cfg.package}/bin/forge-dispatch-pass";
          RestrictAddressFamilies = [ "AF_UNIX" ];
          IPAddressDeny = "any";
          PrivateNetwork = true;
          PrivateDevices = true;
          ProtectKernelModules = true;
          ProtectKernelLogs = true;
          ProtectClock = true;
          ProtectHostname = true;
          RestrictNamespaces = true;
          LockPersonality = true;
          CapabilityBoundingSet = "";
          SystemCallArchitectures = "native";
          SystemCallFilter = [ "@system-service" ];
        }
        // hardening;
      };
    })

    (lib.mkMerge (
      lib.mapAttrsToList (
        key: t:
        let
          trigger = triggerSet.${key};
        in
        lib.mkIf (hasWorkers && trigger.declared) {
          environment.systemPackages = [ trigger.command ];

          systemd.services."${t.name}@" = workloadUnit {
            description = "Forge ${t.noun} of ${t.subject} %i";
            instance = trigger.instance;
            backstop = trigger.backstop;
          };
        }
      ) triggers
    ))

    (lib.mkIf hasDashboard {
      systemd.services.forge-box-sample = {
        description = "Forge box sample: record the memory workloads and Nix builds use";
        serviceConfig = {
          Type = "oneshot";
          User = cfg.user;
          Group = cfg.user;
          WorkingDirectory = cfg.stateDir;
          Environment = [ "FORGE_STATE_DIR=${cfg.stateDir}" ];
          ExecStart = "${cfg.package}/bin/forge-box-sample";
          PrivateNetwork = true;
          IPAddressDeny = "any";
          RestrictAddressFamilies = [ "AF_UNIX" ];
          PrivateDevices = true;
          CapabilityBoundingSet = "";
        }
        // hardening;
      };

      systemd.timers.forge-box-sample = {
        description = "Sample the box every minute";
        wantedBy = [ "timers.target" ];
        timerConfig = {
          OnBootSec = "1min";
          OnUnitActiveSec = "1min";
          AccuracySec = "1s";
        };
      };

      environment.systemPackages = [ pkgs.sqlite ];

      systemd.services.forge-migrate = {
        description = "Forge store migration: bring forge.db to the current schema before the dashboard reads it";
        wantedBy = [ "multi-user.target" ];
        restartTriggers = [ cfg.package ];
        serviceConfig = {
          Type = "oneshot";
          RemainAfterExit = true;
          User = cfg.user;
          Group = cfg.user;
          WorkingDirectory = cfg.stateDir;
          Environment = [ "FORGE_STATE_DIR=${cfg.stateDir}" ];
          ExecStart = "${cfg.package}/bin/forge-migrate";
        }
        // hardening;
      };

      systemd.services.forge-frontend = {
        description = "Forge read-only workload dashboard (unix socket only)";
        wantedBy = [ "multi-user.target" ];
        after = [
          "network.target"
          "forge-migrate.service"
        ];
        requires = [ "forge-migrate.service" ];
        serviceConfig = {
          Type = "exec";
          User = cfg.user;
          Group = cfg.user;
          WorkingDirectory = cfg.stateDir;
          Environment = [
            "FORGE_STATE_DIR=${cfg.stateDir}"
            "FORGE_FRONTEND_SOCKET=/run/forge-frontend/dashboard.sock"
            "FORGE_DASHBOARD_TIME_ZONE=${cfg.dashboard.timeZone}"
            "FORGE_MAX_CONCURRENT=${toString cfg.dispatch.maxConcurrent}"
            "FORGE_MAX_OPEN_PULL_REQUESTS=${if cfg.dispatch.maxOpenPullRequests == null then "null" else toString cfg.dispatch.maxOpenPullRequests}"
          ]
          ++ [ "FORGE_DISPATCH_ORDER=${cfg.dispatch.order}" ]
          ++ lib.optional hasRepositories "FORGE_REPOSITORIES_FILE=${repositoriesFile}"
          ++ lib.optional (prioritisedRepositories != { }) "FORGE_REPOSITORY_PRIORITIES=${
            lib.concatStringsSep "," (lib.mapAttrsToList (name: r: "${name}=${toString r.priority}") prioritisedRepositories)
          }"
          ++ lib.optional hasGrading "FORGE_GRADING_REPOSITORIES=${lib.concatStringsSep "," (lib.attrNames gradedRepositories)}"
          ++ lib.optional hasAutoMerge "FORGE_AUTO_MERGE_REPOSITORIES=${lib.concatStringsSep "," (lib.attrNames autoMergeRepositories)}"
          ++ lib.optional (ticketRepositories != { }) "FORGE_TICKET_REPOSITORIES=${lib.concatStringsSep "," (lib.attrNames ticketRepositories)}"
          ++ lib.optionals hasFeedback [
            "FORGE_FEEDBACK_REPOSITORIES=${lib.concatStringsSep "," (lib.attrNames feedbackRepositories)}"
            "FORGE_QUIET_PERIOD_SECONDS=${toString (timeSpanSeconds cfg.feedback.quietPeriod)}"
          ]
          ++ lib.optional (conflictRepositories != { }) "FORGE_CONFLICT_REPOSITORIES=${lib.concatStringsSep "," (lib.attrNames conflictRepositories)}"
          ++ lib.optional cfg.pullDeploy.enable "FORGE_PULL_DEPLOY_STATUS_FILE=${cfg.pullDeploy.statusFile}";
          ExecStart = "${cfg.package}/bin/forge-frontend";
          Restart = "on-failure";

          RuntimeDirectory = "forge-frontend";
          RuntimeDirectoryMode = "0700";
          PrivateNetwork = true;
          RestrictAddressFamilies = [ "AF_UNIX" ];
          IPAddressDeny = "any";
        }
        // hardening
        // {
          ReadOnlyPaths = [ "${cfg.stateDir}/transcripts" ];
          InaccessiblePaths = hardening.InaccessiblePaths ++ [
            "${cfg.stateDir}/work"
            "${cfg.stateDir}/agent"
          ];
        };
      };
    })

    (lib.mkIf (hasDashboard && config.services.tailscale.enable) {
      systemd.services.forge-frontend-tailnet = {
        description = "Serve the Forge dashboard over HTTPS on the tailnet";
        wantedBy = [ "multi-user.target" ];
        after = [
          "tailscaled-autoconnect.service"
          "forge-frontend.service"
        ];
        wants = [
          "tailscaled-autoconnect.service"
          "forge-frontend.service"
        ];
        serviceConfig = {
          Type = "exec";
          ExecStart = "${lib.getExe config.services.tailscale.package} serve --https=443 unix:/run/forge-frontend/dashboard.sock";
          Restart = "always";
          RestartSec = "5s";
          CapabilityBoundingSet = "";
          RestrictAddressFamilies = [ "AF_UNIX" ];
          IPAddressDeny = "any";
        }
        // removeAttrs hardening [ "ReadWritePaths" ];
      };
    })
  ];
}
