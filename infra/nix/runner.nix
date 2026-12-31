{
  lib,
  bubblewrap,
  buildNpmPackage,
  claude-code,
  coreutils,
  curl,
  git,
  makeWrapper,
  nodejs,
  pi-coding-agent,
  pkgsStatic,
  stdenv,
}:
let
  triggers = import ./triggers.nix;
  subagentExtension = "lib/forge-runtime/packages/pi-subagent/src";
  modelDefaultReasoningExtension = "lib/forge-runtime/packages/pi-model-default-reasoning/src";
  requestRecordExtension = "lib/forge-runtime/packages/pi-request-record/src";
  commandBroker = pkgsStatic.callPackage ./command-broker.nix { };
  sandboxFlags = lib.optionalString stdenv.hostPlatform.isLinux "--set FORGE_BWRAP ${lib.getExe bubblewrap} --set FORGE_BROKER ${commandBroker}/bin/forge-broker --set FORGE_BROKER_CLIENT ${commandBroker}/bin/forge-shell --set FORGE_BROKER_BASH ${commandBroker}/libexec/forge-bash/bash --set FORGE_BROKER_GIT_SHIM_DIR ${commandBroker}/libexec/forge-git";
  piPackage = "${pi-coding-agent}/lib/node_modules/pi-monorepo";
