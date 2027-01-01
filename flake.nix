{
  inputs = {
    nixpkgs.url = "github:NixOS/nixpkgs/nixos-26.11";

    disko.url = "github:nix-community/disko";
    disko.inputs.nixpkgs.follows = "nixpkgs";

    nixos-anywhere.url = "github:nix-community/nixos-anywhere";
    nixos-anywhere.inputs.nixpkgs.follows = "nixpkgs";

    sops-nix.url = "github:Mic92/sops-nix";
    sops-nix.inputs.nixpkgs.follows = "nixpkgs";

    home-manager.url = "github:nix-community/home-manager/release-26.11";
    home-manager.inputs.nixpkgs.follows = "nixpkgs";
  };

  outputs =
    {
      self,
      nixpkgs,
      disko,
      nixos-anywhere,
      sops-nix,
      home-manager,
    }:
    let
      lib = nixpkgs.lib;

      devSystems = [
        "x86_64-linux"
        "aarch64-linux"
        "aarch64-darwin"
      ];
      forAllSystems = f: lib.genAttrs devSystems (system: f system);

      loadConfig = import ./infra/lib/load-config.nix;

      forgeGitSha = self.rev or self.dirtyRev or null;

      runnerOverlay = final: prev: {
        pi-coding-agent = final.callPackage ./infra/nix/pi-coding-agent.nix { };
        claude-code = final.callPackage ./infra/nix/claude-code.nix { claude-code = prev.claude-code; };
        forge-runner = final.callPackage ./infra/nix/runner.nix { };
      };

      unfreeAllowed = pkg: lib.getName pkg == "claude-code";

      mkHost =
        {
          configFile,
          secretsFile,
          modules ? [ ],
        }:
        let
          cfg = loadConfig configFile;
        in
        lib.nixosSystem {
          system = cfg.arch;
          modules = [
            disko.nixosModules.disko
            sops-nix.nixosModules.sops
            ./infra/nixos/configuration.nix
            ./infra/nixos/disko.nix
            ./infra/nixos/runtime.nix
            { nixpkgs.overlays = [ runnerOverlay ]; }
            { nixpkgs.config.allowUnfreePredicate = unfreeAllowed; }
            { _module.args.forgeConfig = cfg; }
            { forge.runtime.gitSha = forgeGitSha; }
            { forge.runtime.secretsFile = secretsFile; }
          ]
          ++ modules;
        };
      operatorToolchain =
        system:
        let
          pkgs = nixpkgs.legacyPackages.${system};
        in
        [
          pkgs.opentofu
          pkgs.jq
          pkgs.curl
          pkgs.just
          nixos-anywhere.packages.${system}.default
          pkgs.nixos-rebuild-ng
          pkgs.sops
          pkgs.age
          pkgs.ssh-to-age
        ];
      operatorSkills =
        system:
        nixpkgs.legacyPackages.${system}.runCommand "forge-operator-skills" { } ''
          mkdir -p $out
          cp -R ${./skills/operator}/. $out/
        '';
      operatorShell =
        system:
        let
          pkgs = nixpkgs.legacyPackages.${system};
        in
        pkgs.mkShell {
          packages = operatorToolchain system;
          shellHook = ''
            forge_root="$(git rev-parse --show-toplevel 2>/dev/null || true)"
            forge_exclude="$(git rev-parse --git-path info/exclude 2>/dev/null || true)"
            if [ -n "$forge_exclude" ]; then
              mkdir -p "$(dirname "$forge_exclude")"
            fi
            for forge_skill in ${operatorSkills system}/*/; do
              forge_name="$(basename "$forge_skill")"
              for forge_dir in .agents/skills .claude/skills; do
                forge_base="''${forge_root:-$PWD}"
                if [ -L "$forge_base/''${forge_dir%%/*}" ] || [ -L "$forge_base/$forge_dir" ]; then
                  continue
                fi
                forge_link="$forge_base/$forge_dir/$forge_name"
                if [ -e "$forge_link" ] && [ ! -L "$forge_link" ]; then
                  continue
                fi
                mkdir -p "$forge_base/$forge_dir"
                ln -sfn "''${forge_skill%/}" "$forge_link"
                if [ -n "$forge_root" ] && ! grep -qxF "/$forge_dir/$forge_name" "$forge_exclude" 2>/dev/null; then
                  echo "/$forge_dir/$forge_name" >>"$forge_exclude"
                fi
              done
            done
            unset forge_root forge_exclude forge_skill forge_name forge_dir forge_base forge_link
          '';
        };
    in
    {
      lib = {
        inherit
          mkHost
          loadConfig
          operatorToolchain
          operatorShell
          ;
      };

      homeManagerModules.default = import ./infra/nix/home-manager-module.nix {
        forgePackages = self.packages;
      };

      templates = {
        default = self.templates.operator;
        operator = {
          path = ./templates/operator;
          description = "Scaffold a forge operator repository: real host, committed config, and the divergence guard.";
        };
      };

      packages = forAllSystems (
        system:
        let
          pkgs = nixpkgs.legacyPackages.${system};
          unfreePkgs = import nixpkgs {
            inherit system;
            config.allowUnfreePredicate = unfreeAllowed;
          };
        in
        {
          pi-coding-agent = pkgs.callPackage ./infra/nix/pi-coding-agent.nix { };
          claude-code = unfreePkgs.callPackage ./infra/nix/claude-code.nix { };
          forge-runner = pkgs.callPackage ./infra/nix/runner.nix {
            inherit (self.packages.${system}) pi-coding-agent claude-code;
          };
          forge-mcp = pkgs.callPackage ./infra/nix/forge-mcp.nix { };
        }
      );

      apps = forAllSystems (system: {
        run = {
          type = "app";
          program = "${self.packages.${system}.forge-runner}/bin/forge-run";
          meta = {
            description = "Run one declared worker headlessly and record the run: forge#run -- <worker>.";
          };
        };
      });

      devShells = forAllSystems (
        system:
        let
          pkgs = nixpkgs.legacyPackages.${system};
        in
        {
          default = pkgs.mkShell {
            packages = operatorToolchain system ++ [ pkgs.nodejs ];
            FORGE_PI_PACKAGE = self.packages.${system}.forge-runner.piPackage;
            FORGE_CLAUDE_CODE = self.packages.${system}.forge-runner.claudeCode;
            PLAYWRIGHT_BROWSERS_PATH = pkgs.callPackage ./infra/nix/playwright-browsers.nix { };
            PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD = "1";
            PLAYWRIGHT_SKIP_VALIDATE_HOST_REQUIREMENTS = "1";
          };
        }
      );

      checks = forAllSystems (
        system:
        let
          pkgs = nixpkgs.legacyPackages.${system};
          exampleConfigFile = ./infra/config.example.json;
          exampleSecretsFile = ./tests/fixtures/runtime-secrets.yaml;
          exampleCfg = loadConfig exampleConfigFile;
          nixos = mkHost {
            configFile = exampleConfigFile;
            secretsFile = exampleSecretsFile;
          };
          actualHostName = nixos.config.networking.hostName;
          actualKeys = nixos.config.users.users.${exampleCfg.adminUser}.openssh.authorizedKeys.keys;
          hostNameMatches = lib.asserts.assertMsg (
            actualHostName == exampleCfg.hostname
          ) "NixOS hostName '${actualHostName}' does not match example hostname '${exampleCfg.hostname}'";
          keysMatch = lib.asserts.assertMsg (
            actualKeys == exampleCfg.sshPublicKeys
          ) "NixOS authorized keys for '${exampleCfg.adminUser}' do not match the example sshPublicKeys";
          rootLoginDisabled = lib.asserts.assertMsg (
            nixos.config.services.openssh.settings.PermitRootLogin == "no"
          ) "root SSH login must be disabled (PermitRootLogin = no)";
          rootHasNoKeys = lib.asserts.assertMsg (
            nixos.config.users.users.root.openssh.authorizedKeys.keys == [ ]
          ) "root must have no authorized SSH keys";
          instantiates = builtins.seq nixos.config.system.build.toplevel.drvPath true;
          boxIdentityIsHostKey = lib.asserts.assertMsg (
            nixos.config.services.openssh.hostKeys == [
              {
                path = "/etc/ssh/ssh_host_ed25519_key";
                type = "ed25519";
              }
            ]
            && nixos.config.sops.age.sshKeyPaths == [ "/etc/ssh/ssh_host_ed25519_key" ]
            && nixos.config.sops.gnupg.sshKeyPaths == [ ]
          ) "the box's only host key must be ed25519, and sops must derive its age identity from it";

          runtimeModuleComposed = lib.asserts.assertMsg (
            nixos.config.forge.runtime.stateDir == "/var/lib/forge"
            && nixos.config.forge.runtime.user == "forge-runtime"
          ) "the forge.runtime module must be composed into every host with its state dir and service user";
          runtimeUserDefined = lib.asserts.assertMsg (
            (nixos.config.users.users ? forge-runtime) && nixos.config.users.users.forge-runtime.isSystemUser
          ) "a dedicated forge-runtime system user must be defined";
          stateDirProvisioned = lib.asserts.assertMsg (lib.any
            (rule: lib.hasInfix "/var/lib/forge" rule && lib.hasInfix "forge-runtime" rule)
            nixos.config.systemd.tmpfiles.rules
          ) "/var/lib/forge must be provisioned as a forge-runtime-owned state directory";
          definedByRuntimeModule =
            option:
            lib.any (
              definition: lib.hasSuffix "/infra/nixos/runtime.nix" (toString definition.file)
            ) option.definitionsWithLocations;
          sandboxSupported =
            lib.asserts.assertMsg
              (
                nixos.config.security.allowUserNamespaces
                && definedByRuntimeModule nixos.options.security.allowUserNamespaces
              )
              "the forge.runtime module must allow user namespaces explicitly: every workload's harness runs in a bubblewrap sandbox that needs them";
          runtimeHomeEmpty =
            lib.asserts.assertMsg (nixos.config.users.users.forge-runtime.home == "/var/empty")
              "the forge-runtime user's home must be /var/empty, so none of forge's processes read dotfiles from the state directory";
          nixSettings = nixos.config.nix.settings;
          flakesEnabled =
            lib.asserts.assertMsg
              (lib.all (feature: lib.elem feature (nixSettings.experimental-features or [ ])) [
                "nix-command"
                "flakes"
              ])
              "the forge.runtime module must enable nix-command and flakes box-wide, so a workload can run nix run and nix print-dev-env";
          systemFeaturesOf = host: host.config.nix.settings.system-features;
          boxDoesNotClaimKvm =
            lib.asserts.assertMsg
              (
                lib.all (feature: lib.elem feature (systemFeaturesOf nixos)) [
                  "nixos-test"
                  "benchmark"
                  "big-parallel"
                ]
                && !(lib.elem "kvm" (systemFeaturesOf nixos))
              )
              "the forge.runtime module must not advertise the kvm nix system feature, which the box lacks, so a VM-test build is refused at once instead of crawling under emulation, and must keep nixos-test, benchmark and big-parallel";
          featuresWith =
            definition:
            systemFeaturesOf (mkHost {
              configFile = exampleConfigFile;
              secretsFile = exampleSecretsFile;
              modules = [ { nix.settings.system-features = definition; } ];
            });
          operatorCanAddKvmBack =
            lib.asserts.assertMsg
              (
                featuresWith [
                  "kvm"
                  "nixos-test"
                ] == [
                  "kvm"
                  "nixos-test"
                ]
                && featuresWith (lib.mkAfter [ "kvm" ]) == [ "kvm" ]
                && featuresWith (lib.mkForce [ "kvm" ]) == [ "kvm" ]
              )
              "a host that sets nix.settings.system-features, as a plain list, with mkAfter or with mkForce, must get exactly its own list, so an operator whose host has KVM can add kvm back";
          storeCollectedDaily =
            lib.asserts.assertMsg
              (
                nixos.config.nix.gc.automatic
                && nixos.config.nix.gc.dates == [ "daily" ]
                && nixos.config.nix.gc.options == "--delete-older-than 14d"
              )
              "the nix store must be garbage collected daily, deleting only generations older than 14 days";
          hostPi = nixos.pkgs.pi-coding-agent;
          hostPiIsForgePi =
            lib.asserts.assertMsg
              (
                lib.elem ./infra/nix/pi-read-only-agent-dir.patch (hostPi.patches or [ ])
                && lib.elem ./infra/nix/pi-compaction-generations.patch (hostPi.patches or [ ])
                && lib.elem ./infra/nix/pi-cache-warm-generations.patch (hostPi.patches or [ ])
                && nixos.pkgs.forge-runner.piPackage == "${hostPi}/lib/node_modules/pi-monorepo"
              )
              "a host's pkgs.pi-coding-agent, which operators install as the pi harness, must be the pi forge pins and patches to read credentials without writing its agent dir (ADR-0040) and to report the response id of compaction and cache-warm calls (ADR-0052), and the runner must load skills from that same pi";
          rawConfig = file: builtins.fromJSON (builtins.readFile file);
          rawExampleConfig = rawConfig exampleConfigFile;
          loads = file: (builtins.tryEval (builtins.deepSeq (loadConfig file) true)).success;
          boxIsUtc = lib.asserts.assertMsg (
            nixos.config.time.timeZone == "UTC" && !(exampleCfg ? timezone)
          ) "the box must be fixed to UTC, with no timezone in the loaded config";
          oldTimezoneRejected = lib.asserts.assertMsg (
            loads exampleConfigFile
            && !(loads ./tests/fixtures/config-timezone-utc.json)
            && !(loads ./tests/fixtures/config-timezone-johannesburg.json)
            && lib.hasInfix "forge.runtime.dashboard.timeZone" (builtins.readFile ./infra/lib/load-config.nix)
          ) "a config.json that sets timezone, to any value, must fail to load, with a message pointing at forge.runtime.dashboard.timeZone";
          exampleConfigsOmitTimezone = lib.asserts.assertMsg (
            !(rawExampleConfig ? timezone)
            && !((rawConfig ./templates/operator/config.example.json) ? timezone)
            && loads ./templates/operator/config.example.json
          ) "neither example config may set timezone, and both must load";
          nixInToolset = lib.asserts.assertMsg (lib.elem nixos.config.nix.package nixos.config.forge.runtime.toolset) "the base workload toolset must carry the box's nix, so a workload can use nix through the daemon";
          trustingHost =
            module:
            mkHost {
              configFile = exampleConfigFile;
              secretsFile = exampleSecretsFile;
              modules = [ module ];
            };
          trusting = trustedUsers: { nix.settings.trusted-users = trustedUsers; };
          trustedRuntimeFails =
            module:
            let
              host = trustingHost module;
            in
            !(evaluates host)
            && lib.any (lib.hasInfix "must never be a trusted nix user") (failedAssertions host);
          runtimeNeverTrusted =
            lib.asserts.assertMsg
              (
                lib.all trustedRuntimeFails [
                  (trusting [ "forge-runtime" ])
                  (trusting [ "@forge-runtime" ])
                  (trusting [ "*" ])
                  (trusting [ "@wheel" ] // { users.users.forge-runtime.extraGroups = [ "wheel" ]; })
                  { nix.settings.extra-trusted-users = [ "forge-runtime" ]; }
                  (trusting [ "root  forge-runtime" ])
                  { nix.settings.extra-trusted-users = "root @forge-runtime"; }
                  { nix.extraOptions = "trusted-users = root forge-runtime"; }
                  { nix.extraOptions = "extra-trusted-users = @forge-runtime"; }
                ]
                && evaluates (trustingHost (trusting [ "@wheel" ]))
                && evaluates (trustingHost {
                  nix.settings.extra-trusted-users = [ "@wheel" ];
                })
              )
              "a host that makes forge-runtime a trusted nix user in trusted-users or extra-trusted-users, by name, by any of its groups or through a wildcard, or that sets either in nix.extraOptions, must fail evaluation: one workload could otherwise plant a tool for a later one through the store";
          runtimeInert = lib.asserts.assertMsg (
            !(lib.any (name: lib.hasInfix "forge" name) (lib.attrNames nixos.config.systemd.services))
          ) "forge.runtime must stay inert when no workers are declared: no runner unit appears";

          workerHost = mkHost {
            configFile = exampleConfigFile;
            secretsFile = exampleSecretsFile;
            modules = [
              {
                forge.runtime.harnesses.pi.command = "/run/current-system/sw/bin/pi";
                forge.runtime.workers.refiner = {
                  harness = "pi";
                  model = "anthropic/claude-opus-4";
                  prompt = "refine the spec";
                  reasoningEffort = "max";
                };
                forge.runtime.workers.builder = {
                  harness = "pi";
                  model = "anthropic/claude-sonnet-4";
                  prompt = "build the thing";
                };
              }
            ];
          };
          runnerUnit = workerHost.config.systemd.services."forge-runner@";
          runnerSettings = workerHost.config.forge.runtime.settings;

          runnerUnitDeclared = lib.asserts.assertMsg (
            workerHost.config.systemd.services ? "forge-runner@"
          ) "declaring a worker must define the forge-runner@ oneshot template";
          runnerInvokesWorker = lib.asserts.assertMsg (
            runnerUnit.serviceConfig.Type == "oneshot"
            && lib.hasInfix "forge-run" runnerUnit.serviceConfig.ExecStart
            && lib.hasInfix "%i" runnerUnit.serviceConfig.ExecStart
            && runnerUnit.serviceConfig.User == "forge-runtime"
          ) "the runner unit must be a per-worker oneshot invoking forge-run as the forge-runtime user";
          isUnitSandboxed =
            unit:
            unit.serviceConfig.NoNewPrivileges == true
            && unit.serviceConfig.ProtectSystem == "strict"
            && unit.serviceConfig.ProtectHome == true
            && unit.serviceConfig.PrivateTmp == true
            && unit.serviceConfig.RestrictSUIDSGID == true
            && unit.serviceConfig.ProtectControlGroups == true;
          isUnitHardened =
            unit:
            isUnitSandboxed unit
            && unit.serviceConfig.ReadWritePaths == [ "/var/lib/forge" ]
            && !(unit.serviceConfig ? ReadOnlyPaths)
            &&
              (unit.serviceConfig.InaccessiblePaths or [ ]) == [
                "/run/secrets"
                "/run/secrets.d"
              ];
          isHardened = unit: isUnitHardened unit && unit.serviceConfig.ProtectKernelTunables == true;
          isWorkloadHardened = unit: isUnitHardened unit && unit.serviceConfig.ProtectKernelTunables == false;
          runnerSandboxed = lib.asserts.assertMsg (isWorkloadHardened runnerUnit) "the runner unit must be sandboxed: no new privileges, protected system and home, private tmp, writable only under the state directory, and blind to every secrets generation, which reaches it only through what systemd reads outside its namespace. Its kernel tunables stay unprotected, because bubblewrap must mount a fresh /proc for a workload's sandbox, which their read-only overmounts in /proc forbid, and must write /proc/sys/user/max_user_namespaces to refuse nested user namespaces (ADR-0030)";
          runnerEnvTemplate = workerHost.config.sops.templates."forge-runner.env";
          runnerKeyFromSops =
            lib.asserts.assertMsg
              (
                runnerUnit.serviceConfig.EnvironmentFile == runnerEnvTemplate.path
                && lib.hasPrefix "/run/secrets/" runnerEnvTemplate.path
                && runnerEnvTemplate.owner == "forge-runtime"
                && runnerEnvTemplate.mode == "0400"
              )
              "the runner's EnvironmentFile must be a sops template under /run/secrets, readable only by forge-runtime";
          workerHostInstantiates = builtins.seq workerHost.config.system.build.toplevel.drvPath true;
          relativeHarnessCommandFails =
            lib.asserts.assertMsg
              (
                !(evaluates (mkHost {
                  configFile = exampleConfigFile;
                  secretsFile = exampleSecretsFile;
                  modules = [
                    {
                      forge.runtime.harnesses.pi.command = "pi";
                      forge.runtime.workers.builder = {
                        harness = "pi";
                        model = "anthropic/claude-sonnet-4";
                        prompt = "build the thing";
                      };
                    }
                  ];
                }))
              )
              "a harness command that is not an absolute path must fail evaluation: the workload sandbox can only run a command resolved to its real path";
          reasoningEffortType =
            (workerHost.options.forge.runtime.workers.type.getSubOptions [ ]).reasoningEffort.type;
          invalidEffortFails =
            lib.asserts.assertMsg
              (
                !(evaluates (mkHost {
                  configFile = exampleConfigFile;
                  secretsFile = exampleSecretsFile;
                  modules = [
                    {
                      forge.runtime.harnesses.pi.command = "/run/current-system/sw/bin/pi";
                      forge.runtime.workers.builder = {
                        harness = "pi";
                        model = "anthropic/claude-sonnet-4";
                        prompt = "build the thing";
                        reasoningEffort = "hgih";
                      };
                    }
                  ];
                }))
                && lib.all (level: lib.hasInfix ''"${level}"'' reasoningEffortType.description) [
                  "off"
                  "minimal"
                  "low"
                  "medium"
                  "high"
                  "xhigh"
                  "max"
                ]
              )
              "a worker whose reasoning effort is outside off, minimal, low, medium, high, xhigh and max must fail evaluation with an error naming those levels, instead of pi warning and running at medium";
          harnessWorker =
            {
              harness,
              provider ? null,
              reasoningEffort ? null,
            }:
            mkHost {
              configFile = exampleConfigFile;
              secretsFile = exampleSecretsFile;
              modules = [
                {
                  forge.runtime.harnesses.${harness}.command = "/run/current-system/sw/bin/${harness}";
                  forge.runtime.workers.builder = {
                    inherit harness;
                    model = "claude-opus-4-5";
                    prompt = "build the thing";
                  }
                  // lib.optionalAttrs (provider != null) { inherit provider; }
                  // lib.optionalAttrs (reasoningEffort != null) { inherit reasoningEffort; };
                }
              ];
            };
          claudeCodeHost = harnessWorker { harness = "claude-code"; };
          claudeCodeDeclaredAlongsidePi = lib.asserts.assertMsg (
            claudeCodeHost.config.forge.runtime.settings.workers.builder.provider == "anthropic"
            && claudeCodeHost.config.forge.runtime.settings.harnesses ? claude-code
            && (harnessWorker { harness = "claude-code"; reasoningEffort = "ultracode"; }).config.forge.runtime.settings.workers.builder.reasoningEffort == "ultracode"
            && (harnessWorker { harness = "pi"; reasoningEffort = "off"; }).config.forge.runtime.settings.workers.builder.reasoningEffort == "off"
          ) "a claude-code worker must default to the anthropic provider and reach the runner's config with claude-code's own reasoning efforts, alongside a pi worker with pi's";
          crossedPairsAndEffortsFail = lib.asserts.assertMsg (
            !(evaluates (harnessWorker { harness = "pi"; provider = "anthropic"; }))
            && !(evaluates (harnessWorker { harness = "claude-code"; provider = "openrouter"; }))
            && !(evaluates (harnessWorker { harness = "claude-code"; reasoningEffort = "off"; }))
            && !(evaluates (harnessWorker { harness = "pi"; reasoningEffort = "ultracode"; }))
          ) "a worker pairing pi with anthropic or claude-code with openrouter, or using an effort its harness does not take, must fail evaluation";
          providerDefaultsToOpenRouter = lib.asserts.assertMsg (
            runnerSettings.workers.refiner.provider == "openrouter"
            && runnerSettings.workers.builder.provider == "openrouter"
          ) "a worker with no provider must reach the runner's config on openrouter";
          providerType = (workerHost.options.forge.runtime.workers.type.getSubOptions [ ]).provider.type;
          unknownProviderFails =
            lib.asserts.assertMsg
              (
                !(evaluates (mkHost {
                  configFile = exampleConfigFile;
                  secretsFile = exampleSecretsFile;
                  modules = [
                    {
                      forge.runtime.harnesses.pi.command = "/run/current-system/sw/bin/pi";
                      forge.runtime.workers.builder = {
                        harness = "pi";
                        model = "anthropic/claude-sonnet-4";
                        prompt = "build the thing";
                        provider = "bedrock";
                      };
                    }
                  ];
                }))
                && lib.hasInfix ''"openrouter"'' providerType.description
              )
              "a worker whose provider is not openrouter must fail evaluation with an error naming the allowed providers";
          anthropicWorkerModule = {
            forge.runtime.harnesses.claude-code.command = "/run/current-system/sw/bin/claude";
            forge.runtime.workers.builder = {
              harness = "claude-code";
              model = "claude-opus-5-5";
              prompt = "build the thing";
            };
          };
          subscriptionHost = mkHost {
            configFile = exampleConfigFile;
            secretsFile = exampleSecretsFile;
            modules = [ anthropicWorkerModule ];
          };
          subscriptionRunnerEnvTemplate = subscriptionHost.config.sops.templates."forge-runner.env";
          subscriptionBillingEnvTemplate = subscriptionHost.config.sops.templates."forge-billing.env";
          anthropicTokenOnlyForSubscriptionWorkers = lib.asserts.assertMsg (
            !(workerHost.config.sops.secrets ? anthropic_oauth_token)
            && !(lib.hasInfix "ANTHROPIC" runnerEnvTemplate.content)
            && subscriptionHost.config.sops.secrets.anthropic_oauth_token.sopsFile == exampleSecretsFile
            && subscriptionRunnerEnvTemplate.content
            == "OPENROUTER_API_KEY=${subscriptionHost.config.sops.placeholder.openrouter_api_key}\nCLAUDE_CODE_OAUTH_TOKEN=${subscriptionHost.config.sops.placeholder.anthropic_oauth_token}\n"
            && subscriptionHost.config.systemd.services."forge-runner@".serviceConfig.EnvironmentFile
            == subscriptionRunnerEnvTemplate.path
          ) "a host with no anthropic worker must neither require anthropic_oauth_token nor hand the runner a token, and one with an anthropic worker must pass it to the runner from the runtime secrets file";
          billingNeverSeesAnthropicToken = lib.asserts.assertMsg (
            subscriptionBillingEnvTemplate.content
            == "OPENROUTER_API_KEY=${subscriptionHost.config.sops.placeholder.openrouter_api_key}\n"
            && subscriptionHost.config.systemd.services.forge-billing.serviceConfig.EnvironmentFile
            == subscriptionBillingEnvTemplate.path
          ) "the billing service must never receive the Anthropic token, even on a host with an anthropic worker";
          runnerKeyOnly = lib.asserts.assertMsg (
            runnerEnvTemplate.content
            == "OPENROUTER_API_KEY=${workerHost.config.sops.placeholder.openrouter_api_key}\n"
            && workerHost.config.sops.secrets.openrouter_api_key.sopsFile == exampleSecretsFile
          ) "the runner's EnvironmentFile must carry only OPENROUTER_API_KEY, from the runtime secrets file";
          noOpenRouterKeyFileOption = lib.asserts.assertMsg (
            !(workerHost.options.forge.runtime ? openRouterKeyFile)
          ) "the openRouterKeyFile option must be gone: the OpenRouter key comes only from sops";
          runnerEnvWired = lib.asserts.assertMsg (
            lib.any (e: lib.hasInfix "FORGE_RUNTIME_CONFIG=" e) runnerUnit.serviceConfig.Environment
            && lib.any (e: e == "FORGE_STATE_DIR=/var/lib/forge") runnerUnit.serviceConfig.Environment
          ) "the runner unit must point at the generated config and the state directory";
          runnerKnowsForgeGitSha = lib.asserts.assertMsg (
            forgeGitSha == null || lib.elem "FORGE_GIT_SHA=${forgeGitSha}" runnerUnit.serviceConfig.Environment
          ) "the runner unit must carry the forge git sha the host was built from, for the workload's fingerprint";
          runnerConfigReflectsWorker = lib.asserts.assertMsg (
            runnerSettings.workers.refiner.harness == "pi"
            && runnerSettings.workers.refiner.model == "anthropic/claude-opus-4"
            && runnerSettings.workers.refiner.reasoningEffort == "max"
            && runnerSettings.harnesses.pi.command == "/run/current-system/sw/bin/pi"
          ) "the generated runtime config must reflect the declared harness and worker";
          ghBeforeDevShell = lib.asserts.assertMsg (
            !(lib.any (package: package.name == "gh") workerHost.config.forge.runtime.toolset)
            && lib.any (
              e: lib.hasPrefix "FORGE_CREDENTIAL_TOOLS=/nix/store/" e && lib.hasSuffix "-forge-credential-tools/bin" e
            ) runnerUnit.serviceConfig.Environment
          ) "forge's gh, which reads the workload's GitHub token file, and forge-rerun-ci, which asks the runner to re-run a run, must come from the runner unit's credential tools directory and not from the workload toolset, so no devShell or toolset hides it and a dispatched agent can open pull requests";
          runnerDefaultEffortOmitted =
            lib.asserts.assertMsg (!(runnerSettings.workers.builder ? reasoningEffort))
              "a worker with no reasoning effort must omit it from the config so the harness runs at the provider default";
          transcriptsProvisioned = lib.asserts.assertMsg (lib.any
            (rule: lib.hasInfix "/var/lib/forge/transcripts" rule && lib.hasInfix "forge-runtime" rule)
            nixos.config.systemd.tmpfiles.rules
          ) "/var/lib/forge/transcripts must be provisioned for per-run transcripts";
          stateDirDescription = nixos.options.forge.runtime.stateDir.description;
          tmpfilesRuleFor =
            suffix: lib.findFirst (rule: lib.hasInfix "/var/lib/forge/${suffix} " rule) null nixos.config.systemd.tmpfiles.rules;
          tmpfilesAge = rule: builtins.elemAt (lib.splitString " " rule) 5;
          stateDirDescriptionMatchesRetention = lib.asserts.assertMsg (
            tmpfilesAge (tmpfilesRuleFor "work") == "-"
            && tmpfilesAge (tmpfilesRuleFor "agent") == "14d"
            && tmpfilesAge (tmpfilesRuleFor "transcripts") == "-"
            && lib.hasInfix "Only `forge-clean-up` deletes run directories" stateDirDescription
            && lib.hasInfix "Agent directories age out after 14 days" stateDirDescription
            && lib.hasInfix "transcripts" stateDirDescription
            && lib.hasInfix "are kept" stateDirDescription
          ) "the stateDir description must say only forge-clean-up deletes run directories, agent directories age out after 14 days and transcripts are kept, matching the tmpfiles rules";

          frontendUnit = workerHost.config.systemd.services.forge-frontend;
          dashboardSocket = "/run/forge-frontend/dashboard.sock";

          frontendDeclared = lib.asserts.assertMsg (
            (workerHost.config.systemd.services ? forge-frontend)
            && frontendUnit.wantedBy == [ "multi-user.target" ]
          ) "declaring a worker must define an always-on forge-frontend dashboard service";
          frontendRunsAsUser = lib.asserts.assertMsg (
            frontendUnit.serviceConfig.Type == "exec"
            && frontendUnit.serviceConfig.User == "forge-runtime"
            && frontendUnit.serviceConfig.Group == "forge-runtime"
            && lib.hasInfix "forge-frontend" frontendUnit.serviceConfig.ExecStart
          ) "the dashboard must run forge-frontend as the forge-runtime user";
          frontendSocketOnly = lib.asserts.assertMsg (
            lib.elem "FORGE_FRONTEND_SOCKET=${dashboardSocket}" frontendUnit.serviceConfig.Environment
            && !(lib.any (lib.hasPrefix "FORGE_FRONTEND_HOST=") frontendUnit.serviceConfig.Environment)
            && !(lib.any (lib.hasPrefix "FORGE_FRONTEND_PORT=") frontendUnit.serviceConfig.Environment)
            && frontendUnit.serviceConfig.RuntimeDirectory == "forge-frontend"
            && frontendUnit.serviceConfig.RuntimeDirectoryMode == "0700"
            && frontendUnit.serviceConfig.RestrictAddressFamilies == [ "AF_UNIX" ]
            && frontendUnit.serviceConfig.IPAddressDeny == "any"
            && !(frontendUnit.serviceConfig ? IPAddressAllow)
            && frontendUnit.serviceConfig.PrivateNetwork == true
          ) "the dashboard must serve only on its unix socket in a runtime directory, with no TCP listener and no network";
          frontendTimeZone = unit: lib.findFirst (lib.hasPrefix "FORGE_DASHBOARD_TIME_ZONE=") null unit.serviceConfig.Environment;
          badTimeZoneHost = mkHost {
            configFile = exampleConfigFile;
            secretsFile = exampleSecretsFile;
            modules = [
              {
                forge.runtime.harnesses.pi.command = "/run/current-system/sw/bin/pi";
                forge.runtime.workers.refiner = {
                  harness = "pi";
                  model = "anthropic/claude-opus-4";
                  prompt = "refine the spec";
                };
                forge.runtime.dashboard.timeZone = "Mars/Olympus";
              }
            ];
          };
          johannesburgHost = mkHost {
            configFile = exampleConfigFile;
            secretsFile = exampleSecretsFile;
            modules = [
              {
                forge.runtime.harnesses.pi.command = "/run/current-system/sw/bin/pi";
                forge.runtime.workers.refiner = {
                  harness = "pi";
                  model = "anthropic/claude-opus-4";
                  prompt = "refine the spec";
                };
                forge.runtime.dashboard.timeZone = "Africa/Johannesburg";
              }
            ];
          };
          dashboardTimeZone = lib.asserts.assertMsg (
            frontendTimeZone frontendUnit == "FORGE_DASHBOARD_TIME_ZONE=UTC"
            && frontendTimeZone johannesburgHost.config.systemd.services.forge-frontend
            == "FORGE_DASHBOARD_TIME_ZONE=Africa/Johannesburg"
            && evaluates johannesburgHost
          ) "the dashboard must default its display time zone to UTC and pass a configured IANA zone to the forge-frontend environment";
          dashboardTimeZoneValidated = lib.asserts.assertMsg (
            !(evaluates badTimeZoneHost)
            && lib.any (
              message:
              lib.hasInfix "forge.runtime.dashboard.timeZone" message && lib.hasInfix "Mars/Olympus" message
            ) (failedAssertions badTimeZoneHost)
          ) "a display time zone that is not an IANA zone in tzdata must fail evaluation with an assertion naming it";
          noDashboardPortOption = lib.asserts.assertMsg (
            !(workerHost.config.forge.runtime ? dashboardPort)
          ) "the dashboard has no port option: it listens on a unix socket";
          frontendReachesOnlyItsState =
            unit:
            unit.serviceConfig.ReadWritePaths == [ "/var/lib/forge" ]
            && unit.serviceConfig.ReadOnlyPaths == [ "/var/lib/forge/transcripts" ]
            &&
              unit.serviceConfig.InaccessiblePaths == [
                "/run/secrets"
                "/run/secrets.d"
                "/var/lib/forge/work"
                "/var/lib/forge/agent"
              ];
          frontendRunsAfterMigration =
            host:
            let
              unit = host.config.systemd.services.forge-frontend;
            in
            lib.elem "forge-migrate.service" unit.requires && lib.elem "forge-migrate.service" unit.after;
          migrateUnit = workerHost.config.systemd.services.forge-migrate;
          migrateRunsBeforeDashboard = lib.asserts.assertMsg (
            frontendRunsAfterMigration workerHost
            && frontendRunsAfterMigration repositoryHost
            && migrateUnit.wantedBy == [ "multi-user.target" ]
            && migrateUnit.serviceConfig.Type == "oneshot"
            && migrateUnit.serviceConfig.RemainAfterExit == true
            && migrateUnit.serviceConfig.User == "forge-runtime"
            && migrateUnit.serviceConfig.ExecStart == "${workerHost.config.forge.runtime.package}/bin/forge-migrate"
            && lib.elem workerHost.config.forge.runtime.package migrateUnit.restartTriggers
            && isHardened migrateUnit
          ) "the dashboard must require forge-migrate and start after it, and forge-migrate must be a hardened oneshot that stays active, runs as the forge-runtime user, and restarts when the forge package changes";
          frontendIsLockedDown =
            unit:
            isUnitSandboxed unit
            && unit.serviceConfig.ProtectKernelTunables == true
            && frontendReachesOnlyItsState unit
            && unit.serviceConfig.RestrictAddressFamilies == [ "AF_UNIX" ]
            && unit.serviceConfig.IPAddressDeny == "any"
            && !(unit.serviceConfig ? IPAddressAllow)
            && unit.serviceConfig.PrivateNetwork == true
            && unit.serviceConfig.RuntimeDirectory == "forge-frontend"
            && unit.serviceConfig.RuntimeDirectoryMode == "0700";
          frontendSandboxed = lib.asserts.assertMsg (frontendIsLockedDown frontendUnit) "the dashboard unit must be sandboxed like the runner, reach transcripts read-only, see neither the work nor the agent directory, and keep the rest of the state directory writable so forge.db's WAL files work (ADR-0083)";
          servesDashboardOnTailnet =
            host:
            let
              unit = host.config.systemd.services.forge-frontend-tailnet;
              tailscaleBin = lib.getExe host.config.services.tailscale.package;
            in
            (host.config.systemd.services ? forge-frontend-tailnet)
            && unit.wantedBy == [ "multi-user.target" ]
            && lib.all (dependency: lib.elem dependency unit.after && lib.elem dependency unit.wants) [
              "tailscaled-autoconnect.service"
              "forge-frontend.service"
            ]
            && unit.serviceConfig.ExecStart == "${tailscaleBin} serve --https=443 unix:${dashboardSocket}"
            && unit.serviceConfig.Restart == "always"
            && unit.serviceConfig.NoNewPrivileges == true
            && unit.serviceConfig.ProtectSystem == "strict"
            && unit.serviceConfig.ProtectHome == true
            && unit.serviceConfig.PrivateTmp == true
            && unit.serviceConfig.RestrictSUIDSGID == true
            && unit.serviceConfig.ProtectKernelTunables == true
            && unit.serviceConfig.ProtectControlGroups == true
            && unit.serviceConfig.CapabilityBoundingSet == ""
            && !(unit.serviceConfig ? ReadWritePaths)
            &&
              unit.serviceConfig.InaccessiblePaths == [
                "/run/secrets"
                "/run/secrets.d"
              ]
            && unit.serviceConfig.RestrictAddressFamilies == [ "AF_UNIX" ]
            && unit.serviceConfig.IPAddressDeny == "any";
          frontendOffTailnetWithoutTailscale =
            let
              host = mkHost {
                configFile = exampleConfigFile;
                secretsFile = exampleSecretsFile;
                modules = [
                  {
                    services.tailscale.enable = lib.mkForce false;
                    forge.runtime.repositories.forge.github = "rameezk/forge";
                  }
                ];
              };
            in
            lib.asserts.assertMsg (
              (host.config.systemd.services ? forge-frontend)
              && !(host.config.systemd.services ? forge-frontend-tailnet)
            ) "a host without tailscale must run the dashboard without a tailscale serve unit";
          frontendOnTailnet = lib.asserts.assertMsg (servesDashboardOnTailnet workerHost) "declaring a worker must serve the unix socket dashboard over HTTPS on the tailnet through a supervised tailscale serve unit, locked down to talking to tailscaled over its local socket with no capabilities, no writable paths and blind to the secrets";

          workerAndRepositoryHost = mkHost {
            configFile = exampleConfigFile;
            secretsFile = exampleSecretsFile;
            modules = [
              {
                forge.runtime.harnesses.pi.command = "/run/current-system/sw/bin/pi";
                forge.runtime.workers.builder = {
                  harness = "pi";
                  model = "anthropic/claude-sonnet-4";
                  prompt = "build the thing";
                };
                forge.runtime.repositories.forge.github = "rameezk/forge";
              }
            ];
          };

          repositoryHost = mkHost {
            configFile = exampleConfigFile;
            secretsFile = exampleSecretsFile;
            modules = [
              {
                forge.runtime.repositories.forge.github = "rameezk/forge";
                forge.runtime.frontier.pollInterval = "15min";
              }
            ];
          };
          frontierService = repositoryHost.config.systemd.services.forge-frontier-sync;
          frontierTimer = repositoryHost.config.systemd.timers.forge-frontier-sync;

          frontierDeclared = lib.asserts.assertMsg (
            (repositoryHost.config.systemd.services ? forge-frontier-sync)
            && (repositoryHost.config.systemd.timers ? forge-frontier-sync)
            && frontierTimer.wantedBy == [ "timers.target" ]
          ) "declaring a repository must define the forge-frontier-sync timer and service";
          frontierSyncs = lib.asserts.assertMsg (
            frontierService.serviceConfig.Type == "oneshot"
            &&
              frontierService.serviceConfig.ExecStart
              == "${repositoryHost.config.forge.runtime.package}/bin/forge-frontier sync"
            && frontierService.serviceConfig.User == "forge-runtime"
            && frontierService.serviceConfig.Group == "forge-runtime"
            && lib.elem "network-online.target" frontierService.after
            && lib.elem "network-online.target" frontierService.wants
            && !(frontierService.serviceConfig ? IPAddressDeny)
          ) "the sync service must run forge-frontier sync as the forge-runtime user with outbound network";
          frontierSandboxed = lib.asserts.assertMsg (isHardened frontierService) "the sync service must be sandboxed like the runner";
          appIdTemplate = repositoryHost.config.sops.templates."forge-github-app.env";
          appKeySecret = repositoryHost.config.sops.secrets.github_app_private_key;
          frontierAppFromSops =
            lib.asserts.assertMsg
              (
                frontierService.serviceConfig.EnvironmentFile == appIdTemplate.path
                && lib.hasPrefix "/run/secrets/" appIdTemplate.path
                && appIdTemplate.owner == "forge-runtime"
                && appIdTemplate.mode == "0400"
                &&
                  appIdTemplate.content
                  == "FORGE_GITHUB_APP_ID=${repositoryHost.config.sops.placeholder.github_app_id}\n"
                && repositoryHost.config.sops.secrets.github_app_id.sopsFile == exampleSecretsFile
                && appKeySecret.sopsFile == exampleSecretsFile
                && lib.hasPrefix "/run/secrets/" appKeySecret.path
                && appKeySecret.owner == "forge-runtime"
                && appKeySecret.mode == "0400"
                && frontierService.serviceConfig.LoadCredential == [ "github-app-private-key:${appKeySecret.path}" ]
                && lib.elem "FORGE_GITHUB_APP_PRIVATE_KEY_FILE=%d/github-app-private-key" frontierService.serviceConfig.Environment
                && !(workerHost.config.sops.secrets ? github_app_id)
                && !(workerHost.config.sops.secrets ? github_app_private_key)
              )
              "the sync service must load only FORGE_GITHUB_APP_ID as a required EnvironmentFile, from a sops template of the runtime secrets file's github_app_id under /run/secrets readable only by forge-runtime, read the App private key as data through its own credential, and a host without repositories must need neither secret";
          frontierCommandReadsSopsApp =
            let
              command = lib.findFirst (
                package: lib.getName package == "forge-frontier"
              ) null repositoryHost.config.environment.systemPackages;
            in
            lib.asserts.assertMsg (
              command != null
              && lib.hasInfix appIdTemplate.path command.text
              && lib.hasInfix appKeySecret.path command.text
            ) "the forge-frontier command must read the App id from its sops template and point at the App private key's sops secret";
          frontierEnvWired = lib.asserts.assertMsg (
            lib.any (e: lib.hasInfix "FORGE_RUNTIME_CONFIG=" e) frontierService.serviceConfig.Environment
            && lib.any (e: e == "FORGE_STATE_DIR=/var/lib/forge") frontierService.serviceConfig.Environment
          ) "the sync service must point at the generated config and the state directory";
          frontierPollsAtInterval = lib.asserts.assertMsg (
            frontierTimer.timerConfig.OnUnitInactiveSec == "15min"
            && !(frontierTimer.timerConfig ? OnUnitActiveSec)
            && frontierTimer.timerConfig.OnBootSec == "1min"
          ) "the frontier timer must count the configured interval from the end of the previous sync and keep its first sync one minute after boot";
          frontierPollIntervalHost =
            interval:
            secretsHost exampleSecretsFile {
              forge.runtime.repositories.forge.github = "rameezk/forge";
              forge.runtime.frontier.pollInterval = interval;
            };
          frontierPollIntervalValidated = lib.asserts.assertMsg (
            evaluates (frontierPollIntervalHost "2min")
            && evaluates (frontierPollIntervalHost "1h 30min")
            && !(evaluates (frontierPollIntervalHost "2 mins"))
            && !(evaluates (frontierPollIntervalHost "soon"))
          ) "frontier.pollInterval must be a systemd time span: a valid value must evaluate and a malformed one must fail evaluation";
          frontierDefaultInterval = lib.asserts.assertMsg (
            nixos.config.forge.runtime.frontier.pollInterval == "5min"
          ) "the frontier poll interval must default to 5min";
          frontierConfigReflectsRepositories = lib.asserts.assertMsg (
            repositoryHost.config.forge.runtime.settings.repositories == {
              forge.github = "rameezk/forge";
            }
          ) "the generated runtime config must include the declared repositories";
          noRepositoriesNoPoller = lib.asserts.assertMsg (
            !(workerHost.config.systemd.services ? forge-frontier-sync)
            && !(workerHost.config.systemd.timers ? forge-frontier-sync)
          ) "a host with no repositories must have neither the frontier timer nor the sync service";
          hasFrontierCommand =
            host:
            lib.any (package: lib.getName package == "forge-frontier") host.config.environment.systemPackages;
          frontierCommandInstalled =
            lib.asserts.assertMsg (hasFrontierCommand repositoryHost && !(hasFrontierCommand workerHost))
              "declaring a repository must put the forge-frontier command on the box's path, and a host without repositories must not";
          dashboardWithoutWorkers =
            lib.asserts.assertMsg
              (
                (repositoryHost.config.systemd.services ? forge-frontend)
                && frontendIsLockedDown repositoryHost.config.systemd.services.forge-frontend
                && servesDashboardOnTailnet repositoryHost
                && !(repositoryHost.config.systemd.services ? "forge-runner@")
              )
              "declaring repositories without workers must run the dashboard, locked down as before and served on the tailnet, and no runner";

          repositoryModule = {
            forge.runtime.repositories.forge.github = "rameezk/forge";
          };
          pullDeployModule = {
            forge.runtime.pullDeploy = {
              enable = true;
              repository = "operator-org/operator";
            };
          };
          dispatchModuleWith =
            {
              prompt ? "/work-on {url}",
              dispatch ? { },
            }:
            {
              forge.runtime.harnesses.pi.command = "/run/current-system/sw/bin/pi";
              forge.runtime.workers.builder = {
                harness = "pi";
                model = "anthropic/claude-sonnet-4";
                inherit prompt;
              };
              forge.runtime.repositories.forge = {
                github = "rameezk/forge";
                on.ticket = "builder";
              };
              forge.runtime.dispatch = dispatch;
            };
          dispatchModule = dispatchModuleWith { };
          secretsHost =
            secretsFile: module:
            mkHost {
              configFile = exampleConfigFile;
              inherit secretsFile;
              modules = [ module ];
            };
          dispatchHostWith = args: secretsHost exampleSecretsFile (dispatchModuleWith args);
          dispatchHost = secretsHost exampleSecretsFile dispatchModule;
          failedAssertions = host: map (a: a.message) (lib.filter (a: !a.assertion) host.config.assertions);
          evaluates = host: (builtins.tryEval host.config.system.build.toplevel.drvPath).success;

          dispatchConfigReflectsWorker = lib.asserts.assertMsg (
            dispatchHost.config.forge.runtime.settings.repositories == {
              forge = {
                github = "rameezk/forge";
                on.ticket = "builder";
              };
            }
            &&
              workerAndRepositoryHost.config.forge.runtime.settings.repositories == {
                forge.github = "rameezk/forge";
              }
          ) "the generated runtime config must carry a repository's worker only when it declares one";
          dispatchConfigReflectsDefaultLimit =
            lib.asserts.assertMsg
              (
                dispatchHost.config.forge.runtime.settings.dispatch == {
                  maxConcurrent = 1;
                  maxOpenPullRequests = 5;
                  order = "oldest";
                }
                && !(workerAndRepositoryHost.config.forge.runtime.settings ? dispatch)
              )
              "the generated runtime config must carry a concurrency limit of 1, a review limit of 5 and the oldest order by default on a host that dispatches, and no dispatch settings on one that does not";
          removedGitIdentityHost = secretsHost exampleSecretsFile {
            forge.runtime.dispatch.gitIdentity = {
              name = "Forge Operator";
              email = "operator@example.com";
            };
          };
          setGitIdentityFails = lib.asserts.assertMsg (
            !(evaluates removedGitIdentityHost)
            && lib.any (
              message:
              lib.hasInfix "forge.runtime.dispatch.gitIdentity was removed" message
              && lib.hasInfix "authored by the GitHub App" message
            ) (failedAssertions removedGitIdentityHost)
          ) "a config that sets dispatch.gitIdentity must fail evaluation, saying it was removed and commits are authored by the App";
          concurrentDispatchHost = dispatchHostWith {
            dispatch = {
              maxConcurrent = 3;
            };
          };
          dispatchConfigReflectsMaxConcurrent =
            lib.asserts.assertMsg
              (
                evaluates concurrentDispatchHost
                && concurrentDispatchHost.config.forge.runtime.settings.dispatch.maxConcurrent == 3
                && !(evaluates (dispatchHostWith {
                  dispatch = {
                    maxConcurrent = 0;
                  };
                }))
              )
              "a host built with mkHost { modules } that sets dispatch.maxConcurrent must carry it into the runtime config, and a limit below 1 must fail evaluation";
          unlimitedReviewHost = dispatchHostWith {
            dispatch = {
              maxOpenPullRequests = null;
            };
          };
          dispatchConfigReflectsReviewLimit =
            lib.asserts.assertMsg
              (
                evaluates unlimitedReviewHost
                && unlimitedReviewHost.config.forge.runtime.settings.dispatch.maxOpenPullRequests == null
                && (dispatchHostWith {
                  dispatch = {
                    maxOpenPullRequests = 2;
                  };
                }).config.forge.runtime.settings.dispatch.maxOpenPullRequests == 2
                && !(evaluates (dispatchHostWith {
                  dispatch = {
                    maxOpenPullRequests = 0;
                  };
                }))
              )
              "a host that sets dispatch.maxOpenPullRequests must carry it into the runtime config, null must turn the limit off, and a limit below 1 must fail evaluation";
          urgencyOrderHost = secretsHost exampleSecretsFile (
            lib.recursiveUpdate (dispatchModuleWith { }) {
              forge.runtime.dispatch.order = "urgency";
              forge.runtime.grading.model = "typesafe/jev-1.13";
              forge.runtime.repositories.forge.priority = 10;
            }
          );
          dispatchOrderOptions = lib.asserts.assertMsg (
            dispatchHost.config.forge.runtime.settings.dispatch.order == "oldest"
            && urgencyOrderHost.config.forge.runtime.settings.dispatch.order == "urgency"
            && urgencyOrderHost.config.forge.runtime.settings.repositories.forge.priority == 10
            && !(dispatchHost.config.forge.runtime.settings.repositories.forge ? priority)
            && lib.elem "FORGE_DISPATCH_ORDER=oldest" dispatchHost.config.systemd.services.forge-frontend.serviceConfig.Environment
            && lib.elem "FORGE_DISPATCH_ORDER=urgency" urgencyOrderHost.config.systemd.services.forge-frontend.serviceConfig.Environment
            && lib.elem "FORGE_REPOSITORY_PRIORITIES=forge=10" urgencyOrderHost.config.systemd.services.forge-frontend.serviceConfig.Environment
            && !(lib.any (lib.hasPrefix "FORGE_REPOSITORY_PRIORITIES=") dispatchHost.config.systemd.services.forge-frontend.serviceConfig.Environment)
          ) "dispatch.order must default to oldest and, with a repository priority, reach the runtime config and the dashboard, the priority only when it is not 0";
          dashboardCarriesRepositoriesFile = lib.asserts.assertMsg (
            lib.any (lib.hasPrefix "FORGE_REPOSITORIES_FILE=") dispatchHost.config.systemd.services.forge-frontend.serviceConfig.Environment
          ) "a host that declares repositories must hand the dashboard the file listing them with their ticket prompts, for its JSON repositories route";
          urgencyOrderNeedsGrading = lib.asserts.assertMsg (
            !(evaluates (dispatchHostWith { dispatch = { order = "urgency"; }; }))
            && lib.any (lib.hasInfix "grading.model") (failedAssertions (dispatchHostWith { dispatch = { order = "urgency"; }; }))
            && evaluates urgencyOrderHost
            && !(evaluates (dispatchHostWith { dispatch = { order = "newest"; }; }))
          ) "dispatch.order urgency must fail evaluation naming the grading model unless one is set, and only oldest and urgency are orders";
          dashboardCarriesMaxConcurrent =
            lib.asserts.assertMsg
              (
                lib.elem "FORGE_MAX_CONCURRENT=3" concurrentDispatchHost.config.systemd.services.forge-frontend.serviceConfig.Environment
                && lib.elem "FORGE_MAX_CONCURRENT=1" dispatchHost.config.systemd.services.forge-frontend.serviceConfig.Environment
              )
              "the dashboard must be configured with dispatch.maxConcurrent, and with 1 when it is unset";
          dashboardCarriesReviewLimit =
            lib.asserts.assertMsg
              (
                lib.elem "FORGE_MAX_OPEN_PULL_REQUESTS=5" dispatchHost.config.systemd.services.forge-frontend.serviceConfig.Environment
                && lib.elem "FORGE_MAX_OPEN_PULL_REQUESTS=null" unlimitedReviewHost.config.systemd.services.forge-frontend.serviceConfig.Environment
              )
              "the dashboard must be configured with dispatch.maxOpenPullRequests, with 5 when it is unset and null when the limit is off";
          passUnit = dispatchHost.config.systemd.services.forge-dispatch-pass;
          dispatchPassFollowsSync =
            lib.asserts.assertMsg
              (
                lib.elem "forge-dispatch-pass.service" dispatchHostSync.wants
                && lib.elem "forge-dispatch-pass.service" dispatchHostSync.before
                && !(lib.elem "forge-dispatch-pass.service" frontierService.wants)
                && !(workerAndRepositoryHost.config.systemd.services ? forge-dispatch-pass)
              )
              "on a host that dispatches, every frontier sync must pull in the dispatch pass and finish before it starts, and a host that does not dispatch must have no pass";
          dispatchPassStartsUnits =
            lib.asserts.assertMsg
              (
                passUnit.serviceConfig.Type == "oneshot"
                &&
                  passUnit.serviceConfig.ExecStart
                  == "${dispatchHost.config.forge.runtime.package}/bin/forge-dispatch-pass"
                && passUnit.serviceConfig.User == "forge-runtime"
                && passUnit.serviceConfig.Group == "forge-runtime"
                && lib.any (e: lib.hasInfix "FORGE_RUNTIME_CONFIG=" e) passUnit.serviceConfig.Environment
                && lib.elem "FORGE_STATE_DIR=/var/lib/forge" passUnit.serviceConfig.Environment
                && lib.elem "FORGE_SYSTEMCTL=${dispatchHost.config.systemd.package}/bin/systemctl" passUnit.serviceConfig.Environment
                && isHardened passUnit
                && passUnit.serviceConfig.RestrictAddressFamilies == [ "AF_UNIX" ]
                && passUnit.serviceConfig.IPAddressDeny == "any"
                && passUnit.serviceConfig.PrivateNetwork
                && passUnit.serviceConfig.PrivateDevices
                && passUnit.serviceConfig.ProtectKernelModules
                && passUnit.serviceConfig.ProtectKernelLogs
                && passUnit.serviceConfig.ProtectClock
                && passUnit.serviceConfig.ProtectHostname
                && passUnit.serviceConfig.RestrictNamespaces
                && passUnit.serviceConfig.LockPersonality
                && passUnit.serviceConfig.CapabilityBoundingSet == ""
                && passUnit.serviceConfig.SystemCallArchitectures == "native"
                && passUnit.serviceConfig.SystemCallFilter == [ "@system-service" ]
                && !(passUnit.serviceConfig ? EnvironmentFile)
                && !(passUnit.serviceConfig ? LoadCredential)
              )
              "the dispatch pass must be a hardened oneshot running forge-dispatch-pass as forge-runtime with systemctl, no network, devices, namespaces, capabilities or secrets, and only the system-service calls: it holds the polkit grant to start forge-dispatch units";
          workerOptionRefused =
            let
              host = mkHost {
                configFile = exampleConfigFile;
                secretsFile = exampleSecretsFile;
                modules = [
                  {
                    forge.runtime.repositories.forge = {
                      github = "rameezk/forge";
                      worker = "builder";
                    };
                  }
                ];
              };
            in
            lib.asserts.assertMsg (
              !(evaluates host) && lib.any (lib.hasInfix "on.ticket") (failedAssertions host)
            ) "a repository setting the removed worker option must fail evaluation naming on.ticket";
          dispatchAppIdTemplate = dispatchHost.config.sops.templates."forge-github-app.env";
          dispatchAppKey = dispatchHost.config.sops.secrets.github_app_private_key;
          readsAppKeyAsCredential =
            unit:
            unit.serviceConfig.LoadCredential == [ "github-app-private-key:${dispatchAppKey.path}" ]
            && lib.elem "FORGE_GITHUB_APP_PRIVATE_KEY_FILE=%d/github-app-private-key" unit.serviceConfig.Environment;
          appCredentialsFromSops =
            lib.asserts.assertMsg
              (
                lib.hasPrefix "/run/secrets/" dispatchAppKey.path
                && dispatchAppKey.owner == "forge-runtime"
                && dispatchAppKey.mode == "0400"
                && dispatchAppKey.sopsFile == exampleSecretsFile
                && dispatchHost.config.sops.secrets.github_app_id.sopsFile == exampleSecretsFile
                && dispatchAppIdTemplate.owner == "forge-runtime"
                && dispatchAppIdTemplate.mode == "0400"
              )
              "the GitHub App id and private key must come from the runtime secrets file's github_app_id and github_app_private_key under /run/secrets, readable only by forge-runtime";
          dispatchHostSync = dispatchHost.config.systemd.services.forge-frontier-sync;
          frontierSyncReadsAppOnDispatchHost =
            lib.asserts.assertMsg
              (
                readsAppKeyAsCredential dispatchHostSync
                && dispatchHostSync.serviceConfig.EnvironmentFile == dispatchAppIdTemplate.path
              )
              "on a host that dispatches, the sync service must mint its read and label-writing tokens from the App id and private key through its own credential";
          forgeServices =
            host: lib.filterAttrs (name: _: lib.hasPrefix "forge" name) host.config.systemd.services;
          environmentFiles = unit: lib.toList (unit.serviceConfig.EnvironmentFile or [ ]);
          triggers = import ./infra/nix/triggers.nix;
          triggerKeys = lib.attrNames triggers;
          forAllTriggers = predicate: lib.all (key: predicate key triggers.${key}) triggerKeys;
          triggerUnitNames = map (key: "${triggers.${key}.name}@") triggerKeys;
          triggerHostWith =
            {
              declares ? triggerKeys,
              prompt ? (_: "/work-on {url}"),
              workerOf ? (key: key),
            }:
            secretsHost exampleSecretsFile {
              forge.runtime.harnesses.pi.command = "/run/current-system/sw/bin/pi";
              forge.runtime.workers = lib.genAttrs triggerKeys (key: {
                harness = "pi";
                model = "anthropic/claude-sonnet-4";
                prompt = prompt key;
              });
              forge.runtime.repositories.forge = {
                github = "rameezk/forge";
                on = lib.genAttrs declares workerOf;
              };
            };
          triggerHost = triggerHostWith { };
          singleTriggerHost = key: triggerHostWith { declares = [ key ]; };
          triggerUnit = host: t: host.config.systemd.services."${t.name}@";
          hasTriggerUnit = host: t: host.config.systemd.services ? "${t.name}@";
          triggerCommand =
            host: t:
            lib.findFirst (package: lib.getName package == t.name) null host.config.environment.systemPackages;
          triggerCheck =
            name: description: assertion:
            assert assertion;
            pkgs.runCommand name { } ''
              echo ${lib.escapeShellArg description} > $out
            '';

          triggerUnitsExistOnlyWhenDeclared = lib.asserts.assertMsg (
            forAllTriggers (
              key: t:
              let
                host = singleTriggerHost key;
              in
              hasTriggerUnit host t
              && lib.all (other: other == key || !(hasTriggerUnit host triggers.${other})) triggerKeys
              && !(hasTriggerUnit workerAndRepositoryHost t)
              && host.config.forge.runtime.settings.repositories == {
                forge = {
                  github = "rameezk/forge";
                  on.${key} = key;
                };
              }
              && host.config.security.polkit.enable
              && host.config.systemd.services ? forge-dispatch-pass
            )
            && !(workerAndRepositoryHost.config.systemd.services ? forge-dispatch-pass)
            && !(lib.hasInfix "forge-runtime" workerAndRepositoryHost.config.security.polkit.extraConfig)
          ) "a trigger's unit template must be defined only on a host where some repository sets its on.<trigger>, which also gets the dispatch pass and the polkit rule, and carries the worker into the runtime config";
          triggerUnitsAreHardenedOneshots = lib.asserts.assertMsg (
            forAllTriggers (
              _: t:
              let
                unit = triggerUnit triggerHost t;
                environment = unit.serviceConfig.Environment;
              in
              unit.serviceConfig.Type == "oneshot"
              && lib.hasInfix "%i" unit.serviceConfig.ExecStart
              && lib.hasInfix "${t.name}-instance" unit.serviceConfig.ExecStart
              && unit.serviceConfig.User == "forge-runtime"
              && unit.serviceConfig.Group == "forge-runtime"
              && lib.elem "network-online.target" unit.after
              && unit.path == triggerHost.config.forge.runtime.toolset
              && lib.any (lib.hasInfix "FORGE_RUNTIME_CONFIG=") environment
              && lib.elem "FORGE_STATE_DIR=/var/lib/forge" environment
              && (forgeGitSha == null || lib.elem "FORGE_GIT_SHA=${forgeGitSha}" environment)
              && isWorkloadHardened unit
              && unit.serviceConfig.IPAddressDeny == tailnetAddresses
              && unit.serviceConfig.Slice == "forge-workloads.slice"
              && !(unit.serviceConfig ? MemoryMax)
              && unit.serviceConfig.OOMPolicy == "continue"
            )
          ) "every trigger's unit must be a oneshot running its own instance script as the forge-runtime user on the workload toolset, sandboxed like the runner, off the tailnet, in the shared workload slice with no memory limit of its own, and carrying the forge git sha";
          triggerUnitsGetAppCredentials = lib.asserts.assertMsg (
            forAllTriggers (
              _: t:
              let
                unit = triggerUnit triggerHost t;
              in
              unit.serviceConfig.EnvironmentFile == [
                triggerHost.config.sops.templates."forge-runner.env".path
                triggerHost.config.sops.templates."forge-github-app.env".path
              ]
              && readsAppKeyAsCredential unit
            )
          ) "every trigger's unit must load only the runner's OpenRouter key and the App id as EnvironmentFiles, and read the App private key as data, through its own credential";
          appKeyNeverLoadedByOthers =
            let
              holdsKey = unit: unit.serviceConfig ? LoadCredential;
              keyHolders = lib.attrNames (lib.filterAttrs (_: holdsKey) (forgeServices triggerHost));
            in
            lib.asserts.assertMsg (
              lib.sort lib.lessThan keyHolders == lib.sort lib.lessThan (
                [
                  "forge-diagnose@"
                  "forge-frontier-sync"
                  "forge-pr-size"
                ]
                ++ triggerUnitNames
              )
              && !(lib.any (lib.hasInfix dispatchAppKey.path) (
                lib.concatMap environmentFiles (lib.attrValues (forgeServices triggerHost))
              ))
            ) "only the frontier sync, the pull request size pass, the diagnosis unit and every trigger's unit may be given the App private key, and no unit may load it as an EnvironmentFile: it is read only as data";
          appKeyHoldersNamed =
            let
              unnamedHolders =
                host:
                let
                  keyPath = host.config.sops.secrets.github_app_private_key.path;
                  loadsAppKey =
                    _: unit:
                    lib.any (lib.hasSuffix ":${keyPath}") (lib.toList (unit.serviceConfig.LoadCredential or [ ]));
                  holders = lib.attrNames (lib.filterAttrs loadsAppKey (forgeServices host));
                  description = host.options.forge.runtime.secretsFile.description;
                in
                lib.filter (name: !(lib.hasInfix "`${name}`" description)) holders;
              unnamed = lib.unique (lib.concatMap unnamedHolders [ triggerHost gradingHost ]);
            in
            lib.asserts.assertMsg (unnamed == [ ])
              "the secretsFile description must name every unit given the GitHub App private key, and omits ${lib.concatStringsSep ", " unnamed}";
          triggerBackstopCoversSlowestWorker =
            let
              slowestHours = key: 2 + lib.lists.findFirstIndex (other: other == key) null triggerKeys;
              hostWithSlowest =
                unlimited:
                backstopHost {
                  workers = {
                    short.timeout = "1h";
                    forever.timeout = null;
                    idle.timeout = null;
                  }
                  // lib.genAttrs triggerKeys (key: {
                    timeout = "${toString (slowestHours key)}h";
                  });
                  repositories = {
                    alpha = lib.genAttrs triggerKeys (_: "short");
                    beta = lib.genAttrs triggerKeys (key: if unlimited then "forever" else key);
                  };
                };
              bounded = hostWithSlowest false;
              unbounded = hostWithSlowest true;
            in
            lib.asserts.assertMsg (
              forAllTriggers (
                key: t:
                startTimeoutOf bounded "${t.name}@" == 1800 + 3600 * slowestHours key + 900
                && hasTriggerUnit unbounded t
                && startTimeoutOf unbounded "${t.name}@" == null
              )
            ) "every trigger's unit must stop 15 minutes past the setup timeout plus the longest timeout of the workers its own repositories name, a worker no repository uses must not count, and a unit has no start timeout when any of those workers is unlimited";
          triggerCommandsOnPath = lib.asserts.assertMsg (
            forAllTriggers (
              key: t:
              let
                host = singleTriggerHost key;
              in
              triggerCommand host t != null
              && lib.all (other: other == key || triggerCommand host triggers.${other} == null) triggerKeys
              && triggerCommand workerAndRepositoryHost t == null
            )
          ) "declaring on.<trigger> on a repository must put that trigger's command on the box's path, and a host without it must not";
          triggerPlaceholdersRequired = lib.asserts.assertMsg (
            forAllTriggers (
              key: t:
              let
                hostWithPrompt =
                  prompt:
                  triggerHostWith {
                    declares = [ key ];
                    prompt = worker: if worker == key then prompt else "/work-on {url}";
                  };
                rejected = hostWithPrompt "do the thing";
              in
              failedAssertions (hostWithPrompt "/work-on {url}") == [ ]
              && failedAssertions (hostWithPrompt "Work {repo}#{${t.placeholder}}") == [ ]
              && lib.any (lib.hasInfix "worker '${key}', named by forge.runtime.repositories.forge.on.${key}, has no ${t.subject} placeholder: its prompt must hold {${t.placeholder}} or {url}") (failedAssertions rejected)
            )
          ) "a worker named by on.<trigger> whose prompt holds neither that trigger's placeholder nor {url} must fail evaluation naming the rule, and one that holds either must evaluate";
          triggerUndeclaredWorkersRefused = lib.asserts.assertMsg (
            forAllTriggers (
              key: _:
              lib.any (lib.hasInfix "forge.runtime.repositories.forge.on.${key} names undeclared worker 'missing'") (
                failedAssertions (triggerHostWith {
                  declares = [ key ];
                  workerOf = _: "missing";
                })
              )
            )
          ) "a repository naming an undeclared worker in on.<trigger> must fail evaluation naming the option and the worker";
          triggerCommandUsage = lib.concatMapStrings (
            key:
            let
              t = triggers.${key};
              command = "${triggerCommand triggerHost t}/bin/${t.name}";
              usage = "usage: ${t.name} <repository> <${lib.replaceStrings [ " " ] [ "-" ] t.subject}>";
            in
            ''
              check_usage ${command} "${usage}"
              check_usage ${command} "${usage}" bad/repo 1
              check_usage ${command} "${usage}" forge 01
            ''
          ) triggerKeys;
          repositoryOptions = dispatchHost.options.forge.runtime.repositories.type.getSubOptions [ ];
          passStartsConflictResolutions = lib.asserts.assertMsg (
            lib.hasInfix "The dispatch pass starts conflict resolutions" repositoryOptions.on.conflict.description
            && lib.hasInfix "`forge-resolve-conflicts` starts one by hand" repositoryOptions.on.conflict.description
          ) "the on.conflict description must say the dispatch pass starts conflict resolutions as well as forge-resolve-conflicts by hand";
          dispatchPassNamesWhatItStarts =
            let
              description = triggerHost.config.systemd.services.forge-dispatch-pass.description;
              started = triggerUnitNames ++ [ "forge-diagnose@" ];
              unnamed = lib.filter (name: !(lib.hasInfix name description)) started;
            in
            lib.asserts.assertMsg (unnamed == [ ])
              "the dispatch pass description must name every unit the pass starts, and omits ${lib.concatStringsSep ", " unnamed}";
          noHandPlacedTokens =
            let
              mentionsHandPlacedPath =
                text:
                lib.hasInfix "/var/lib/forge/github.env" text || lib.hasInfix "/var/lib/forge-credentials" text;
              unitMentions =
                unit:
                lib.any mentionsHandPlacedPath (environmentFiles unit ++ (unit.serviceConfig.Environment or [ ]));
            in
            lib.asserts.assertMsg
              (
                !(dispatchHost.options.forge.runtime ? githubTokenFile)
                && !(dispatchHost.options.forge.runtime ? githubWriteTokenFile)
                && !(dispatchHost.config.sops.secrets ? github_token)
                && !(dispatchHost.config.sops.secrets ? github_write_token)
                && !(lib.any unitMentions (lib.attrValues (forgeServices dispatchHost)))
              )
              "the githubTokenFile and githubWriteTokenFile options and the github_token and github_write_token secrets must be gone, and no unit may read a token from the state directory or /var/lib/forge-credentials: forge acts on GitHub only as its App";
          billingService = workerHost.config.systemd.services.forge-billing;
          billingTimer = workerHost.config.systemd.timers.forge-billing;
          billingDeclared = lib.asserts.assertMsg (
            (workerHost.config.systemd.services ? forge-billing)
            && (workerHost.config.systemd.timers ? forge-billing)
            && billingTimer.wantedBy == [ "timers.target" ]
          ) "declaring a worker must define the forge-billing timer and service";
          billingSettles =
            lib.asserts.assertMsg
              (
                billingService.serviceConfig.Type == "oneshot"
                &&
                  billingService.serviceConfig.ExecStart
                  == "${workerHost.config.forge.runtime.package}/bin/forge-billing"
                && billingService.serviceConfig.User == "forge-runtime"
                && billingService.serviceConfig.Group == "forge-runtime"
                && lib.elem "network-online.target" billingService.after
                && lib.elem "network-online.target" billingService.wants
                && lib.any (e: e == "FORGE_STATE_DIR=/var/lib/forge") billingService.serviceConfig.Environment
              )
              "the billing service must run forge-billing as the forge-runtime user against the state directory with outbound network";
          billingSandboxed = lib.asserts.assertMsg (isHardened billingService) "the billing service must be sandboxed like the runner";
          billingEnvTemplate = workerHost.config.sops.templates."forge-billing.env";
          billingKeyFromSops =
            lib.asserts.assertMsg
              (
                billingService.serviceConfig.EnvironmentFile == billingEnvTemplate.path
                && lib.hasPrefix "/run/secrets/" billingEnvTemplate.path
                && billingEnvTemplate.owner == "forge-runtime"
                && billingEnvTemplate.mode == "0400"
                &&
                  billingEnvTemplate.content
                  == "OPENROUTER_API_KEY=${workerHost.config.sops.placeholder.openrouter_api_key}\n"
              )
              "the billing service must load only OPENROUTER_API_KEY from its own sops template under /run/secrets, readable only by forge-runtime";
          billingFiresEveryMinute = lib.asserts.assertMsg (
            billingTimer.timerConfig.OnBootSec == "1min" && billingTimer.timerConfig.OnUnitActiveSec == "1min"
          ) "the billing timer must fire one minute after boot and every minute after that";
          noWorkersNoBilling = lib.asserts.assertMsg (
            !(nixos.config.systemd.services ? forge-billing)
            && !(nixos.config.systemd.timers ? forge-billing)
            && !(repositoryHost.config.systemd.services ? forge-billing)
            && !(repositoryHost.config.systemd.timers ? forge-billing)
          ) "a host with no workers must have neither the billing timer nor the billing service";

          boxSampleIsWired =
            host:
            let
              service = host.config.systemd.services.forge-box-sample;
              timer = host.config.systemd.timers.forge-box-sample;
            in
            host.config.systemd.services ? forge-box-sample
            && service.serviceConfig.Type == "oneshot"
            && service.serviceConfig.ExecStart == "${host.config.forge.runtime.package}/bin/forge-box-sample"
            && service.serviceConfig.User == "forge-runtime"
            && isHardened service
            && service.serviceConfig.PrivateNetwork == true
            && service.serviceConfig.IPAddressDeny == "any"
            && timer.wantedBy == [ "timers.target" ]
            && timer.timerConfig.OnUnitActiveSec == "1min"
            && timer.timerConfig.AccuracySec == "1s"
            && host.config.systemd.slices.forge-workloads.wantedBy == [ "slices.target" ];
          boxSampleWired = lib.asserts.assertMsg (
            boxSampleIsWired workerHost
            && boxSampleIsWired repositoryHost
            && !(nixos.config.systemd.services ? forge-box-sample)
            && !(nixos.config.systemd.timers ? forge-box-sample)
          ) "a host that serves the dashboard must sample the box every minute in its own sandboxed forge-box-sample oneshot, with the workload slice kept active so it can be read";

          prSizeHost = secretsHost exampleSecretsFile (
            lib.recursiveUpdate (dispatchModuleWith { }) {
              forge.runtime.repositories.forge.trackReviewableSize = false;
              forge.runtime.repositories.forge.testDataPaths = [ "recordings/" ];
            }
          );
          prSizeService = dispatchHost.config.systemd.services.forge-pr-size;
          prSizeTimer = dispatchHost.config.systemd.timers.forge-pr-size;
          prSizeWired =
            lib.asserts.assertMsg
              (
                prSizeService.serviceConfig.Type == "oneshot"
                && prSizeService.serviceConfig.ExecStart == "${dispatchHost.config.forge.runtime.package}/bin/forge-pr-size"
                && prSizeService.serviceConfig.User == "forge-runtime"
                && isHardened prSizeService
                && lib.elem "network-online.target" prSizeService.after
                && !(prSizeService.serviceConfig ? IPAddressDeny)
                && lib.elem pkgs.git prSizeService.path
                && prSizeService.serviceConfig.LoadCredential == [
                  "github-app-private-key:${dispatchHost.config.sops.secrets.github_app_private_key.path}"
                ]
                && prSizeTimer.wantedBy == [ "timers.target" ]
                && prSizeTimer.timerConfig.OnUnitActiveSec == "5min"
                && prSizeHost.config.systemd.services ? forge-pr-size
                && !(nixos.config.systemd.services ? forge-pr-size)
                && !(nixos.config.systemd.timers ? forge-pr-size)
              )
              "the pull request size pass must run forge-pr-size as a sandboxed oneshot on its own timer, holding only the GitHub App's id and its private key as a credential, whenever a repository is declared";
          prSizeConfigReflectsOptions =
            lib.asserts.assertMsg
              (
                prSizeHost.config.forge.runtime.settings.repositories.forge.trackReviewableSize == false
                && !(dispatchHost.config.forge.runtime.settings.repositories.forge ? trackReviewableSize)
                && prSizeHost.config.forge.runtime.settings.repositories.forge.testDataPaths == [ "recordings/" ]
                && !(dispatchHost.config.forge.runtime.settings.repositories.forge ? testDataPaths)
              )
              "the generated runtime config must carry trackReviewableSize only for a repository that turns it off, and testDataPaths only for a repository that sets some";

          gradingModuleWith =
            { model ? "typesafe/jev-1.13" }:
            lib.recursiveUpdate (dispatchModuleWith { }) {
              forge.runtime.repositories.forge.grading = true;
              forge.runtime.grading = { inherit model; };
            };
          gradingHost = secretsHost exampleSecretsFile (gradingModuleWith { });
          gradingService = gradingHost.config.systemd.services.forge-grading;
          gradingTimer = gradingHost.config.systemd.timers.forge-grading;
          gradingEnvTemplate = gradingHost.config.sops.templates."forge-grading.env";
          gradingWired =
            lib.asserts.assertMsg
              (
                gradingService.serviceConfig.Type == "oneshot"
                && gradingService.serviceConfig.ExecStart == "${gradingHost.config.forge.runtime.package}/bin/forge-grading"
                && gradingService.serviceConfig.User == "forge-runtime"
                && gradingService.serviceConfig.EnvironmentFile == gradingEnvTemplate.path
                && isHardened gradingService
                && gradingService.serviceConfig.LoadCredential == [
                  "github-app-private-key:${gradingHost.config.sops.secrets.github_app_private_key.path}"
                ]
                && gradingEnvTemplate.owner == "forge-runtime"
                && gradingEnvTemplate.mode == "0400"
                && gradingEnvTemplate.content
                == "OPENROUTER_API_KEY=${gradingHost.config.sops.placeholder.openrouter_api_key}\nFORGE_GITHUB_APP_ID=${gradingHost.config.sops.placeholder.github_app_id}\n"
                && gradingTimer.wantedBy == [ "timers.target" ]
                && gradingTimer.timerConfig.OnUnitActiveSec == "1min"
              )
              "grading must run forge-grading as a sandboxed oneshot on a one-minute timer, loading only the OpenRouter key and the App id from its own sops template and the App private key as a credential";
          gradingConfigReflectsOptions =
            lib.asserts.assertMsg
              (
                gradingHost.config.forge.runtime.settings.repositories.forge.grading == true
                && gradingHost.config.forge.runtime.settings.grading == {
                  model = "typesafe/jev-1.13";
                  confidenceThreshold = 0.6;
                }
                && !(dispatchHost.config.forge.runtime.settings ? grading)
                && !(dispatchHost.config.forge.runtime.settings.repositories.forge ? grading)
              )
              "the generated runtime config must carry grading only for a repository that turns it on, with the model and the default threshold";
          urgencyHost = secretsHost exampleSecretsFile (
            lib.recursiveUpdate (dispatchModuleWith { }) {
              forge.runtime.grading.model = "typesafe/jev-1.13";
              forge.runtime.repositories.forge.description = "A live billing service.";
            }
          );
          urgencyGradingNeedsOnlyAModel = lib.asserts.assertMsg (
            urgencyHost.config.systemd.services ? forge-grading
            && urgencyHost.config.systemd.timers ? forge-grading
            && urgencyHost.config.forge.runtime.settings.repositories.forge.description == "A live billing service."
            && !(urgencyHost.config.forge.runtime.settings.repositories.forge ? grading)
            && urgencyHost.config.forge.runtime.settings.grading.model == "typesafe/jev-1.13"
            && !(gradingHost.config.forge.runtime.settings.repositories.forge ? description)
            && !(lib.any (lib.hasPrefix "FORGE_GRADING_REPOSITORIES=") urgencyHost.config.systemd.services.forge-frontend.serviceConfig.Environment)
          ) "a host with a grading model and a managed repository must run the grading service for ticket urgency without any repository turning on pull request grading, and the repository description must reach the runtime config only when set";
          dashboardCarriesGradingRepositories =
            lib.asserts.assertMsg
              (
                lib.elem "FORGE_GRADING_REPOSITORIES=forge" gradingHost.config.systemd.services.forge-frontend.serviceConfig.Environment
                && !(lib.any (lib.hasPrefix "FORGE_GRADING_REPOSITORIES=") dispatchHost.config.systemd.services.forge-frontend.serviceConfig.Environment)
              )
              "the dashboard must be told which repositories have grading on, and only when one does";
          feedbackHost = secretsHost exampleSecretsFile (
            lib.recursiveUpdate (dispatchModuleWith { }) {
              forge.runtime.repositories.forge.on.feedback = "builder";
              forge.runtime.repositories.site = {
                github = "rameezk/site";
                on.ticket = "builder";
              };
            }
          );
          dashboardCarriesFeedbackRepositories =
            lib.asserts.assertMsg
              (
                lib.elem "FORGE_FEEDBACK_REPOSITORIES=forge" feedbackHost.config.systemd.services.forge-frontend.serviceConfig.Environment
                && !(lib.any (lib.hasPrefix "FORGE_FEEDBACK_REPOSITORIES=") dispatchHost.config.systemd.services.forge-frontend.serviceConfig.Environment)
              )
              "the dashboard must be told which repositories have a feedback worker, and only when one does";
          queueHost = secretsHost exampleSecretsFile (
            lib.recursiveUpdate (dispatchModuleWith { }) {
              forge.runtime.feedback.quietPeriod = "2min";
              forge.runtime.repositories.forge.on.feedback = "builder";
              forge.runtime.repositories.site = {
                github = "rameezk/site";
                on.conflict = "builder";
              };
            }
          );
          dashboardCarriesQueueSettings =
            let
              environment = queueHost.config.systemd.services.forge-frontend.serviceConfig.Environment;
              plain = dispatchHost.config.systemd.services.forge-frontend.serviceConfig.Environment;
            in
            lib.asserts.assertMsg
              (
                lib.elem "FORGE_TICKET_REPOSITORIES=forge" environment
                && lib.elem "FORGE_FEEDBACK_REPOSITORIES=forge" environment
                && lib.elem "FORGE_CONFLICT_REPOSITORIES=site" environment
                && lib.elem "FORGE_QUIET_PERIOD_SECONDS=120" environment
                && lib.elem "FORGE_TICKET_REPOSITORIES=forge" plain
                && !(lib.any (lib.hasPrefix "FORGE_CONFLICT_REPOSITORIES=") plain)
                && !(lib.any (lib.hasPrefix "FORGE_QUIET_PERIOD_SECONDS=") plain)
              )
              "the dashboard must be told which repositories have a ticket, feedback and conflict worker, and the quiet period before a revision";
          autoApproveHost = secretsHost exampleSecretsFile (
            lib.recursiveUpdate (dispatchModuleWith { }) { forge.runtime.repositories.forge.autoApprove = true; }
          );
          autoApproveConfigReflectsOptions =
            lib.asserts.assertMsg
              (
                autoApproveHost.config.forge.runtime.settings.repositories.forge.autoApprove == true
                && !(dispatchHost.config.forge.runtime.settings.repositories.forge ? autoApprove)
              )
              "the generated runtime config must carry autoApprove only for a repository that turns it on";
          gradingOffByDefault = lib.asserts.assertMsg (
            !(dispatchHost.config.systemd.services ? forge-grading)
            && !(dispatchHost.config.systemd.timers ? forge-grading)
          ) "a host that turns grading on for no repository must have neither the grading timer nor the grading service";
          gradingNeedsAJevVersion = lib.asserts.assertMsg (
            evaluates (secretsHost exampleSecretsFile (gradingModuleWith { }))
            && !(evaluates (secretsHost exampleSecretsFile (gradingModuleWith { model = "typesafe/jev-latest"; })))
            && !(evaluates (secretsHost exampleSecretsFile (gradingModuleWith { model = "typesafe/jev-1.13-20260101"; })))
            && !(evaluates (
              secretsHost exampleSecretsFile (
                lib.recursiveUpdate (dispatchModuleWith { }) { forge.runtime.repositories.forge.grading = true; }
              )
            ))
          ) "grading must name a Jev version id, never jev-latest and never a dated snapshot, and a repository that turns it on needs one";

          autoMergeModule = lib.recursiveUpdate (gradingModuleWith { }) {
            forge.runtime.repositories.forge.autoMerge = true;
          };
          autoMergeHost = secretsHost exampleSecretsFile autoMergeModule;
          autoMergeService = autoMergeHost.config.systemd.services.forge-auto-merge;
          autoMergeTimer = autoMergeHost.config.systemd.timers.forge-auto-merge;
          autoMergeEnvTemplate = autoMergeHost.config.sops.templates."forge-auto-merge.env";
          reviewerKeyPath = autoMergeHost.config.sops.secrets.github_reviewer_app_private_key.path;
          autoMergeWired =
            lib.asserts.assertMsg
              (
                autoMergeService.serviceConfig.Type == "oneshot"
                && autoMergeService.serviceConfig.ExecStart == "${autoMergeHost.config.forge.runtime.package}/bin/forge-auto-merge"
                && autoMergeService.serviceConfig.User == "forge-runtime"
                && autoMergeService.serviceConfig.EnvironmentFile == autoMergeEnvTemplate.path
                && isHardened autoMergeService
                && autoMergeService.serviceConfig.LoadCredential == [ "github-reviewer-app-private-key:${reviewerKeyPath}" ]
                && autoMergeEnvTemplate.owner == "root"
                && autoMergeEnvTemplate.mode == "0400"
                && autoMergeEnvTemplate.content == "FORGE_GITHUB_APP_ID=${autoMergeHost.config.sops.placeholder.github_reviewer_app_id}\n"
                && autoMergeHost.config.sops.secrets.github_reviewer_app_private_key.sopsFile == exampleSecretsFile
                && autoMergeTimer.wantedBy == [ "timers.target" ]
                && autoMergeTimer.timerConfig.OnUnitActiveSec == "1min"
                && autoMergeHost.config.forge.runtime.settings.repositories.forge.autoMerge == true
                && lib.elem "FORGE_AUTO_MERGE_REPOSITORIES=forge" autoMergeHost.config.systemd.services.forge-frontend.serviceConfig.Environment
              )
              "auto-merge must run forge-auto-merge as a sandboxed oneshot on a one-minute timer, loading only the Reviewer App's id from its own root-owned sops template and its private key as a credential, and the dashboard must be told which repositories opted in";
          onlyAutoMergeHoldsTheReviewerKey =
            lib.asserts.assertMsg
              (
                let
                  mentionsReviewerKey =
                    unit:
                    let
                      rendered = builtins.toJSON { inherit (unit) serviceConfig environment; };
                    in
                    lib.hasInfix reviewerKeyPath rendered || lib.hasInfix autoMergeEnvTemplate.path rendered;
                  holders = lib.attrNames (lib.filterAttrs (_: mentionsReviewerKey) autoMergeHost.config.systemd.services);
                in
                holders == [ "forge-auto-merge" ]
              )
              "only forge-auto-merge may receive the Reviewer App's id or private key";
          autoMergeOffByDefault = lib.asserts.assertMsg (
            !(dispatchHost.config.systemd.services ? forge-auto-merge)
            && !(dispatchHost.config.systemd.timers ? forge-auto-merge)
            && !(gradingHost.config.systemd.services ? forge-auto-merge)
            && !(dispatchHost.config.forge.runtime.settings.repositories.forge ? autoMerge)
            && !(lib.any (lib.hasPrefix "FORGE_AUTO_MERGE_REPOSITORIES=") dispatchHost.config.systemd.services.forge-frontend.serviceConfig.Environment)
          ) "a host that turns auto-merge on for no repository must have neither the auto-merge timer nor the auto-merge service, nor the setting in its runtime config, and its dashboard is told of no opted-in repository";
          autoMergeNeedsGrading = lib.asserts.assertMsg (
            evaluates autoMergeHost
            && !(evaluates (
              secretsHost exampleSecretsFile (
                lib.recursiveUpdate (dispatchModuleWith { }) { forge.runtime.repositories.forge.autoMerge = true; }
              )
            ))
          ) "a repository that turns auto-merge on must also turn grading on";

          hasSqlite = host: lib.elem host.pkgs.sqlite host.config.environment.systemPackages;
          sqliteWithWorkers = lib.asserts.assertMsg (hasSqlite workerHost) "a host with workers must ship sqlite so the store can be inspected";
          sqliteWithRepositories = lib.asserts.assertMsg (hasSqlite repositoryHost) "a host with repositories must ship sqlite so the store can be inspected";
          sqliteInert = lib.asserts.assertMsg (
            !(hasSqlite nixos)
          ) "a host with no workers or repositories must not ship sqlite";

          pullDeployHost = secretsHost exampleSecretsFile pullDeployModule;
          pullDeployService = pullDeployHost.config.systemd.services.forge-pull-deploy;
          pullDeployOffByDefault = lib.asserts.assertMsg (
            !(nixos.config.systemd.services ? forge-pull-deploy)
          ) "a host that does not enable forge.runtime.pullDeploy must not run the pull deploy";
          pullDeployKeepsItselfRunning =
            lib.asserts.assertMsg
              (!pullDeployService.restartIfChanged && !pullDeployService.stopIfChanged)
              "the pull deploy unit must not be restarted or stopped by the switch it is running";
          pullDeployReadsRootOwnedEnvironment =
            lib.asserts.assertMsg
              (
                pullDeployHost.config.sops.templates."forge-pull-deploy.env".owner == "root"
                && pullDeployService.serviceConfig.EnvironmentFile == pullDeployHost.config.sops.templates."forge-pull-deploy.env".path
              )
              "the pull deploy unit runs as root, so the environment file it loads must be owned by root, never by the runtime user";
          pullDeployActsAsBoxApp =
            lib.asserts.assertMsg
              (
                pullDeployHost.config.sops.templates."forge-pull-deploy.env".content
                == "FORGE_GITHUB_BOX_APP_ID=${pullDeployHost.config.sops.placeholder.github_box_app_id}\n"
                && pullDeployService.serviceConfig.LoadCredential
                  == [ "github-box-app-private-key:${pullDeployHost.config.sops.secrets.github_box_app_private_key.path}" ]
                && pullDeployHost.config.sops.secrets.github_box_app_id.sopsFile == exampleSecretsFile
                && pullDeployHost.config.sops.secrets.github_box_app_private_key.sopsFile == exampleSecretsFile
                && !(pullDeployHost.config.sops.secrets ? github_app_id)
                && !(pullDeployHost.config.sops.secrets ? github_app_private_key)
                && !(repositoryHost.config.sops.secrets ? github_box_app_id)
                && !(repositoryHost.config.sops.secrets ? github_box_app_private_key)
              )
              "the pull deploy must load only the box App's id and private key, from the runtime secrets file, as its own environment and credential, a host with only the pull deploy must need neither forge App secret, and a host without the pull deploy must need neither box App secret";
          pullDeployAlsoManagedHost = secretsHost exampleSecretsFile {
            forge.runtime.pullDeploy = pullDeployModule.forge.runtime.pullDeploy;
            forge.runtime.repositories.operator.github = "Operator-Org/Operator";
          };
          pullDeployRepositoryIsNotManaged =
            lib.asserts.assertMsg
              (
                builtins.any (lib.hasInfix "is also declared in forge.runtime.repositories") (
                  failedAssertions pullDeployAlsoManagedHost
                )
                && failedAssertions pullDeployHost == [ ]
              )
              "the pull deploy must refuse an operator repository that is also a managed repository, and accept one that is not";
          pullDeployTalksToGithub =
            lib.asserts.assertMsg
              (
                lib.elem "FORGE_PULL_DEPLOY_REMOTE=https://github.com/operator-org/operator.git" pullDeployService.serviceConfig.Environment
                && lib.elem "FORGE_PULL_DEPLOY_API=https://api.github.com" pullDeployService.serviceConfig.Environment
                && lib.elem "FORGE_PULL_DEPLOY_UPSTREAM=https://github.com" pullDeployService.serviceConfig.Environment
                && lib.elem "FORGE_PULL_DEPLOY_INTERVAL=60" pullDeployService.serviceConfig.Environment
              )
              "the pull deploy must default to the operator repository on github.com, the GitHub API, forge's upstream on github.com and a 60 second poll";
          pullDeployWithDashboardHost = secretsHost exampleSecretsFile {
            forge.runtime.pullDeploy = pullDeployModule.forge.runtime.pullDeploy;
            forge.runtime.repositories.forge.github = "rameezk/forge";
          };
          pullDeployStatusReachesDashboard =
            lib.asserts.assertMsg
              (
                lib.elem "FORGE_PULL_DEPLOY_STATUS_FILE=/var/lib/forge-pull-deploy/status.json" pullDeployWithDashboardHost.config.systemd.services.forge-frontend.serviceConfig.Environment
                && !(lib.any (lib.hasPrefix "FORGE_PULL_DEPLOY_STATUS_FILE=") frontendUnit.serviceConfig.Environment)
              )
              "the dashboard must read the deploy status when the pull deploy is on and must not look for it when it is off";

          tailscale = nixos.config.services.tailscale;
          tailnetJoined =
            lib.asserts.assertMsg
              (
                tailscale.enable
                && tailscale.authKeyFile == nixos.config.sops.secrets.tailscale_auth_key.path
                && nixos.config.sops.secrets.tailscale_auth_key.sopsFile == exampleSecretsFile
                && tailscale.authKeyParameters.preauthorized == true
                && tailscale.authKeyParameters.ephemeral == false
                && lib.all (flag: lib.elem flag tailscale.extraUpFlags) [
                  "--advertise-tags=tag:forge"
                  "--hostname=${exampleCfg.hostname}"
                ]
              )
              "every box must join the tailnet as a preauthorized, non-ephemeral device tagged tag:forge under its config hostname, authenticating with tailscale_auth_key from the runtime secrets file";
          tailnetAddresses = [
            "100.64.0.0/10"
            "fd7a:115c:a1e0::/48"
          ];
          workloadsOffTailnet =
            lib.asserts.assertMsg
              (
                runnerUnit.serviceConfig.IPAddressDeny == tailnetAddresses
                && workerHost.config.systemd.services.nix-daemon.serviceConfig.IPAddressDeny == tailnetAddresses
                && lib.elem "--accept-dns=false" tailscale.extraUpFlags
              )
              "a workload must not reach the tailnet: the runner and dispatch units, and the nix daemon whose builds a workload can start, deny every tailnet address, and the box keeps its own DNS rather than the tailnet's resolver, so workloads still resolve names";
          memoryHost =
            sharedMemoryMax:
            secretsHost exampleSecretsFile {
              imports = [ dispatchModule ];
              forge.runtime.workload.sharedMemoryMax = sharedMemoryMax;
            };
          sharedSlice = "forge-workloads.slice";
          workloadUnits = [
            dispatchHost.config.systemd.services."forge-runner@"
          ]
          ++ map (key: triggerUnit triggerHost triggers.${key}) triggerKeys;
          workloadsShareSlice =
            lib.asserts.assertMsg
              (
                lib.all (
                  unit:
                  unit.serviceConfig.Slice == sharedSlice
                  && !(unit.serviceConfig ? MemoryMax)
                  && unit.serviceConfig.OOMPolicy == "continue"
                ) workloadUnits
                && dispatchHost.config.systemd.services.nix-daemon.serviceConfig.Slice == sharedSlice
              )
              "the runner, dispatch, revise and resolve-conflicts units and the nix daemon must share forge-workloads.slice, with no workload unit setting its own MemoryMax, and the workload units must carry on past a kernel OOM kill";
          sliceMemoryMax = host: host.config.systemd.slices.forge-workloads.sliceConfig.MemoryMax;
          sharedMemoryConfigurable =
            lib.asserts.assertMsg
              (
                sliceMemoryMax dispatchHost == "80%"
                && sliceMemoryMax (memoryHost "6G") == "6G"
                && dispatchHost.config.forge.runtime.settings.workload.sharedMemoryMax == "80%"
                && (memoryHost "6G").config.forge.runtime.settings.workload.sharedMemoryMax == "6G"
              )
              "forge.runtime.workload.sharedMemoryMax must set the shared slice's MemoryMax, 80% of the box's memory by default, and reach the runner's configuration as the same value";
          daemonContinuesPastOom = lib.asserts.assertMsg (
            dispatchHost.config.systemd.services.nix-daemon.serviceConfig.OOMPolicy == "continue"
          ) "the nix daemon must carry on past a kernel OOM kill, so only the killed build fails";
          removedMemoryMaxFails = lib.asserts.assertMsg (
            !(evaluates (
              secretsHost exampleSecretsFile {
                imports = [ dispatchModule ];
                forge.runtime.workload.memoryMax = "6G";
              }
            ))
          ) "setting the removed forge.runtime.workload.memoryMax must fail evaluation";
          malformedMemoryMaxFails =
            lib.asserts.assertMsg
              (
                lib.all (memoryMax: !(evaluates (memoryHost memoryMax))) [
                  "6GB"
                  "6 G"
                  "eighty"
                  "150%"
                  "50.125%"
                  "0"
                  "0%"
                  "0G"
                ]
                && lib.all (memoryMax: evaluates (memoryHost memoryMax)) [
                  "6G"
                  "1.5G"
                  "6442450944"
                  "50%"
                  "12.5%"
                  "50.55%"
                  "0.5G"
                  "100%"
                  "infinity"
                ]
              )
              "a forge.runtime.workload.sharedMemoryMax that systemd would not read as a non-zero size, a percentage up to 100% or infinity must fail evaluation, rather than systemd ignoring it and leaving the workloads unbounded";
          timeoutModule =
            {
              workload ? null,
              capped ? "45min",
            }:
            {
              imports = [ dispatchModule ];
              forge.runtime.workers.capped = {
                harness = "pi";
                model = "anthropic/claude-sonnet-4";
                prompt = "build the thing";
                timeout = capped;
              };
              forge.runtime.workers.unlimited = {
                harness = "pi";
                model = "anthropic/claude-sonnet-4";
                prompt = "build the thing";
                timeout = null;
              };
              forge.runtime.workload.timeout = lib.mkIf (workload != null) workload.timeout;
            };
          timeoutsOf =
            host:
            lib.mapAttrs (_: worker: worker.timeoutSeconds) host.config.forge.runtime.settings.workers;
          timeoutDefaultsToTwoHours = lib.asserts.assertMsg (
            timeoutsOf (secretsHost exampleSecretsFile (timeoutModule { })) == {
              builder = 7200;
              capped = 2700;
              unlimited = null;
            }
          ) "the runtime config must carry a worker's timeout in seconds: 2 hours when nothing is set, a worker's own override, and null for an unlimited worker";
          timeoutGlobalDefaultConfigurable = lib.asserts.assertMsg (
            timeoutsOf (secretsHost exampleSecretsFile (timeoutModule { workload.timeout = "90min"; })) == {
              builder = 5400;
              capped = 2700;
              unlimited = null;
            }
            && timeoutsOf (secretsHost exampleSecretsFile (timeoutModule { workload.timeout = null; })) == {
              builder = null;
              capped = 2700;
              unlimited = null;
            }
          ) "forge.runtime.workload.timeout must set the default of every worker that does not override it, and null must make that default unlimited";
          malformedTimeoutFails =
            lib.asserts.assertMsg
              (
                lib.all (timeout: !(evaluates (secretsHost exampleSecretsFile (timeoutModule { capped = timeout; })))) [
                  ""
                  "soon"
                  "2 fortnights"
                  "-1h"
                  "0"
                  "0s"
                  "h"
                  "1h30"
                  "1.5h"
                  "infinity"
                  "4w"
                  "2147484s"
                ]
                && lib.all (timeout: evaluates (secretsHost exampleSecretsFile (timeoutModule { capped = timeout; }))) [
                  "2h"
                  "90min"
                  "1h 30min"
                  "45 minutes"
                  "3600"
                  "1d"
                  "30s"
                  "3w"
                  "2147483s"
                ]
              )
              "a worker timeout that is not a positive systemd time span of whole seconds, minutes, hours, days or weeks must fail evaluation, rather than reaching the runner as something it cannot enforce";
          backstopHost =
            {
              workers,
              repositories ? { },
              setupTimeout ? null,
            }:
            secretsHost exampleSecretsFile {
              forge.runtime.harnesses.pi.command = "/run/current-system/sw/bin/pi";
              forge.runtime.workers = lib.mapAttrs (
                _: limits:
                {
                  harness = "pi";
                  model = "anthropic/claude-sonnet-4";
                  prompt = "/work-on {url}";
                }
                // limits
              ) workers;
              forge.runtime.repositories = lib.mapAttrs (_: on: {
                github = "rameezk/forge";
                inherit on;
              }) repositories;
              forge.runtime.workload.setupTimeout = lib.mkIf (setupTimeout != null) setupTimeout;
            };
          startTimeoutOf =
            host: unit: (host.config.systemd.services.${unit}.serviceConfig or { }).TimeoutStartSec or null;
          scheduledBackstopOf =
            host: name:
            (host.config.systemd.services."forge-runner@${name}".serviceConfig or { }).TimeoutStartSec or null;
          scheduledBackstopCoversSetupAndTimeout =
            let
              host = backstopHost {
                workers = {
                  hour.timeout = "1h";
                  default = { };
                };
              };
              slow = backstopHost {
                workers.hour.timeout = "1h";
                setupTimeout = "2h";
              };
            in
            lib.asserts.assertMsg (
              scheduledBackstopOf host "hour" == 6300
              && scheduledBackstopOf host "default" == 9900
              && scheduledBackstopOf slow "hour" == 11700
            ) "a scheduled worker's runner unit must stop 15 minutes past the setup timeout plus its own worker's timeout: 105 minutes for a 1 hour timeout and 165 for the 2 hour default, and 195 once the setup timeout is 2 hours";
          scheduledBackstopKeepsTheWorkloadToolset =
            let
              host = backstopHost {
                workers.hour.timeout = "1h";
              };
              services = host.config.systemd.services;
            in
            lib.asserts.assertMsg (
              services."forge-runner@hour".environment.PATH == services."forge-runner@".environment.PATH
            ) "a scheduled worker's backstop must not change its runner unit's PATH: an instance declared as a NixOS service otherwise gets NixOS's default PATH over the template's workload toolset";
          unlimitedScheduledWorkerHasNoBackstop =
            let
              host = backstopHost {
                workers = {
                  forever.timeout = null;
                  hour.timeout = "1h";
                };
              };
            in
            lib.asserts.assertMsg (
              scheduledBackstopOf host "forever" == null && scheduledBackstopOf host "hour" == 6300
            ) "a scheduled worker whose timeout is null must have no start timeout on its runner unit";
          setupTimeoutDefaultsToThirtyMinutes =
            let
              setupOf = host: host.config.forge.runtime.settings.workload.setupTimeoutSeconds;
            in
            lib.asserts.assertMsg (
              setupOf (backstopHost { workers.hour.timeout = "1h"; }) == 1800
              && setupOf (backstopHost { workers.hour.timeout = "1h"; setupTimeout = "45min"; }) == 2700
            ) "the runtime config must carry the setup timeout in seconds: 30 minutes by default and forge.runtime.workload.setupTimeout otherwise";
          setupTimeoutCannotBeTurnedOff =
            lib.asserts.assertMsg
              (
                !(evaluates (secretsHost exampleSecretsFile {
                  imports = [ dispatchModule ];
                  forge.runtime.workload.setupTimeout = null;
                }))
                && !(evaluates (backstopHost { workers.hour.timeout = "1h"; setupTimeout = "0s"; }))
                && evaluates (backstopHost { workers.hour.timeout = "1h"; setupTimeout = "45min"; })
              )
              "forge.runtime.workload.setupTimeout must be a positive systemd time span, so null or zero must fail evaluation and setup is always bounded";
          workerNamesFitUnitNames =
            lib.asserts.assertMsg
              (
                lib.all (name: !(evaluates (backstopHost { workers.${name} = { }; }))) [
                  "has.dot"
                  "has space"
                  "has@at"
                  "has/slash"
                ]
                && evaluates (backstopHost { workers."Plain_name-2" = { }; })
              )
              "a worker name must use only letters, digits, `_` and `-`, so that the unit instance forge-runner@<name> and its backstop drop-in carry the same name";
          budgetModule =
            {
              workload ? null,
              capped ? 2.5,
            }:
            {
              imports = [ dispatchModule ];
              forge.runtime.workers.capped = {
                harness = "pi";
                model = "anthropic/claude-sonnet-4";
                prompt = "build the thing";
                maxCost = capped;
              };
              forge.runtime.workers.unlimited = {
                harness = "pi";
                model = "anthropic/claude-sonnet-4";
                prompt = "build the thing";
                maxCost = null;
              };
              forge.runtime.workload.maxCost = lib.mkIf (workload != null) workload.maxCost;
            };
          budgetsOf =
            host:
            lib.mapAttrs (_: worker: worker.maxCostUsd) host.config.forge.runtime.settings.workers;
          budgetDefaultsToFiveDollars = lib.asserts.assertMsg (
            budgetsOf (secretsHost exampleSecretsFile (budgetModule { })) == {
              builder = 5;
              capped = 2.5;
              unlimited = null;
            }
          ) "the runtime config must carry a worker's budget in USD: 5 when nothing is set, a worker's own override, and null for an unlimited worker";
          budgetGlobalDefaultConfigurable = lib.asserts.assertMsg (
            budgetsOf (secretsHost exampleSecretsFile (budgetModule { workload.maxCost = 12; })) == {
              builder = 12;
              capped = 2.5;
              unlimited = null;
            }
            && budgetsOf (secretsHost exampleSecretsFile (budgetModule { workload.maxCost = null; })) == {
              builder = null;
              capped = 2.5;
              unlimited = null;
            }
          ) "forge.runtime.workload.maxCost must set the default of every worker that does not override it, and null must make that default unlimited";
          nonPositiveBudgetFails =
            lib.asserts.assertMsg
              (
                lib.all (budget: !(evaluates (secretsHost exampleSecretsFile (budgetModule { capped = budget; })))) [
                  0
                  (-1)
                  (-0.5)
                  "5"
                ]
                && lib.all (budget: evaluates (secretsHost exampleSecretsFile (budgetModule { capped = budget; }))) [
                  0.01
                  5
                  100
                ]
              )
              "a worker budget that is not a positive number of USD must fail evaluation, rather than reaching the runner as a limit it cannot enforce";
          sshFirewall = nixos.config.networking.firewall;
          sshPort = exampleCfg.sshPort;
          tailnetInterface = tailscale.interfaceName;
          publiclyOpen =
            port: allowList:
            lib.elem port allowList.allowedTCPPorts
            || lib.any (range: range.from <= port && port <= range.to) allowList.allowedTCPPortRanges;
          sshOnlyOnTailnet =
            lib.asserts.assertMsg
              (
                sshFirewall.enable
                && lib.elem "--netfilter-mode=off" tailscale.extraUpFlags
                && lib.elem "--netfilter-mode=off" tailscale.extraSetFlags
                && !(publiclyOpen sshPort sshFirewall)
                && sshFirewall.interfaces.${tailnetInterface}.allowedTCPPorts == [ sshPort ]
                && sshFirewall.interfaces.${tailnetInterface}.allowedTCPPortRanges == [ ]
                && sshFirewall.interfaces.${tailnetInterface}.allowedUDPPorts == [ ]
                && sshFirewall.interfaces.${tailnetInterface}.allowedUDPPortRanges == [ ]
                && !(lib.elem tailnetInterface sshFirewall.trustedInterfaces)
                && lib.all (
                  name: name == tailnetInterface || !(publiclyOpen sshPort sshFirewall.interfaces.${name})
                ) (lib.attrNames sshFirewall.interfaces)
              )
              "sshPort must be open only on the tailscale interface, closed on the public firewall, with nothing else opened on the tailscale interface and the interface not trusted as a whole, and tailscaled must leave netfilter to the enabled NixOS firewall from its first login and again on every boot, so its own rules cannot accept everything arriving on the tailscale interface";
          tailnetDirect = lib.asserts.assertMsg (lib.elem 41641 nixos.config.networking.firewall.allowedUDPPorts) "public UDP 41641 must be open, so the operator's devices can connect to the box directly";
        in
        {
          example-reflects-config =
            assert hostNameMatches;
            assert keysMatch;
            assert rootLoginDisabled;
            assert rootHasNoKeys;
            assert instantiates;
            assert boxIdentityIsHostKey;
            pkgs.runCommand "example-reflects-config" { } ''
              echo "example host reflects config.example.json; root login disabled; its ed25519 host key is its sops identity" > $out
            '';

          box-utc =
            assert boxIsUtc;
            assert oldTimezoneRejected;
            assert exampleConfigsOmitTimezone;
            pkgs.runCommand "box-utc" { } ''
              echo "the box is fixed to UTC and a config.json timezone key is rejected" > $out
            '';

          box-tailnet =
            assert tailnetJoined;
            assert tailnetDirect;
            assert sshOnlyOnTailnet;
            assert workloadsOffTailnet;
            pkgs.runCommand "box-tailnet" { } ''
              echo "every box joins the tailnet as tag:forge under its config hostname with tailscale_auth_key from the runtime secrets file, with public UDP 41641 open for direct connections and SSH open only on the tailscale interface, while workloads and the builds they start reach no tailnet address and the box keeps its own DNS" > $out
            '';

          runtime-foundation =
            assert runtimeModuleComposed;
            assert runtimeUserDefined;
            assert stateDirProvisioned;
            assert runtimeInert;
            assert sandboxSupported;
            assert runtimeHomeEmpty;
            pkgs.runCommand "runtime-foundation" { } ''
              echo "forge.runtime composed and inert; forge-runtime user with an empty home and /var/lib/forge state dir provisioned; user namespaces allowed for the workload sandbox" > $out
            '';

          runtime-nix =
            assert flakesEnabled;
            assert boxDoesNotClaimKvm;
            assert operatorCanAddKvmBack;
            assert storeCollectedDaily;
            assert nixInToolset;
            assert runtimeNeverTrusted;
            pkgs.runCommand "runtime-nix" { } ''
              echo "flakes enabled box-wide; the store collected daily, deleting only generations older than 14 days; nix in the base workload toolset; forge-runtime never a trusted nix user" > $out
            '';

          runtime-runner =
            assert runnerUnitDeclared;
            assert runnerInvokesWorker;
            assert runnerSandboxed;
            assert runnerKeyFromSops;
            assert runnerKeyOnly;
            assert noOpenRouterKeyFileOption;
            assert workerHostInstantiates;
            assert relativeHarnessCommandFails;
            assert invalidEffortFails;
            assert claudeCodeDeclaredAlongsidePi;
            assert crossedPairsAndEffortsFail;
            assert providerDefaultsToOpenRouter;
            assert unknownProviderFails;
            assert anthropicTokenOnlyForSubscriptionWorkers;
            assert billingNeverSeesAnthropicToken;
            assert runnerEnvWired;
            assert runnerKnowsForgeGitSha;
            assert runnerConfigReflectsWorker;
            assert runnerDefaultEffortOmitted;
            assert hostPiIsForgePi;
            assert ghBeforeDevShell;
            assert transcriptsProvisioned;
            pkgs.runCommand "runtime-runner" { } ''
              echo "declaring a worker wires a forge-runner@ oneshot invoking forge-run with only the OpenRouter key, from a sops template" > $out
            '';

          runtime-state-retention =
            assert stateDirDescriptionMatchesRetention;
            pkgs.runCommand "runtime-state-retention" { } ''
              echo "the stateDir description says only forge-clean-up deletes run directories, agent directories age out after 14 days and transcripts are kept, matching the tmpfiles rules" > $out
            '';

          runtime-dashboard =
            assert frontendDeclared;
            assert frontendRunsAsUser;
            assert frontendSocketOnly;
            assert dashboardTimeZone;
            assert dashboardTimeZoneValidated;
            assert noDashboardPortOption;
            assert frontendSandboxed;
            assert migrateRunsBeforeDashboard;
            assert frontendOnTailnet;
            assert frontendOffTailnetWithoutTailscale;
            pkgs.runCommand "runtime-dashboard" { } ''
              echo "declaring a worker wires an always-on forge-frontend dashboard listening only on a unix socket, and served over HTTPS on the tailnet through tailscale serve" > $out
            '';

          runtime-frontier =
            assert frontierDeclared;
            assert frontierSyncs;
            assert frontierSandboxed;
            assert frontierAppFromSops;
            assert frontierCommandReadsSopsApp;
            assert frontierEnvWired;
            assert frontierPollsAtInterval;
            assert frontierPollIntervalValidated;
            assert frontierDefaultInterval;
            assert frontierConfigReflectsRepositories;
            assert noRepositoriesNoPoller;
            assert dashboardWithoutWorkers;
            assert frontierCommandInstalled;
            pkgs.runCommand "runtime-frontier" { } ''
              echo "declaring a repository wires a forge-frontier-sync timer and service with the GitHub App id from a sops template and its private key as a credential, puts forge-frontier on the path reading the same App, and runs the dashboard without workers" > $out
            '';

          runtime-dispatch =
            assert dispatchConfigReflectsWorker;
            assert dispatchConfigReflectsDefaultLimit;
            assert setGitIdentityFails;
            assert dispatchConfigReflectsMaxConcurrent;
            assert dispatchConfigReflectsReviewLimit;
            assert dispatchOrderOptions;
            assert dashboardCarriesRepositoriesFile;
            assert urgencyOrderNeedsGrading;
            assert dashboardCarriesMaxConcurrent;
            assert dashboardCarriesReviewLimit;
            assert dashboardCarriesGradingRepositories;
            assert dashboardCarriesFeedbackRepositories;
            assert dashboardCarriesQueueSettings;
            assert dispatchPassFollowsSync;
            assert dispatchPassStartsUnits;
            assert passStartsConflictResolutions;
            assert dispatchPassNamesWhatItStarts;
            assert workerOptionRefused;
            assert frontierSyncReadsAppOnDispatchHost;
            assert appCredentialsFromSops;
            assert noHandPlacedTokens;
            pkgs.runCommand "runtime-dispatch" { } ''
              echo "a repository's worker is carried into the runtime config, the GitHub App credentials come from sops, the dispatch limits reach the runtime config and the dashboard, and a dispatch pass follows every frontier sync as a hardened oneshot" > $out
            '';

          runtime-trigger-declared =
            triggerCheck "runtime-trigger-declared" "a trigger's unit template, command, dispatch pass and polkit rule exist only on a host where some repository sets its on.<trigger>" triggerUnitsExistOnlyWhenDeclared;
          runtime-trigger-hardened =
            triggerCheck "runtime-trigger-hardened" "every trigger's unit is a hardened oneshot running its own instance script in the workload slice" triggerUnitsAreHardenedOneshots;
          runtime-trigger-app-credentials =
            triggerCheck "runtime-trigger-app-credentials" "every trigger's unit loads the App id as an EnvironmentFile and reads the App private key as data" triggerUnitsGetAppCredentials;
          runtime-app-key-isolation =
            triggerCheck "runtime-app-key-isolation" "only the frontier sync, the pull request size pass, the diagnosis unit and every trigger's unit are given the App private key, and none loads it as an EnvironmentFile" appKeyNeverLoadedByOthers;
          runtime-app-key-holders =
            triggerCheck "runtime-app-key-holders" "the secretsFile description names every unit given the GitHub App private key" appKeyHoldersNamed;
          runtime-trigger-backstop =
            triggerCheck "runtime-trigger-backstop" "every trigger's unit stops past its slowest worker's timeout, and never when one is unlimited" triggerBackstopCoversSlowestWorker;
          runtime-trigger-command-path =
            triggerCheck "runtime-trigger-command-path" "a trigger's command is on the box's path only when a repository sets its on.<trigger>" triggerCommandsOnPath;
          runtime-trigger-placeholder =
            triggerCheck "runtime-trigger-placeholder" "a worker whose prompt lacks the trigger's placeholder fails evaluation, one that has it or {url} evaluates" triggerPlaceholdersRequired;
          runtime-trigger-undeclared-worker =
            triggerCheck "runtime-trigger-undeclared-worker" "a trigger naming an undeclared worker fails evaluation" triggerUndeclaredWorkersRefused;

          runtime-diagnosis =
            let
              diagnosisModule = {
                forge.runtime.harnesses.pi.command = "/run/current-system/sw/bin/pi";
                forge.runtime.workers.builder = {
                  harness = "pi";
                  model = "anthropic/claude-sonnet-4";
                  prompt = "/work-on {url}";
                };
                forge.runtime.workers.diagnoser = {
                  harness = "pi";
                  model = "anthropic/claude-sonnet-4";
                  prompt = "Look for the first wrong turn.";
                };
                forge.runtime.repositories.forge = {
                  github = "rameezk/forge";
                  on.ticket = "builder";
                };
              };
              enabled = secretsHost exampleSecretsFile (
                lib.recursiveUpdate diagnosisModule { forge.runtime.diagnosis.worker = "diagnoser"; }
              );
              unit = enabled.config.systemd.services."forge-diagnose@";
              hasCommand =
                name: host: lib.any (package: lib.getName package == name) host.config.environment.systemPackages;
              undeclared = secretsHost exampleSecretsFile (
                lib.recursiveUpdate diagnosisModule { forge.runtime.diagnosis.worker = "missing"; }
              );
            in
            assert lib.asserts.assertMsg (
              enabled.config.forge.runtime.settings.diagnosis == { worker = "diagnoser"; }
              && !(dispatchHost.config.forge.runtime.settings ? diagnosis)
              && dispatchHost.config.systemd.services ? "forge-diagnose@"
              && hasCommand "forge-diagnose" enabled
              && hasCommand "forge-diagnose" dispatchHost
              && !(workerHost.config.systemd.services ? "forge-diagnose@")
              && !(hasCommand "forge-diagnose" workerHost)
              && unit.serviceConfig.Type == "oneshot"
              && lib.hasInfix "forge-diagnose-instance" unit.serviceConfig.ExecStart
              && readsAppKeyAsCredential unit
              && isWorkloadHardened unit
              && unit.serviceConfig.Slice == "forge-workloads.slice"
            ) "workers and a managed repository must wire a hardened forge-diagnose@ oneshot in the workload slice and the forge-diagnose command";
            assert lib.asserts.assertMsg (
              !(evaluates undeclared) && lib.any (lib.hasInfix "'missing'") (failedAssertions undeclared)
            ) "a diagnosis worker that is not declared must fail evaluation";
            pkgs.runCommand "runtime-diagnosis" { } ''
              if refusal=$(${pkgs.callPackage ./infra/nix/diagnose-command.nix { }}/bin/forge-diagnose some-run 2>&1); then
                echo "forge-diagnose must refuse without a diagnosis worker" >&2
                exit 1
              fi
              echo "$refusal" | grep -q "no diagnosis worker is configured"
              echo "workers with a managed repository wire a hardened forge-diagnose@ oneshot in the workload slice and the forge-diagnose command, a diagnosis worker adds the polkit grant, and an undeclared one fails evaluation" > $out
            '';

          runtime-workload-memory =
            assert workloadsShareSlice;
            assert sharedMemoryConfigurable;
            assert daemonContinuesPastOom;
            assert removedMemoryMaxFails;
            assert malformedMemoryMaxFails;
            pkgs.runCommand "runtime-workload-memory" { } ''
              echo "the workload units and the nix daemon share forge-workloads.slice, capped at forge.runtime.workload.sharedMemoryMax, 80% of the box by default, and carry on past a kernel OOM kill; the removed forge.runtime.workload.memoryMax fails evaluation" > $out
            '';

          runtime-workload-timeout =
            assert timeoutDefaultsToTwoHours;
            assert timeoutGlobalDefaultConfigurable;
            assert malformedTimeoutFails;
            pkgs.runCommand "runtime-workload-timeout" { } ''
              echo "a worker's timeout reaches the runner in seconds: 2 hours by default, forge.runtime.workload.timeout as the global default, a per-worker override, null for unlimited, and a malformed timeout fails evaluation" > $out
            '';

          runtime-workload-backstop =
            assert setupTimeoutDefaultsToThirtyMinutes;
            assert setupTimeoutCannotBeTurnedOff;
            assert scheduledBackstopCoversSetupAndTimeout;
            assert scheduledBackstopKeepsTheWorkloadToolset;
            assert workerNamesFitUnitNames;
            assert unlimitedScheduledWorkerHasNoBackstop;
            pkgs.runCommand "runtime-workload-backstop" { } ''
              echo "a scheduled worker's runner unit stops 15 minutes past the setup timeout plus its own timeout, a null timeout leaves its units with no start timeout, and the setup timeout is 30 minutes by default and cannot be null" > $out
            '';

          runtime-workload-budget =
            assert budgetDefaultsToFiveDollars;
            assert budgetGlobalDefaultConfigurable;
            assert nonPositiveBudgetFails;
            pkgs.runCommand "runtime-workload-budget" { } ''
              echo "a worker's budget reaches the runner in USD: 5 by default, forge.runtime.workload.maxCost as the global default, a per-worker override, null for unlimited, and a budget that is not positive fails evaluation" > $out
            '';

          runtime-billing =
            assert billingDeclared;
            assert billingSettles;
            assert billingSandboxed;
            assert billingKeyFromSops;
            assert billingFiresEveryMinute;
            assert noWorkersNoBilling;
            pkgs.runCommand "runtime-billing" { } ''
              echo "declaring a worker wires a forge-billing oneshot on a one-minute timer that settles billed cost with the OpenRouter key from its own sops template" > $out
            '';

          runtime-box-sample =
            assert boxSampleWired;
            pkgs.runCommand "runtime-box-sample" { } ''
              echo "a box that serves the dashboard samples itself every minute in a sandboxed forge-box-sample oneshot without network access, and keeps the workload slice there to be read" > $out
            '';

          runtime-pr-size =
            assert prSizeWired;
            assert prSizeConfigReflectsOptions;
            pkgs.runCommand "runtime-pr-size" { } ''
              echo "declaring a repository wires a forge-pr-size oneshot on its own timer holding the GitHub App's key, and trackReviewableSize reaches the runtime config" > $out
            '';

          runtime-grading =
            assert gradingWired;
            assert autoMergeWired;
            assert onlyAutoMergeHoldsTheReviewerKey;
            assert autoMergeOffByDefault;
            assert autoMergeNeedsGrading;
            assert gradingConfigReflectsOptions;
            assert urgencyGradingNeedsOnlyAModel;
            assert gradingOffByDefault;
            assert autoApproveConfigReflectsOptions;
            assert gradingNeedsAJevVersion;
            pkgs.runCommand "runtime-grading" { } ''
              echo "turning grading on wires a forge-grading oneshot on a one-minute timer holding only the OpenRouter key and the App, off by default, and the model must be a Jev version id" > $out
            '';

          runtime-sqlite =
            assert sqliteWithWorkers;
            assert sqliteWithRepositories;
            assert sqliteInert;
            pkgs.runCommand "runtime-sqlite" { } ''
              echo "a host running forge.runtime ships sqlite to inspect the store; an inert host does not" > $out
            '';

          runtime-pull-deploy =
            assert pullDeployOffByDefault;
            assert pullDeployKeepsItselfRunning;
            assert pullDeployReadsRootOwnedEnvironment;
            assert pullDeployActsAsBoxApp;
            assert pullDeployRepositoryIsNotManaged;
            assert pullDeployTalksToGithub;
            assert pullDeployStatusReachesDashboard;
            pkgs.runCommand "runtime-pull-deploy" { } ''
              echo "the pull deploy is off unless enabled, survives the switch it runs, loads an environment file only root owns, refuses an operator repository that is also managed, and talks to github.com and its API by default" > $out
            '';

          forge-runner = self.packages.${system}.forge-runner;
          forge-mcp = self.packages.${system}.forge-mcp;
          home-manager-forge-mcp = pkgs.callPackage ./infra/nix/home-manager-forge-mcp-check.nix {
            inherit home-manager;
            homeModule = self.homeManagerModules.default;
          };
          frontier-command = pkgs.callPackage ./infra/nix/frontier-command-check.nix { };
          runtime-secrets = pkgs.callPackage ./infra/nix/runtime-secrets-check.nix {
            inherit (sops-nix.packages.${system}) sops-install-secrets;
            cases = [
              {
                name = "repository-without-app-id";
                host = secretsHost ./tests/fixtures/runtime-secrets-without-github-app-id.yaml repositoryModule;
                refusedKey = "github_app_id";
              }
              {
                name = "repository-without-app-private-key";
                host = secretsHost ./tests/fixtures/runtime-secrets-without-github-app-private-key.yaml repositoryModule;
                refusedKey = "github_app_private_key";
              }
              {
                name = "pull-deploy-without-box-app-private-key";
                host = secretsHost ./tests/fixtures/runtime-secrets-without-github-box-app-private-key.yaml pullDeployModule;
                refusedKey = "github_box_app_private_key";
              }
              {
                name = "pull-deploy-without-forge-app-private-key";
                host = secretsHost ./tests/fixtures/runtime-secrets-without-github-app-private-key.yaml pullDeployModule;
              }
              {
                name = "repository-without-box-app-private-key";
                host = secretsHost ./tests/fixtures/runtime-secrets-without-github-box-app-private-key.yaml repositoryModule;
              }
              {
                name = "dispatch-without-app-private-key";
                host = secretsHost ./tests/fixtures/runtime-secrets-without-github-app-private-key.yaml dispatchModule;
                refusedKey = "github_app_private_key";
              }
              {
                name = "box-without-tailscale-key";
                host = secretsHost ./tests/fixtures/runtime-secrets-without-tailscale.yaml dispatchModule;
                refusedKey = "tailscale_auth_key";
              }
              {
                name = "anthropic-worker-without-token";
                host = secretsHost ./tests/fixtures/runtime-secrets-without-anthropic.yaml anthropicWorkerModule;
                refusedKey = "anthropic_oauth_token";
              }
              {
                name = "anthropic-worker-with-token";
                host = secretsHost exampleSecretsFile anthropicWorkerModule;
              }
              {
                name = "openrouter-worker-without-anthropic-token";
                host = secretsHost ./tests/fixtures/runtime-secrets-without-anthropic.yaml dispatchModule;
              }
              {
                name = "dispatch-with-every-secret";
                host = secretsHost exampleSecretsFile dispatchModule;
              }
            ];
          };
          dashboard-assets = pkgs.callPackage ./infra/nix/dashboard-assets.nix {
            forge-runner = self.packages.${system}.forge-runner;
          };
          pi-cli-contract = pkgs.callPackage ./infra/nix/pi-cli-contract.nix {
            inherit (self.packages.${system}) forge-runner pi-coding-agent;
          };
          claude-code-cli-contract = pkgs.callPackage ./infra/nix/claude-code-cli-contract.nix {
            inherit (self.packages.${system}) forge-runner claude-code;
          };
        }
        // lib.optionalAttrs (system == exampleCfg.arch) {
          runtime-trigger-usage = pkgs.runCommand "runtime-trigger-usage" { } ''
            check_usage() {
              command=$1
              expected=$2
              shift 2
              status=0
              output=$("$command" "$@" 2>&1) || status=$?
              if [ "$status" != 2 ] || [ "$output" != "$expected" ]; then
                echo "$command $*: expected exit 2 and '$expected', got exit $status and '$output'" >&2
                exit 1
              fi
            }
            ${triggerCommandUsage}
            echo "every trigger's command exits 2 with its usage line for no arguments, a malformed repository or a number with a leading zero" > $out
          '';
        }
        // lib.optionalAttrs pkgs.stdenv.hostPlatform.isLinux {
          dashboard-browser-tests = pkgs.callPackage ./infra/nix/dashboard-browser-tests.nix {
            forge-runner = self.packages.${system}.forge-runner;
          };
        }
      );

      vmTests = forAllSystems (
        system:
        let
          pkgs = nixpkgs.legacyPackages.${system};
          exampleSecretsFile = ./tests/fixtures/runtime-secrets.yaml;
        in
        lib.mapAttrs
          (
            _: vmTest:
            vmTest.extend {
              modules = [ { defaults.nix.gc.automatic = lib.mkForce false; } ];
            }
          )
          (
            lib.optionalAttrs pkgs.stdenv.hostPlatform.isLinux {
              runtime-toolset = pkgs.callPackage ./infra/nix/runtime-toolset.nix {
                forge-runner = self.packages.${system}.forge-runner;
                sopsModule = sops-nix.nixosModules.sops;
                secretsFile = exampleSecretsFile;
                secretsHostKey = ./tests/fixtures/ssh_host_ed25519_key;
              };
              github-app = pkgs.callPackage ./infra/nix/github-app.nix {
                sopsModule = sops-nix.nixosModules.sops;
                secretsFile = exampleSecretsFile;
                secretsHostKey = ./tests/fixtures/ssh_host_ed25519_key;
              };
              workload-sandbox = pkgs.callPackage ./infra/nix/workload-sandbox.nix {
                forge-runner = self.packages.${system}.forge-runner;
                sopsModule = sops-nix.nixosModules.sops;
                secretsFile = exampleSecretsFile;
                secretsHostKey = ./tests/fixtures/ssh_host_ed25519_key;
              };
              tools-sandbox = pkgs.callPackage ./infra/nix/tools-sandbox.nix {
                forge-runner = self.packages.${system}.forge-runner;
                pi-coding-agent = self.packages.${system}.pi-coding-agent;
                claude-code = self.packages.${system}.claude-code;
                sopsModule = sops-nix.nixosModules.sops;
                secretsFile = exampleSecretsFile;
                secretsHostKey = ./tests/fixtures/ssh_host_ed25519_key;
              };
              workload-devshell = pkgs.callPackage ./infra/nix/workload-devshell.nix {
                forge-runner = self.packages.${system}.forge-runner;
                sopsModule = sops-nix.nixosModules.sops;
                secretsFile = exampleSecretsFile;
                secretsHostKey = ./tests/fixtures/ssh_host_ed25519_key;
              };
              automatic-dispatch = pkgs.callPackage ./infra/nix/automatic-dispatch.nix {
                forge-runner = self.packages.${system}.forge-runner;
                sopsModule = sops-nix.nixosModules.sops;
                secretsFile = exampleSecretsFile;
                secretsHostKey = ./tests/fixtures/ssh_host_ed25519_key;
              };
              dispatch-after-slow-sync = pkgs.callPackage ./infra/nix/dispatch-after-slow-sync.nix {
                forge-runner = self.packages.${system}.forge-runner;
                sopsModule = sops-nix.nixosModules.sops;
                secretsFile = exampleSecretsFile;
                secretsHostKey = ./tests/fixtures/ssh_host_ed25519_key;
              };
              deploy-keeps-workloads = pkgs.callPackage ./infra/nix/deploy-keeps-workloads.nix {
                sopsModule = sops-nix.nixosModules.sops;
                secretsFile = exampleSecretsFile;
                secretsHostKey = ./tests/fixtures/ssh_host_ed25519_key;
              };
              dashboard-reach = pkgs.callPackage ./infra/nix/dashboard-reach.nix {
                forge-runner = self.packages.${system}.forge-runner;
                sopsModule = sops-nix.nixosModules.sops;
                secretsFile = exampleSecretsFile;
                secretsHostKey = ./tests/fixtures/ssh_host_ed25519_key;
              };
              pull-deploy = pkgs.callPackage ./infra/nix/pull-deploy.nix {
                sopsModule = sops-nix.nixosModules.sops;
                secretsHostKey = ./tests/fixtures/ssh_host_ed25519_key;
              };
              run-directories = pkgs.callPackage ./infra/nix/run-directories.nix {
                forge-runner = self.packages.${system}.forge-runner;
                sopsModule = sops-nix.nixosModules.sops;
                secretsFile = exampleSecretsFile;
                secretsHostKey = ./tests/fixtures/ssh_host_ed25519_key;
              };
            }
          )
      );
    };
}