in
buildNpmPackage {
  pname = "forge-runner";
  version = "0.0.0";

  src = lib.fileset.toSource {
    root = ../..;
    fileset = lib.fileset.unions [
      ../../runtime
      ../../docs/assets/logo.svg
    ];
  };
  sourceRoot = "source/runtime";

  npmDepsHash = import ./runtime-npm-deps-hash.nix;

  outputs = [
    "out"
    "browserTests"
  ];

  nativeBuildInputs = [ makeWrapper ];
  nativeCheckInputs = [
    coreutils
    curl
    git
  ];

  doCheck = true;
  checkPhase = ''
    runHook preCheck
    npm run typecheck
    FORGE_PI_PACKAGE=${piPackage} FORGE_CLAUDE_CODE=${lib.getExe claude-code} node --test 'packages/*/test/**/*.test.ts'
    runHook postCheck
  '';

  installPhase = ''
    runHook preInstall
    mkdir -p "$browserTests"
    cp -r package.json package-lock.json packages node_modules "$browserTests/"
    npm prune --omit=dev --offline --no-audit --no-fund
    mkdir -p "$out/lib/forge-runtime"
    cp -r package.json package-lock.json packages node_modules "$out/lib/forge-runtime/"
    makeWrapper ${nodejs}/bin/node "$out/bin/forge-run" \
      --add-flags "$out/lib/forge-runtime/packages/runner/src/main.ts" \
      --set FORGE_PI_SUBAGENT_EXTENSION "$out/${subagentExtension}" \
      --set FORGE_PI_MODEL_DEFAULT_REASONING_EXTENSION "$out/${modelDefaultReasoningExtension}" \
      --set FORGE_PI_REQUEST_RECORD_EXTENSION "$out/${requestRecordExtension}" \
      ${sandboxFlags}
    ${lib.concatMapStrings (trigger: ''
      makeWrapper ${nodejs}/bin/node "$out/bin/${trigger.name}" \
        --add-flags "$out/lib/forge-runtime/packages/runner/src/${lib.removePrefix "forge-" trigger.name}-main.ts" \
        --set FORGE_PI_SUBAGENT_EXTENSION "$out/${subagentExtension}" \
        --set FORGE_PI_MODEL_DEFAULT_REASONING_EXTENSION "$out/${modelDefaultReasoningExtension}" \
        --set FORGE_PI_REQUEST_RECORD_EXTENSION "$out/${requestRecordExtension}" \
        ${sandboxFlags} \
        --set FORGE_PI_PACKAGE "${piPackage}" \
        --set FORGE_NIX_SYSTEM "${stdenv.hostPlatform.system}"
    '') (lib.attrValues triggers)}
    makeWrapper ${nodejs}/bin/node "$out/bin/forge-diagnose-run" \
      --add-flags "$out/lib/forge-runtime/packages/runner/src/diagnose-main.ts" \
      --set FORGE_PI_SUBAGENT_EXTENSION "$out/${subagentExtension}" \
      --set FORGE_PI_MODEL_DEFAULT_REASONING_EXTENSION "$out/${modelDefaultReasoningExtension}" \
      --set FORGE_PI_REQUEST_RECORD_EXTENSION "$out/${requestRecordExtension}" \
      ${sandboxFlags} \
      --set FORGE_PI_PACKAGE "${piPackage}"
    makeWrapper ${nodejs}/bin/node "$out/bin/forge-dispatch-pass" \
      --add-flags "$out/lib/forge-runtime/packages/runner/src/pass-main.ts"
    makeWrapper ${nodejs}/bin/node "$out/bin/forge-billing" \
      --add-flags "$out/lib/forge-runtime/packages/runner/src/billing-main.ts"
    makeWrapper ${nodejs}/bin/node "$out/bin/forge-grading" \
      --add-flags "$out/lib/forge-runtime/packages/runner/src/grading-main.ts"
    makeWrapper ${nodejs}/bin/node "$out/bin/forge-auto-merge" \
      --add-flags "$out/lib/forge-runtime/packages/runner/src/auto-merge-main.ts"
    makeWrapper ${nodejs}/bin/node "$out/bin/forge-pr-size" \
      --add-flags "$out/lib/forge-runtime/packages/runner/src/pr-size-main.ts"
    makeWrapper ${nodejs}/bin/node "$out/bin/forge-clean-up" \
      --add-flags "$out/lib/forge-runtime/packages/runner/src/clean-up-main.ts"
    makeWrapper ${nodejs}/bin/node "$out/bin/forge-box-sample" \
      --add-flags "$out/lib/forge-runtime/packages/runner/src/box-sample-main.ts"
    makeWrapper ${nodejs}/bin/node "$out/bin/forge-migrate" \
      --add-flags "$out/lib/forge-runtime/packages/runner/src/migrate-main.ts"
    makeWrapper ${nodejs}/bin/node "$out/bin/forge-frontier" \
      --add-flags "$out/lib/forge-runtime/packages/frontier/src/main.ts"
    makeWrapper ${nodejs}/bin/node "$out/bin/forge-frontend" \
      --add-flags "$out/lib/forge-runtime/packages/frontend/src/main.ts"
    runHook postInstall
  '';

  passthru = {
    inherit
      subagentExtension
      modelDefaultReasoningExtension
      requestRecordExtension
      piPackage
      ;
    claudeCode = lib.getExe claude-code;
  };

  meta = {
    description = "Forge runtime: runs one worker headlessly (forge-run), dispatches one ticket of a managed repository into a fresh clone (forge-dispatch), revises one pull request of a managed repository on its own branch (forge-revise), resolves merge conflicts on one pull request of a managed repository by merging its default branch in (forge-resolve-conflicts), diagnoses one failed workload with the diagnosis worker (forge-diagnose-run, behind the box's forge-diagnose command), starts dispatches, revisions and conflict resolutions up to the concurrency limit, and diagnoses outside it (forge-dispatch-pass), settles runs' billed cost from OpenRouter (forge-billing), grades the risk of settled forge pull requests with Jev (forge-grading), approves and merges settled trivial and low risk forge pull requests as the Reviewer App (forge-auto-merge), measures the reviewable size of closed forge ticket pull requests (forge-pr-size), deletes the run directories of landed work and those that ended over 14 days ago, and the oldest ended ones when disk storage is low (forge-clean-up), records the memory workloads and Nix builds use (forge-box-sample), migrates the store's schema (forge-migrate), syncs the managed repositories' frontier (forge-frontier), and serves the read-only dashboard (forge-frontend).";
    mainProgram = "forge-run";
    platforms = nodejs.meta.platforms;
  };
}
