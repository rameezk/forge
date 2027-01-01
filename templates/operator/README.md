# Forge Operator

This repository was scaffolded from [forge](https://github.com/rameezk/forge)'s
flake template.

## In-environment commands

This repository self-loads its environment: entering the directory with
[direnv](https://direnv.net) active auto-activates the dev shell, putting the
whole standup toolchain on your path. Run `direnv allow` once to opt in.

Every command below is written in that in-environment form. If you do not use
direnv, run each one through `nix develop -c <command>` instead; nothing here
depends on the auto-activation.

On macOS, `just deploy` fails from a `nix develop` shell, because the shell's
temporary directory makes the deploy's SSH socket path too long for macOS.
Deploy through direnv, or run `nix develop -c env TMPDIR=/tmp just deploy`.

## First run

1. Fill in your config:

   ```bash
   cp config.example.json config.json
   $EDITOR config.json
   ```

   Set `sshPublicKeys` to your own key and `hostname`, `serverType`, and
   `location` to your box. The build fails if `config.json` is missing or still
   holds the example placeholder key - there is no silent fallback.

2. Track your files in git and enter the dev shell, which puts `sops`, `age`
   and the rest of the toolchain on your path. The flake evaluates only
   git-tracked files, so `config.json` is invisible until it is staged:

   ```bash
   git init
   git add -A
   direnv allow
   ```

3. Set up your tailnet, as [Tailnet setup](#tailnet-setup) describes, and keep
   both OAuth clients' credentials at hand for the next step.

4. Set up your secrets. They live sops-encrypted in `secrets/`, committed next
   to your config. `.sops.yaml` scopes who can read each file:
   `secrets/operator.yaml`, your Hetzner Cloud API token and the Tailscale
   OAuth client that deletes the box's old tailnet device, and
   `secrets/host.yaml`, the box's SSH host key, are for you only, and
   `secrets/runtime.yaml`, the Tailscale OAuth client secret, the OpenRouter
   key and the GitHub App's id and private key, is for you and the box.

   1. Create your age key at the sops default location, which is
      `$XDG_CONFIG_HOME/sops/age/keys.txt` when that is set, and otherwise
      `~/.config/sops/age/keys.txt` on Linux and
      `~/Library/Application Support/sops/age/keys.txt` on macOS. Back it up
      somewhere safe: losing it means regenerating every secret, the box's
      host key included.

      ```bash
      key_dir="${XDG_CONFIG_HOME:-$HOME/.config}/sops/age"
      [ "$(uname)" = Darwin ] && [ -z "${XDG_CONFIG_HOME:-}" ] &&
        key_dir="$HOME/Library/Application Support/sops/age"
      mkdir -p "$key_dir"
      age-keygen -o "$key_dir/keys.txt"
      ```

   2. Generate the box's host key pair in a scratch directory and print its
      age recipient:

      ```bash
      host_key_dir="$(mktemp -d)"
      ssh-keygen -q -t ed25519 -N "" -C "" -f "$host_key_dir/host_key"
      ssh-to-age <"$host_key_dir/host_key.pub"
      ```

   3. Fill in the recipients in `.sops.yaml`: replace
      `REPLACE_WITH_OPERATOR_AGE_PUBLIC_KEY` with the output of
      `age-keygen -y "$key_dir/keys.txt"`, and `REPLACE_WITH_BOX_AGE_RECIPIENT` with
      the recipient printed above.

   4. Pin the box's host key: commit its public key next to the encrypted
      private key, and write a `known_hosts` entry keyed on your `hostname`
      rather than the box's address. Every `just` command that connects to the
      installed box checks against this file, so a reinstall needs no
      `known_hosts` edits and a mismatched key fails the connection. If you
      change `hostname` later, rerun the `printf` line below:

      ```bash
      mkdir -p secrets
      cp "$host_key_dir/host_key.pub" secrets/host.pub
      printf '%s %s\n' "$(jq -r .hostname config.json)" "$(cat secrets/host.pub)" >known_hosts
      ```

   5. Create the secrets files, delete the scratch copy of the host key, and
      stage them. `sops edit` opens a new file with example content; replace
      it with `HCLOUD_TOKEN: <your Hetzner Cloud API token>`,
      `TAILSCALE_OAUTH_CLIENT_ID: <the device-deletion client ID>` and
      `TAILSCALE_OAUTH_CLIENT_SECRET: <the device-deletion client secret>` in
      `secrets/operator.yaml`, and with
      `tailscale_auth_key: <the box's OAuth client secret>` and
      `openrouter_api_key: <your OpenRouter key>` in `secrets/runtime.yaml`.
      If you declare managed repositories, also add your GitHub App's id and
      private key to `secrets/runtime.yaml`, as [The GitHub App](#the-github-app)
      describes:

      ```bash
      jq -Rs '{ssh_host_ed25519_key: .}' "$host_key_dir/host_key" |
        sops encrypt --filename-override secrets/host.yaml --input-type json --output-type yaml --output secrets/host.yaml /dev/stdin
      rm -rf "$host_key_dir"
      sops edit secrets/operator.yaml
      sops edit secrets/runtime.yaml
      git add -A
      ```

   The build fails if `secrets/runtime.yaml` is missing, lacks
   `tailscale_auth_key`, or lacks a key your workers or repositories need,
   `.sops.yaml` still holds the placeholder recipients, or `known_hosts` does
   not pin `secrets/host.pub` under your `hostname`.

5. Run the divergence guard (no cloud access required):

   ```bash
   bash tests/divergence-guard.sh
   ```

   It builds the host, plans the OpenTofu root, and asserts that the built
   host's authorized keys, the planned SSH key, and `config.json` are all
   byte-identical.

6. Commit your setup, once the guard passes. Staging again picks up any edit
   made since step 4, and the commit is the repository's first: the whole
   scaffold, including your `config.json`, `.sops.yaml`, `known_hosts` and
   `secrets/`, the encrypted secrets included. Later rotation and upgrade
   commits then hold only their own change:

   ```bash
   git add -A
   git commit -m "chore: initial operator setup"
   ```

## Standup, deploy, and teardown

A box has three commands. Standup and teardown each ask for confirmation before
they create or destroy anything. Deploy changes only the box's NixOS
configuration and runs without a prompt.

| Command         | What it does                                   | Box state                 |
| --------------- | ---------------------------------------------- | ------------------------- |
| `just standup`  | Creates a fresh box and installs forge onto it | Lost - the disk is wiped  |
| `just deploy`   | Applies a changed config to the stood-up box   | Kept                      |
| `just teardown` | Destroys the box                               | Lost - the server is gone |

Each OpenTofu call runs through `sops exec-env` on `secrets/operator.yaml`, so
your Hetzner token is decrypted only for that call and never sits in your shell.
Deleting the box's old tailnet device does the same with the device-deletion
OAuth client, which is kept from OpenTofu and never reaches the box.

Once the box is installed, your tailnet is the only way in: the box accepts SSH
on `sshPort` over the tailnet only, never from the public internet. Standup
installs over the box's public IP, since the box is not on the tailnet until
its installed system runs, and then reaches the box by its `hostname` on the
tailnet, as `just ssh` and `just deploy` always do. So your machine must be
logged in to the tailnet with MagicDNS on before you run any of them, as
[Tailnet setup](#tailnet-setup) describes.

Box state is the run store, frontier snapshot and transcripts under
`/var/lib/forge`, and the box's tailnet device under `/var/lib/tailscale`. Only
deploy keeps it. The Tailscale OAuth client secret, the OpenRouter key and the
GitHub App's id and private key are not box state: the box decrypts them from this repository on
every standup and deploy, though it uses the Tailscale secret only to join the
tailnet.

1. Stand the box up:

   ```bash
   just standup
   ```

   Standup decrypts the box's host key from `secrets/host.yaml` and installs
   it, so the box decrypts its runtime secrets on first boot with no manual
   step. If the host key cannot be decrypted, standup stops before creating
   anything.

   Standup only ever creates a fresh box. If your admin user can already log in
   to the box, over the tailnet or at its public IP, standup refuses straight
   away and points you to `just deploy`, or to teardown then standup for a fresh
   box. If an install fails part-way, just run standup again.

   The first standup runs `tofu init`, which creates
   `infra/opentofu/.terraform.lock.hcl`. That file pins the hcloud provider's
   version and checksums, so commit it with the rest of your operator
   repository.

   Every standup installs onto a clean disk, so the box joins the tailnet as a
   new device. Before installing, standup deletes any `tag:forge` device
   already named after your `hostname`, so the new box keeps that name rather
   than becoming `<hostname>-1`. If that device is still connected to the
   tailnet, it may be your running box, so standup deletes nothing and stops
   before installing, even when it could not log in to the box. It stops the
   same way if the Tailscale API refuses the deletion.

   After the install, standup waits until it can log in to the box over the
   tailnet, and fails, saying the box did not join the tailnet, if that takes
   longer than ten minutes. To wait a different number of seconds, pass it as
   `just tailnet_join_timeout=900 standup`.

2. Verify it by hand - confirm the box is reachable over SSH with your
   configured key:

   ```bash
   just ssh
   ```

   `just ssh` connects to the box by its `hostname` over the tailnet, fills in
   its SSH port and admin user, checks the box against the host key in
   `known_hosts`, and passes any extra arguments on to `ssh`.

3. Deploy config changes, such as a new or edited worker in `flake.nix`. Deploy
   runs `nixos-rebuild switch` on the box over the tailnet as your admin user,
   building on the box. It keeps the box's state, and it
   changes only NixOS: it never runs `tofu apply`, so infrastructure changes
   such as `serverType` or `location` still need teardown then standup. The flake
   sees only git-tracked files, so stage a change before deploying it:

   ```bash
   git add -A
   just deploy
   ```

   A deploy never interrupts a running workload. A dispatch or worker run in
   flight finishes on the package, configuration and secrets it started with,
   and only workloads started after the deploy run the new version. To stop one
   early, for example to get a fix to it, run `systemctl stop` on its
   `forge-dispatch@` or `forge-runner@` unit on the box: it then settles as
   interrupted.

   A deploy that breaks SSH or Tailscale has no automatic rollback; recover it
   from the Hetzner console.

4. Tear the box down when you are done. This loses the box's state:

   ```bash
   just teardown
   ```

   Once OpenTofu has destroyed the server, teardown deletes the box's device
   from the tailnet too. If OpenTofu had no server to destroy, teardown leaves
   the device alone while it is still connected, since it may be a running box
   that OpenTofu has lost track of.

## Following main

With the pull deploy on, the box follows this repository's `main` on its own:
`main` is what the box runs. Every minute it compares the commit at the head
of `main` with the commit it runs, and only when they differ does it build that
commit on the box and switch to it. On the same pass it checks where the `forge`
input's upstream is, and when forge has moved it starts the
[forge bump](#pinning-forge) itself. A hand `just deploy` of changes you have not
pushed is reverted at the next pull, so use `just deploy` to try a change before
you push it, and push it to keep it.

Enable it in `flake.nix` by passing a module to `forge.lib.mkHost`, then run
`just deploy` once, since the box cannot pull until it runs a version that has
the option:

```nix
host = forge.lib.mkHost {
  inherit configFile secretsFile;
  modules = [
    { forge.runtime.pullDeploy = { enable = true; repository = "your-org/your-operator-repo"; }; }
  ];
};
```

`repository` is this repository as `owner/name`. The option is off unless you
enable it.

The box acts on GitHub as a second GitHub App you own, the box App, not as
forge's [GitHub App](#the-github-app). An App's permissions apply to every
repository it is installed on, and the box runs this repository's `main` as
root, so forge's App, which reaches your managed repositories, is not installed
here. The box App is installed on this repository alone, and the pull deploy is
the only unit given its key. It reads this repository, which is usually
private, through an installation token narrowed to it with read access to
contents and write access to actions. So:

1. Create the box App at <https://github.com/settings/apps/new> (or under your
   organisation's settings). Give it any name, set the homepage URL to this
   repository, untick **Webhook**, and choose **Only on this account**. Set
   these repository permissions and no others:
   - Contents: read
   - Actions: read and write, so the box can start the `forge-bump` workflow
   - Metadata: read, which GitHub always grants
2. Create the App, note its **App ID**, and generate a private key.
3. Install the box App on your account or organisation and select this
   repository **only**. Do not install forge's App here. If you installed it
   on this repository earlier, remove this repository from its installation.
4. Add the id and the key to `secrets/runtime.yaml` with
   `sops edit secrets/runtime.yaml`, commit, and deploy. The build fails,
   naming the missing key, without them. You need `github_app_id` and
   `github_app_private_key` only if you also declare a managed repository:

```yaml
github_box_app_id: "<the box App ID>"
github_box_app_private_key: |
  -----BEGIN RSA PRIVATE KEY-----
  ...
  -----END RSA PRIVATE KEY-----
```

Upgrading an existing box: create and install the box App as above and add its
two secrets before you deploy the version that reads them, or the build fails.
Then remove this repository from forge's App installation. Until the box App
is installed on this repository the pull deploy cannot mint its token and
keeps running its current commit, recording the error in its status.

Whoever can push to `main` runs code as root on the box, so protect `main`
with a branch ruleset that limits who can push to it. Do not also declare this
repository in `forge.runtime.repositories`: the build fails if you do, since a
workload that could push to `main` would be running code as root.

A commit that fails to build or switch is remembered. The box keeps running its
previous commit and does not try the failed one again until `main` moves, or
until you restart the unit by hand on the box:

```bash
just ssh sudo systemctl restart forge-pull-deploy
```

The box records its deploy status in `/var/lib/forge-pull-deploy/status.json`: the
operator commit it runs (`running`), the commit at the head of `main` (`head`)
and the last switch error, if any (`error`). It also records the forge commit
locked in the operator commit the box runs (`forge`), the repository that locked
`forge` input follows (`upstream`, a fork included), that repository's head
commit (`upstreamHead`) and how many commits the box's forge is behind it
(`behind`). The upstream fields are `null` when GitHub could not be asked, which
is never a switch error. It also records the last upstream commit it started the
forge bump for (`dispatched`) and the last error looking the upstream up or
starting the bump (`bumpError`), which is `null` once a pass succeeds and is also
written to the unit's journal. `errorSince` and `bumpErrorSince` say when each error
began, kept while it lasts even if its text changes and `null` once it clears. A bump
error never stops the deploy of `main`.
Read the file with
`just ssh sudo cat /var/lib/forge-pull-deploy/status.json`, or see it on the
dashboard: every page's footer shows the forge commit with a "latest" or "N behind"
pill, plus a red "deploy failed" pill while the last switch failed, which links to
the error box under the Board's title. A box that has never pulled shows `running`
as `null` until its first switch.

A pull deploy never interrupts a running workload, for the same reason a
`just deploy` does not: a dispatch or worker run in flight finishes on what it
started with.

## Tailnet setup

Every box joins your [Tailscale](https://tailscale.com) tailnet as a device
tagged `tag:forge`, named after the `hostname` in `config.json`, and serves the
dashboard on it at `https://<hostname>.<tailnet>.ts.net`, where `<tailnet>` is
your tailnet's DNS name from the DNS page of the admin console. You set the
tailnet up once, by hand, in the
[Tailscale admin console](https://login.tailscale.com/admin). Forge never
changes your tailnet's policy or its OAuth clients.

1. Let the tailnet hold `tag:forge` devices and let you reach SSH and the
   dashboard on them. In the policy file on the Access controls page, add a
   `tagOwners` entry for `tag:forge` and an access rule for your `sshPort` and
   port 443, merging them into any `tagOwners` and `grants` you already have.
   The rule below uses the default `sshPort` of 22; if you changed it, use
   yours:

   ```json
   {
     "tagOwners": {
       "tag:forge": ["autogroup:admin"]
     },
     "grants": [
       {
         "src": ["autogroup:admin"],
         "dst": ["tag:forge"],
         "ip": ["tcp:22", "tcp:443"]
       }
     ]
   }
   ```

   A new tailnet's policy starts with a grant that lets every device reach
   every other, `{"src": ["*"], "dst": ["*"], "ip": ["*"]}`. Replace it with
   grants for what your own devices need, so that no grant has a `src` that
   matches `tag:forge` and only the grant above reaches it. The box runs
   agents and needs to reach nothing on your tailnet. As a second line, forge
   stops workloads from reaching tailnet addresses and keeps the box off the
   tailnet's DNS. With the grant above, only your tailnet's admins reach the
   box's SSH and dashboard. Anyone you add to its `src` can read every run's
   prompt, transcript and repository data on the dashboard.

2. Turn on MagicDNS and HTTPS certificates. On the DNS page, enable MagicDNS
   if it is off, then select **Enable HTTPS** under HTTPS Certificates. The
   box gets its certificate on the first visit to the dashboard, so that visit
   can take a few seconds. Every certificate is published in the public
   Certificate Transparency logs, so your box's `hostname` and your tailnet's
   DNS name become public.

3. Create the box's OAuth client. On the
   [Trust credentials](https://login.tailscale.com/admin/settings/trust-credentials)
   page, select **Credential**, then **OAuth**. Give it the `auth_keys` scope
   with write access and the `tag:forge` tag, then generate it and copy the
   client secret, which starts with `tskey-client-` and is shown only once.
   The box registers with it as a preauthorized device tagged `tag:forge`
   that is not ephemeral. The secret does not expire, and neither does the
   device's key, since the device is tagged.

4. Add the client secret to `secrets/runtime.yaml` as `tailscale_auth_key`.
   On a first run, the secrets step of [First run](#first-run) does this when
   it creates the file. In a repository that already has the file, add it
   with `sops edit secrets/runtime.yaml` and commit. A box that is not on the
   tailnet yet joins it only through `just teardown` then `just standup`,
   since deploy reaches the box over the tailnet. The build fails, naming the
   key, if it is not there:

   ```yaml
   tailscale_auth_key: <the box's OAuth client secret>
   ```

5. Create the OAuth client that deletes the box's old tailnet device. It is
   yours alone: it stays in `secrets/operator.yaml` and never reaches the box,
   so the box never holds a credential that can delete devices. On the same
   Trust credentials page, select **Credential**, then **OAuth** again. Give it
   the `devices:core` scope with write access and the `tag:forge` tag, which
   Tailscale requires for that scope, then generate it and copy both the client
   ID and the client secret. Forge deletes only a `tag:forge` device named
   after your `hostname` with it.

6. Add both to `secrets/operator.yaml`. On a first run, the secrets step of
   [First run](#first-run) does this when it creates the file. In a repository
   that already has the file, add them with `sops edit secrets/operator.yaml`
   and commit. Standup and teardown fail, naming the keys, if they are missing
   or the Tailscale API rejects them:

   ```yaml
   TAILSCALE_OAUTH_CLIENT_ID: <the device-deletion client ID>
   TAILSCALE_OAUTH_CLIENT_SECRET: <the device-deletion client secret>
   ```

7. Install Tailscale on your own machine from
   [tailscale.com/download](https://tailscale.com/download) and log in to the
   same tailnet as an admin. Once the box is stood up, it appears in the
   admin console's Machines page as `<hostname>`, and the dashboard opens at
   `https://<hostname>.<tailnet>.ts.net`.

Once the box has joined, it no longer uses the client secret, so a changed
`tailscale_auth_key` takes effect only when the box joins again, at the next
standup. It stays decrypted on the box, so if the box or its host key is ever
compromised, revoke the OAuth client on the Trust credentials page and create a
new one. If Tailscale fails on the box, neither SSH nor the dashboard is
reachable until it recovers, and the only way in is the Hetzner console.

## Opening the dashboard

Browse to `https://<hostname>.<tailnet>.ts.net` from a machine on your tailnet,
as [Tailnet setup](#tailnet-setup) describes.

Its Queue page lists what forge is running, marked Now, and the order in which
it will start what is waiting across your repositories, with a line on each
saying why it is in that place. A line marks where the review limit would be
reached: the tickets below it wait until a pull request merges or closes. A Held
group lists the work a stopped repository keeps back, unnumbered: tickets when
its last poll failed or it has no worker for tickets, and tickets, revisions and
conflict resolutions when its default branch rules are not passing or have not
been checked yet.

## Rotating a runtime secret

Edit the OpenRouter key, the Anthropic token or the GitHub App's private key with sops, commit, and deploy. The
next workload, frontier sync or dispatch uses the new value. Then revoke the
old one in OpenRouter or GitHub (for the App, delete the old private key on its settings page): every earlier version stays decryptable in
git history.

```bash
sops edit secrets/runtime.yaml
git commit -am "chore: rotate the OpenRouter key"
just deploy
```

## Managed repositories

Declare the repositories forge manages in the same `mkHost` modules as your
workers, each keyed by a short name and naming its GitHub `owner/name`. Their
tickets must be tracked as GitHub issues:

```nix
forge.runtime.repositories.forge.github = "rameezk/forge";
forge.runtime.frontier.pollInterval = "5min";
```

A timer then polls each repository's frontier - its open issues labelled
`ready-for-agent` with no open blockers - each `pollInterval` after the
previous sync ends, and the dashboard's Work page shows it.

### Onboarding a repository

Ask an agent in this repository to onboard one: "onboard owner/name onto forge".
Entering the dev shell (`direnv allow`, or `nix develop`) links forge's operator
skills into `.agents/skills` and `.claude/skills`, so any agent that reads
either directory finds the `onboard-repository` skill. The links point into the
Nix store, are kept out of git, and follow the `forge` input, so a forge bump
updates the skills without a diff here. The skill walks the five steps: it
checks the GitHub App is installed on the repository, reports whether the
repository is ready without changing it, declares it in `flake.nix` and shows
the diff, checks the flake builds and, once you say yes, commits to `main` and
pushes for the pull deploy, then confirms through `forge-mcp`'s `repository`
tool that the repository polls and its rules pass. Register `forge-mcp` first,
as forge's README describes.

An operator repository scaffolded before the operator shell has the dev shell
spelled out by hand. Adopt the shell with one edit in `flake.nix`, replacing the
`devShells` output with:

```nix
devShells = forAllSystems (system: {
  default = forge.lib.operatorShell system;
});
```

### The GitHub App

Forge acts on GitHub as a GitHub App that you own, not as you. Its pull
requests, pushes, comments and label changes show as the App's bot account, so
you can review them like anyone else's. Create the App once, install it on the
repositories forge manages, and give the box its id and private key.

1. Create the App at <https://github.com/settings/apps/new> (or under your
   organisation's settings). Give it any name, set the homepage URL to this
   repository, untick **Webhook** since forge polls, and choose **Only on this
   account**. Set these repository permissions and no others:
   - Contents: read and write
   - Issues: read and write
   - Pull requests: read and write
   - Workflows: read and write. GitHub rejects any push that adds or changes a
     file under `.github/workflows/` without it. Forge asks for it on a
     workload's token only in a repository that sets `workflows`; see
     [Changing workflows from a workload](#changing-workflows-from-a-workload).
   - Checks: read and write, so the agent can watch a pull request's required
     checks and forge can post the `forge/risk` check run of a graded pull
     request.
   - Actions: read and write. The agent's own token holds only read, so it can
     read the logs of the checks that fail. Write is for the runner, which
     re-runs a run that failed for infrastructure reasons when the agent asks
     through `forge-rerun-ci`, and only a failed run on the head of the
     workload's own pull request, at most twice per workload. It also re-runs
     a run that GitHub has left queued with no jobs for 15 minutes, counted
     from the run's `created_at` or its latest start if that is later: it force-cancels the run, waits for it to
     complete, then re-runs it. A stalled run counts toward the same limit.
   - Commit statuses: read, so forge can read the status of a pull request's
     head commit.
   - Administration: read, so the frontier sync can read whether GitHub Actions
     may approve pull requests in a managed repository. Only the frontier
     sync's token requests it, narrowed to the one repository, and no workload
     token does.
   - Metadata: read, which GitHub always grants. Forge reads each managed
     repository's default-branch rules with it.
2. Create the App, note its **App ID**, and generate a private key. GitHub
   downloads a `.pem` file once.
3. Install the App on your account or organisation and select **only** the
   repositories forge manages. Onboarding another repository is selecting it
   in the installation. A declared repository the App is not installed on
   shows a frontier error, "the GitHub App is not installed on" that
   repository, while the others sync normally.
4. Add the id and the key to `secrets/runtime.yaml` with
   `sops edit secrets/runtime.yaml`, commit, and deploy. The build fails,
   naming the missing key, if you declare a managed repository without them:

```yaml
tailscale_auth_key: <the box's OAuth client secret>
openrouter_api_key: <your OpenRouter key>
github_app_id: "<the App ID>"
github_app_private_key: |
  -----BEGIN RSA PRIVATE KEY-----
  ...
  -----END RSA PRIVATE KEY-----
```

A private repository needs more than a public one appears to. Anyone can read
a public repository's issues, pull requests, checks and statuses without
authority, so a token with only Issues and Pull requests reads them there. On a
private repository GitHub answers 404 to a token lacking the matching
permission, so the read and write tokens also request Contents: read, Checks:
read and Commit statuses: read. They let forge read a pull request's
mergeability, its checks and its statuses on any repository, and they grant no
new write: the read-only frontier token stays read-only.

Upgrading an existing App: add **Commit statuses: read** to its repository
permissions in the App's settings, then accept the new permission on the
installation, which GitHub emails to the account owner and shows on the
installation's page. Until you do, GitHub refuses to mint tokens and the
frontier error and the dispatch failure name the permissions forge requested.

Upgrading an existing App for risk grading: change **Checks** from read to
**read and write** in the App's repository permissions, then accept the new
permission on the installation. Until you do, `forge-grading` fails to mint its
token and logs the permissions forge requested. Nothing else is affected, since
only the grading token asks for Checks: write.

Upgrading an existing App for re-runs: an App that already has **Actions** at
**read and write** needs no change. One that has only read needs write, then
accept it on the installation. Workload tokens no longer carry Actions: write;
the runner mints its own token with it when it re-runs a run for a workload.
Until the permission is on the installation, an ask to re-run a run is answered
that it could not be re-run, and nothing else is affected.

Upgrading an existing App for branch rules: add **Administration: read** to the
App's repository permissions, then accept the new permission on the
installation. Until you do, the frontier sync cannot read whether Actions may
approve pull requests, so forge refuses every managed repository and the
dashboard says its rules could not be read. Dispatch also stops for any
repository that does not yet meet [the branch rules](#branch-rules-a-managed-repository-must-have).

Forge signs a short-lived JWT with the private key and exchanges it for an
installation token that expires after an hour. It mints a read-only token for
each frontier sync, a token that can write issues, for the labels it creates
and the tickets it moves through them, and, for each dispatched workload, a token scoped to
that workload's repository alone. It renews a workload's token while the run
lasts, so a long run can still push, and it redacts every token it mints from
the transcript.

The only units given the private key, as a systemd credential, are
`forge-frontier-sync`, `forge-pr-size`, `forge-grading`, `forge-dispatch@`,
`forge-revise@`, `forge-resolve-conflicts@` and `forge-diagnose@`. The workload,
the dashboard, billing and the pull deploy are not given it: the pull deploy has
its own box App, and `forge-auto-merge` has its own Reviewer App. A workload holds
only its own repository's token, so a compromised run reaches that repository
alone, for at most an hour after it ends. Forge checks that the repository's
default branch is protected before it dispatches there, as the next section
describes. A run can change CI workflows only in a repository that sets
`workflows`.

#### Branch rules a managed repository must have

A leaked workload token must not be able to land code on a default branch, and
GitHub cannot narrow an App token to branches, so the repository's own rules
must stop it. On every frontier sync forge reads each managed repository's
default-branch rules and whether GitHub Actions may approve pull requests, and
dispatches to the repository only when all of these hold:

- The default branch requires at least one approving review.
- It requires approval of the most recent push.
- No ruleset that applies to it can be bypassed by forge's App.
- GitHub Actions cannot approve pull requests (Settings, Actions, General,
  Workflow permissions).

Set the first three in a ruleset on the default branch. A repository that fails
any rule, or whose rules forge cannot read, gets no new dispatches, revisions
or conflict resolutions until a later sync finds it passing. It stays
declared, and work already running is not stopped. The sync log and the
dashboard name the repository and each failing rule.

A private repository needs GitHub Pro on a personal account, or Team on an
organisation, for its rules to exist and be readable. On GitHub Free, GitHub
answers 403 and forge refuses the repository, so upgrade, make it public, or
stop managing it.

Keep a managed repository's Actions secrets only in environments limited to its
default branch (ADR-0108). Forge does not check this: a secret available to every branch
is available to a workflow that a leaked token pushes on another branch.

#### Moving off the two personal tokens

Earlier versions read `github_token` and `github_write_token`, two
fine-grained personal access tokens. Nothing reads them now. To migrate:

1. Create and install the App as above.
2. Add `github_app_id` and `github_app_private_key` to `secrets/runtime.yaml`
   and remove `github_token` and `github_write_token`.
3. Deploy, then revoke both personal tokens on GitHub: every earlier version
   stays decryptable in git history.

No forge service can read the decrypted secrets on the box; each gets only
what it uses, from systemd. A workload's agent runs in a sandbox that sees
neither the secrets nor any other process, so it holds only what forge hands
it: the OpenRouter key, and its repository's installation token on a dispatch.

To see the frontier live, without waiting for the next poll, run
`forge-frontier list` on the box as the `forge-runtime` user. It queries GitHub
with the App and writes nothing:

```bash
just ssh sudo -u forge-runtime forge-frontier list
```

### Dispatching a ticket

Name a repository's ticket worker with `on.ticket` to run its tickets. The
worker's prompt is written the way you would type it locally, with `{repo}`
(the repository's `owner/name`), `{issue}` (the ticket's number) and `{url}` (its URL) filled in
for each ticket. It must hold `{issue}` or `{url}`, or the host does not
evaluate:

```nix
forge.runtime.workers.builder = {
  harness = "pi";
  model = "z-ai/glm-5";
  prompt = "/work-on {url}";
};
forge.runtime.repositories.forge = {
  github = "rameezk/forge";
  on.ticket = "builder";
};
```

Every commit a dispatched workload makes is authored by the GitHub App's bot,
`<app-slug>[bot]` with its `users.noreply.github.com` email, as author and
committer, so everything forge leaves on GitHub links to one account. Forge
looks the identity up from the App, and `dispatch.gitIdentity` was removed: a
config that still sets it does not evaluate, so drop it. Rework counts the
commits on a pull request not authored by the App.

Label a ticket `forge:ready` and forge dispatches it by itself. Straight after
every frontier sync, a dispatch pass starts a `forge-dispatch@` unit for each
frontier ticket labelled `forge:ready`, oldest first. A ticket labelled
`forge:ready` that still has open blockers is queued: the Work page shows it as
queued, and the first sync after its last blocker closes dispatches it. So to
queue a whole spec, label all of its tickets.

`forge.runtime.dispatch.maxConcurrent`, 1 by default, limits how many
dispatched workloads run at once across every repository, and tickets from the
same repository may run in parallel. A ticket over the limit stays
`forge:ready` until a pass after one of the running workloads finishes. The
pass may start only `forge-dispatch@` units of repositories that declare
`on.ticket` and `forge-revise@` units of repositories that declare
`on.feedback`, which polkit allows the forge-runtime user and nothing else,
together with the `forge-resolve-conflicts@` units of repositories that declare
`on.conflict`.

`forge.runtime.dispatch.maxOpenPullRequests`, 5 by default, is the review
limit: the most dispatches forge may have in flight or awaiting review across
every repository, counting running dispatches plus the open pull requests
forge's App opened for them. At the limit the pass starts no new dispatch and
logs each `forge:ready` ticket that waits, while revisions and conflict
resolutions keep running. A pull request stops counting once the frontier sync
records it as merged or closed, and one turned back into a draft still counts.
Set it to `null` to turn the limit off.

To dispatch a ticket straight away rather than waiting for the next sync, run:

```bash
just ssh sudo forge-dispatch forge 113
```

Forge refuses a ticket that is not on the frontier or not labelled
`forge:ready`, and refuses to start a workload beyond `maxConcurrent`, or a
dispatch beyond `maxOpenPullRequests`, however the ticket was dispatched. It
also refuses a ticket whose latest `forge:ready`
was not applied by a maintainer, a person with `write` or `admin` permission
on the repository: it swaps `forge:ready` for `forge:failed` and comments that
a maintainer must re-approve the ticket. A maintainer applying `forge:ready`
again approves it. Otherwise it claims the ticket by replacing `forge:ready` with
`forge:running`, clones the tip of the repository's default branch into a
fresh run directory and runs the worker there. The clone and the workload
authenticate to `https://github.com` with an installation token for the
repository, through a git
credential helper set only in their environment, so private repositories
clone too, and the agent can push and open pull requests with `gh`. The
helper and `gh` read the token from a file the sandbox binds read-only, so the
workload's environment never holds it, and forge replaces it before it
expires. Nothing
is written to the workload's HOME or the checkout's `.git/config`, and
scheduled workers get no identity, helper or token. The workload loads the
checkout's `.claude/skills`, `.agents/skills` and `.pi/skills`, its root
`AGENTS.md` (or `CLAUDE.md`), and `.pi/SYSTEM.md` and `.pi/APPEND_SYSTEM.md`,
and it is told that no human will answer. pi never trusts the checkout, so the
rest of its pi config, `.pi/settings.json`, `.pi/mcp.json`, `.pi/extensions`,
`.pi/prompts` and `.pi/themes`, is not loaded, and the run output warns about
each one the checkout has. A leading `/<name>` in the prompt runs the
checkout's skill of that name, and the run fails before the harness starts if
there is none. The Runs page shows the repository and ticket of each
dispatched run.

A managed repository's skills must meet one contract, whatever they are: by
the time the run ends, it has left a ready pull request, not a draft, from a
branch of the repository itself that closes the ticket, with every required
check green. Forge does not care how a skill gets there, for example by opening
a draft and marking it ready once its checks pass. When the run ends, forge
asks GitHub for the open pull request that closes the ticket, ignoring pull
requests from forks or other repositories, and reads whether it is a draft and
the required checks on its head commit, using GitHub's own required-check flag.
A skipped required check counts as passing, checks that are not required are
ignored, and a repository with no required checks is done as soon as its pull
request is ready. The ticket becomes `forge:done` only when the run succeeded,
the pull request is ready and every required check is green. Anything less
becomes `forge:failed`, and a skill that ends its run while a required check is
still running fails. The Work page shows each ticket's dispatch state, and for
a failed ticket its reason, linked to its run: the run errored, including one
that errored after leaving a pull request, it ended without a pull request
(with the agent's final message), the pull request is still a draft, a named
required check failed, a named required check is still pending, the skill was
not found, the run was interrupted, or it was stopped for exceeding its timeout
or budget. Each dispatch moves a ticket
labelled `forge:running` that no live dispatch is working on to `forge:failed`
as interrupted, and moves one whose dispatch already ended to the label of its
recorded outcome. To retry a ticket, label it `forge:ready` again. Each time a
dispatch settles as failed, whatever the reason, forge also posts one comment on
the ticket, "Forge could not finish this ticket. Details are on the forge
dashboard.", with no link, and the agent is not asked to comment when it is
blocked or has a question; the reason or question is on the dashboard. The labels
and that comment are the only things forge writes to a ticket. On a host that
dispatches, each
frontier sync also makes sure every declared repository has the four `forge:*`
labels, with their fixed descriptions and colours.

### Revising a pull request

Name a repository's feedback worker with `on.feedback`, beside `on.ticket`, to
have a person's review of a pull request acted on. Its prompt is a template
like the ticket worker's, filled in for each pull request with `{repo}` (the
repository's `owner/name`), `{pr}` (the pull request's number), `{url}` (its
URL) and `{branch}` (its head branch). It must hold `{pr}` or `{url}`, or the
host does not evaluate. Forge hands the worker only the pull request's
identity: the prompt, or the skill it starts with, reads and judges the
feedback.

```nix
forge.runtime.workers.reviser = {
  harness = "pi";
  model = "z-ai/glm-5";
  prompt = "/address-feedback {url}";
};
forge.runtime.repositories.forge = {
  github = "rameezk/forge";
  on.ticket = "builder";
  on.feedback = "reviser";
};
```

A host with a repository that declares `on.feedback` must provide
`github_app_id` and `github_app_private_key`, as for `on.ticket`.

Feedback starts a revision without anyone running a command. Forge watches the
open pull requests its App authored in repositories with `on.feedback`, drafts
included: watching starts when the App opens the pull request, stops when it is
merged or closed, and resumes if it is reopened. Feedback is a review or a
conversation comment written by a maintainer, a person whose permission on the
repository is `write` or `admin`, however it was granted, a team included; the
App and other bots, outsiders and read-only collaborators give none. A review
with no body and no inline comments is not feedback. Each frontier sync records
feedback newer than the pull request's cursor, the newest feedback a revision
started from, and the dispatch pass starts a revision once the newest new
feedback has been quiet for `forge.runtime.feedback.quietPeriod` (default
`"10min"`, a time span in the format of `workload.timeout`), a slot is free in
the `dispatch.maxConcurrent` pool, and no workload is live on the pull request,
the dispatch that opened it included. A review followed by a comment becomes
one revision, and a revision therefore starts within roughly the quiet period
plus the `frontier.pollInterval` of feedback being left.

Forge acknowledges feedback long before that: within one
`frontier.pollInterval` of a maintainer leaving it, the App adds a 👀 reaction
to each review summary with a body, inline review comment and conversation
comment newer than the pull request's cursor, including feedback left while a
revision runs. A 👀 means forge has seen the comment and the next revision will
act on it. It stays once the revision has answered, never counts as an answer,
and is put back by the next sync if a person removes it. Forge reacts with its
own installation token, which can write issues and pull requests and is used
for nothing else; the App installation already grants both. A refused reaction
is logged and fails the sync, and the next sync retries it. Lower
`frontier.pollInterval` for faster acknowledgements.

Feedback is consumed when a revision starts, so a failed revision is never
retried automatically, and feedback that arrives during a revision waits for
the next one. Leave new feedback to start another, or run `forge-revise`.

To revise a pull request by hand, covering all feedback since the last
successful revision and without waiting out the quiet period, run:

```bash
just ssh sudo forge-revise forge 143
```

Forge clones the pull request's head branch into a fresh run directory and
runs the feedback worker there, so a commit it pushes lands on that branch.
The skills, project instructions and devShell come from the branch, not the
default branch, and a leading `/<name>` in the prompt runs the branch's skill
of that name, failing the revision before the harness starts if the branch has
none. The revision records the branch's head at its start as its base commit.
It is refused for a pull request that is not open or whose branch is on a fork.
The worker therefore runs whatever skills and instructions the branch holds,
with the write token available to it, so `forge-revise` trusts everyone who can
push a branch of the repository.

The revision is told that a person reviews the pull request. Where the
feedback settles a confirmation a skill asks for, it proceeds; otherwise it
asks its question as a reply on the pull request and ends its run at once,
without waiting or polling for an answer. Forge itself writes nothing to
GitHub for a revision: no labels, reactions or comments. Pushes and replies
are the worker's.

A pull request has at most one live workload: `forge-revise` refuses it while
a revision or conflict resolution of it is running or the dispatch that opened
it still is, and says which. Revisions share `dispatch.maxConcurrent` with dispatches, so one is
also refused while that many workloads run. The worker's timeout and budget
apply as for any worker. A revision's outcome is its workload's end state, and
it appears on the Runs page beside its repository and pull request.

### Resolving merge conflicts on a pull request

Name a repository's conflict worker with `on.conflict`, beside `on.ticket` and
`on.feedback`, to have a pull request that conflicts with the default branch
brought back to mergeable. Its prompt is a template filled in as for
`on.feedback`, and must hold `{pr}` or `{url}`, or the host does not evaluate.
The worker must be declared, or the host does not evaluate either.

```nix
forge.runtime.workers.resolver = {
  harness = "pi";
  model = "z-ai/glm-5";
  prompt = "/git-pr-resolve-conflicts {url}";
};
forge.runtime.repositories.forge = {
  github = "rameezk/forge";
  on.ticket = "builder";
  on.conflict = "resolver";
};
```

A host with a repository that declares `on.conflict` must provide
`github_app_id` and `github_app_private_key`, as for `on.ticket`.

Nobody has to run a command. Each frontier sync records, for every open pull
request forge's App authored, drafts included, whether GitHub reports it as
conflicting, its head sha and the default branch's head sha. The dispatch pass
starts a conflict resolution for a conflicting pull request whose repository
declares `on.conflict` when it has no live dispatch, revision or conflict
resolution and a slot is free in the shared `dispatch.maxConcurrent` pool. Only
a conflicting state triggers: a pull request that is mergeable, or merely
behind the default branch, or whose mergeability GitHub has not computed yet,
is left alone, and a later sync picks it up once GitHub has. Pull requests
authored by people are never touched. Where a revision is also due on the
pull request, the conflict resolution starts first and the revision waits
until it ends.

Each attempt is keyed on the pair of the pull request's head sha and the
default branch's head sha. Once a conflict resolution has run for a pair,
however it ended, the dispatch pass does not start another for that pair, so a
failed attempt is not retried by itself. A new commit on either branch makes a
new pair and so a new attempt, and `forge-resolve-conflicts` starts one by hand
whatever the pair.

To resolve the conflicts on a pull request by hand, run:

```bash
just ssh sudo forge-resolve-conflicts forge 143
```

Forge clones the pull request's head branch into a fresh run directory, records
its head as the base commit, and trial-merges the default branch at its current
sha. A clean merge ends the conflict resolution ok without starting the worker,
and nothing is pushed: GitHub's conflicting flag was stale. A conflicting merge
is aborted and the worker starts, with the prompt followed by the pull request,
the default branch, the sha it must merge and the files that conflicted, so the
transcript shows exactly what it was told. The worker merges that sha into the
branch and pushes, and never rebases or force-pushes. As for a revision, the
skills, project instructions and devShell come from the branch, and a leading
`/<name>` in the prompt runs the branch's skill of that name, failing the
conflict resolution before the harness starts if the branch has none.

After a successful run forge reads the pull request itself. The conflict
resolution is ok only when the pull request's head contains the sha it was
given, GitHub no longer reports the pull request as conflicting with that sha,
and every required check on that head is green, a skipped one counting as
green; otherwise it fails and records which condition was not met, naming a
red or pending check. The worker must therefore end only once the required
checks on its new head are green. The default branch moving on during the run
is not a failure. A conflict resolution ends
ok, error, exceeded or interrupted, as a revision does, and any outcome other
than ok leaves the pull request open and untouched: forge writes no comment,
label or close.

`forge-resolve-conflicts` is refused, before the harness starts, for a pull
request that is not open, whose branch is on a fork, or that has a live
dispatch, revision or conflict resolution, and while `dispatch.maxConcurrent`
workloads are running. It says which. A live conflict resolution counts toward
that limit and holds off a revision of the same pull request, whether started
by the dispatch pass or by `forge-revise`. Its run appears on the Runs page
beside its repository and pull request.

### Diagnosing a failed workload

Name a worker in `forge.runtime.diagnosis.worker` and the dispatch pass starts
a diagnosis of each failed dispatch, revision or conflict resolution whose
failure does not explain itself. The diagnosis shows on the dashboard only.

To diagnose a run by hand, including one that failed before diagnoses existed,
run, on a box that declares workers and a managed repository:

```bash
just ssh sudo forge-diagnose <run>
just ssh sudo forge-diagnose <run> --worker <name>
```

`--worker` picks a worker other than the diagnosis worker, for example one on a
different model. Without `--worker` and without a diagnosis worker, the command
refuses and starts nothing. It needs the run's transcript to still exist and is
refused for a run that is itself a diagnosis, for a run that is not a dispatch,
revision or conflict resolution, and while another diagnosis of the run is
running.

Each re-run adds a diagnosis and keeps the earlier ones. The failed run's page
shows the latest and lists the earlier ones, and counts drawn from diagnoses
use only the latest per failed run. A failed re-run is never diagnosed itself.

### Changing workflows from a workload

A workload's token carries Workflows: write only in a repository that sets
`workflows`, which is off by default:

```nix
forge.runtime.repositories.forge.workflows = true;
```

Without it, GitHub refuses a workload's push that adds or changes a file under
`.github/workflows/`, and a ticket that needs a workflow change fails at push.
Either opt the repository in or make that change by hand. The App installation
keeps Workflows: write, so opting in needs no change on GitHub.

Opting in lets a workload, and anyone holding its leaked token, push a workflow
that runs at once on its branch with every repository-level Actions secret.
Opt in only a repository whose default branch meets the branch rules of
ADR-0105: it requires at least one approving review and approval of the most
recent push, forge's App cannot bypass it, and GitHub Actions cannot approve
pull requests in the repository.

### Grading a pull request's risk

Forge can grade how much careful review each pull request it opens needs.
Jev, TypeSafe's classification model, judges the pull request's head commit on
four levels (`trivial`, `low`, `moderate`, `high`), with a probability per level
and a confidence, and forge's App posts the result as a `forge/risk` check run
on that commit. The check run always concludes neutral and is never required, so
it advises the reviewer and cannot gate a dispatch or a merge. The pull request
also carries a `forge:risk-<level>` label, plus `forge:risk-uncertain` when the
grade is uncertain, so you can filter pull requests by risk. The labels come off
as soon as the pull request gets a new head and return once that head is graded;
they only display the grade, which forge keeps in its own store.

```nix
forge.runtime.grading.model = "typesafe/jev-1.13";
forge.runtime.repositories.forge.grading = true;
```

Grading is off for a repository until you set `grading`, and
`forge.runtime.grading.model` must then name a Jev version id, never
`jev-latest` and never a dated snapshot. Changing the model, or forge changing
the question it asks, starts a new grading cohort: each grade is stored with its
grading fingerprint. A grade below `forge.runtime.grading.confidenceThreshold`,
0.6 by default, is uncertain, and its check run names the runner-up level beside
the most likely one.

The `forge-grading` service runs every minute on its own timer and holds only
the OpenRouter key and forge's App. It grades each forge pull request that is
ready and has no dispatch, revision or conflict resolution running on it, once
per head commit, and turning grading on grades the repository's open forge
pull requests on the next pass. Human pull requests are never graded. Jev sees
the ticket, its parent spec, the changed files with their line counts and the
diff with lockfile and generated-file content left out, and never the pull
request's title, body or commit messages. A grade's cost is billed to your
OpenRouter account and counts against no workload's budget. The App needs the
**Checks: read and write** permission; see [the GitHub App](#the-github-app).

The same service grades the urgency of every approved ticket of every managed
repository once `forge.runtime.grading.model` is set, with no per-repository
opt-in (ADR-0117). A ticket is graded when it gets `forge:ready` and again when
its title or body changes. Jev reads the ticket and its parent spec, titles,
bodies and maintainers' comments only, plus the repository's optional free-text
description:

```nix
forge.runtime.repositories.forge.description = "The runtime that dispatches agents for every other repository on this box.";
```

It answers `critical` (something live is broken or losing data now), `high` (a
defect users can hit, or work blocking other people), `normal` (planned feature
or improvement work) or `low` (cleanup, docs or nice-to-have work). Forge labels
the ticket `forge:urgency-<level>`, plus `forge:urgency-uncertain` when the
confidence is below `forge.runtime.grading.confidenceThreshold`, swaps the
labels on a regrade and leaves them after dispatch. The grade does not change
the dispatch order yet, which stays oldest first. A failed urgency call is
retried like a failed risk grade.

When grading produces no level, the head's `forge/risk` check run and its Board
badge say why, and the Board's grading status line shows when grading last
succeeded and, while it is failing, the category and latest message, flagged in
red for a setup problem. A temporary failure (a network error, a timeout, a
rate limit or a server error), a setup failure (OpenRouter rejects the key,
reports no credits or no longer has the model) and a bug (any other rejected
request) are retried on a backoff that doubles from 30 seconds up to an hour. A
refusal from Jev and input that does not fit its context window are never
retried for that head commit. Text over about 32,000 bytes runs in Jev's
long-context mode with no extra request header. A failure never blocks or
changes a dispatch, a revision or a conflict resolution, and never counts
against the review limit.

## Reviewable size

Forge measures every ticket pull request it opened once the pull request
closes, merged or not (ADR-0134). `forge-pr-size` runs on its own timer, apart
from dispatch and grading, and needs only the GitHub App. It fetches the pull
request's base and final head into a clone it keeps under the state directory
and records the changed lines with lockfiles, generated files and recorded test
data left out (the reviewable lines), and those lines apart, with whether it
merged and the number of top-level checklist items under its ticket's
acceptance-criteria heading.

Only ticket pull requests forge opened are measured, so pull requests opened by
hand, docs pull requests and dependency bumps never are. There is no backfill:
a repository is measured only for pull requests that close after the pass first
ran for it. It is on by default, and one repository can opt out:

```nix
forge.runtime.repositories.forge.trackReviewableSize = false;
```

Off, the pass stops measuring the repository from its next run and keeps the
rows already recorded. Turning it on again starts from the next run, so pull
requests that closed meanwhile are never measured.

Recorded test data is counted apart from the reviewable lines. Forge's default
patterns are `fixtures/`, `__fixtures__/`, `testdata/`, `cassettes/` and
`*.snap`. A repository adds globs to them and can never remove one:

```nix
forge.runtime.repositories.forge.testDataPaths = [ "recordings/" ];
```

## Auto-merge

Forge's Reviewer App approves and merges a forge pull request graded trivial or
low, so it lands without a person (ADR-0115, ADR-0116). It is off for a
repository until you opt it in, and no repository is treated specially:

```nix
forge.runtime.repositories.forge.grading = true;
forge.runtime.repositories.forge.autoMerge = true;
```

`autoMerge` needs `grading` on for the repository. The `forge-auto-merge`
service runs every minute on its own timer. For each pull request whose current
head is graded trivial or low and not uncertain, it checks that the pull
request is not a draft, has no forge workload running on it, has every required
check green and has no open feedback and no unresolved review thread. Three
gates do not depend on the model, so a crafted diff cannot land whatever Jev
says: the pull request touches no protected path, changes at most 300 lines
(additions plus deletions), and every changed file's content was in Jev's
input, so a lockfile or generated file never auto-merges. It then
approves it as the Reviewer App and squash merges it pinned to the head commit
it checked, so a push after its check makes the merge fail rather than land the
new head. The Reviewer App comments with the grade, the head commit and the
gates it passed, and the grade settles as `auto-merged`, which counts neither
for nor against it. To stop all auto-merge in a repository, set `autoMerge`
back to false.

Forge ships a default list of protected paths: CI workflows, nix and flake
files, infra, agent instructions (`AGENTS.md`, `CLAUDE.md`, `.claude`) and
skills, secrets and sops files, and dependency manifests and lockfiles. A
repository adds globs to it and can never remove one, and may raise or lower
the size cap:

```nix
forge.runtime.repositories.forge.protectedPaths = [ "billing/**" ];
forge.runtime.repositories.forge.autoMergeSizeCap = 500;
```

A maintainer can stop forge auto-merging a single pull request by applying
`forge:hold` to it, which frontier sync creates in every managed repository.
While the label stands the pull request is not approved or merged, and the Board
marks its card in reviewing with a `held` pill. Removing the label makes it
eligible again. A hold counts only when a maintainer, a person with write
access, applied it: forge removes a `forge:hold` anyone else applied, and the
pull request then auto-merges as if it was never held. There is no timed delay
before an auto-merge, so apply the hold before the pass reaches the pull
request.

The Reviewer App is a third GitHub App you own. Only `forge-auto-merge` holds
its key, and neither a workload, the runner, the frontier sync, the grading
service nor the pull deploy can read it. Its approval has to satisfy your
default branch ruleset's required approvals together with approval of the most
recent push, because forge's App authors every forge pull request and cannot
approve its own. Never give the Reviewer App a bypass of the ruleset.

1. Create the Reviewer App at <https://github.com/settings/apps/new> (or under
   your organisation's settings). Give it any name, set the homepage URL to
   this repository, untick **Webhook**, and choose **Only on this account**.
   Set these repository permissions and no others:
   - Issues: read and write
   - Pull requests: read and write
   - Contents: read and write
   - Checks: read and write
   - Commit statuses: read
   - Metadata: read, which GitHub always grants
2. Create the App, note its **App ID**, and generate a private key.
3. Install it on every repository that sets `autoMerge`.
4. Add the id and the key to `secrets/runtime.yaml` with
   `sops edit secrets/runtime.yaml`, commit, and deploy. The build fails,
   naming the missing key, without them:

```yaml
github_reviewer_app_id: "<the Reviewer App ID>"
github_reviewer_app_private_key: |
  -----BEGIN RSA PRIVATE KEY-----
  ...
  -----END RSA PRIVATE KEY-----
```

Upgrading an existing Reviewer App: change **Checks** to read and write and
add **Issues** at read and write in its repository permissions, then accept the
new permissions on each installation. Issues lets it close the tickets an
auto-merged pull request closes.
Until you do, the repository shows a Reviewer App rule failure naming the
permission and `forge-auto-merge` merges nothing there.

The Insights Risk tab shows `auto-merged` as a count of its own, outside the
held up rate, and the Board's done column marks an auto-merged ticket with an
`auto-merged` pill.

## The box's readings

The Insights Box tab shows four readings, each with its last hour: CPU,
workload memory, disk space and inodes. Workload memory is what running
workloads and Nix builds are using against the limit they share,
`forge.runtime.workload.sharedMemoryMax`, and the reading also says how much the
whole box uses. Cached files the kernel can drop are left out of both. CPU is
the average since the sample before. The disk readings give the share free on
the state directory's file system, amber below 15% and red below 10%.
`forge-box-sample` records them every minute, and samples older than 30 days are
deleted. The readings are marked as old when the last sample is more than 5
minutes old.

Below the readings, the tab charts the CPUs busy, then memory, with workloads
and Nix builds stacked against the limit they share and a line for the whole
box. Both share one time axis. It covers the last 24 hours unless you choose 1
hour, 6 hours, 7 days or 30 days, and the page's address keeps that choice. Each
point shows the worst value in the time it covers, from 1 minute over an hour to
2 hours over 30 days, and the lines break where samples are missing. The
readings above always show now.

## The workload sandbox

Every workload's harness, and every subagent it spawns, runs in a bubblewrap
sandbox. It sees the Nix store, `/etc`, `/bin` and `/usr` read-only, its own
run directory read-write, and a fresh `/tmp` and HOME that are thrown away
when the workload ends. The state directory, `/run` and every other process
on the box are hidden from it, and it shares the box's network. It cannot
create user namespaces of its own, so tools that need them, such as rootless
containers, do not work in a workload. Anything a workload should keep
belongs in its run directory.

The harness command must be an absolute path. It is resolved to its real path
before the sandbox starts, so a command under `/run/current-system/sw/bin`
works. Any path in the harness's extra `args` must be in the Nix store, since
the sandbox sees nothing else of the box. If the sandbox cannot start, the
workload fails with that reason, and the harness never runs unconfined.

On a host built with `forge.lib.mkHost`, `pkgs.pi-coding-agent` is the pi
forge pins, 1.0.0, patched so that it never writes its agent dir. Install that
one as the `pi` harness, as the template's example does, since the runner
passes it flags and loads skills the way that version expects.

### Nix in a workload

Every workload has `nix` on its path, with `nix-command` and `flakes` enabled
box-wide, so the agent can `nix run` or `nix build` through the box's nix
daemon, using the box's disk and network. Once a day the store is garbage
collected: profile generations older than 14 days, the box's own system
generations included, are deleted, and then every store path nothing roots,
whatever its age.

Only `forge-clean-up` deletes run directories, each one whole. Every 5 minutes
it removes the run directory of each ended dispatch, revision and conflict
resolution whose outcome is `done`, so a run directory is gone within minutes of
its work landing. It keeps every other one, such as that of a failed workload, a
diagnosis or a worker run, until 14 days after its run ended, and a directory
with no run record until 14 days after it was last changed. It never deletes a
run directory while its dispatch, revision or conflict resolution has no
outcome yet, or while its run is being diagnosed. Transcripts are kept.

Low disk storage frees run directories early. When less than 15% of the disk's
space or inodes is free, the same service deletes the oldest ended run
directories first, until 20% of both is free. It keeps any whose dispatch,
revision or conflict resolution has no outcome yet, or whose run is being
diagnosed. A failed run diagnosed after that has only its transcript. The
thresholds are fixed.

If that is not enough, and less than 10% of space or inodes is free, forge
starts no dispatch, revision, conflict resolution, diagnosis or worker run.
Work that is due waits and starts on a later dispatch pass once 10% is free. A
start by hand fails, and the unit's journal says disk storage is low. While work
is held, the dashboard's attention band says so on every page, as does the JSON
interface. Running workloads and deploys carry on.

The box does not advertise the `kvm` nix system feature, so a build that needs
it, such as a NixOS VM test, is refused at once instead of crawling under
emulation. A host that really has KVM adds it back by setting
`nix.settings.system-features` to its own list, which includes `kvm`.

`forge-runtime` is never a trusted nix user, so a workload cannot add unsigned
paths or change substituters, and cannot plant a tool for a later workload
through the store. A host that makes it trusted in `nix.settings.trusted-users`
or `nix.settings.extra-trusted-users`, by name, by one of its groups or through
`*`, does not evaluate, and neither does one that sets either setting in
`nix.extraOptions`. A nix.conf file included from elsewhere is not checked.

### Workload memory

Every running workload, with its harness, its subagents and every command they
run, and every build the nix daemon runs, deploy builds included, share one
memory budget: `forge.runtime.workload.sharedMemoryMax`, 80% of the box's
memory by default. Set it to a size such as `"6G"` or another percentage. The
rest is kept for the box's own services, so a workload can no longer take down
the dashboard, tailscale or SSH. The box has no swap.

When the budget is reached, the kernel kills commands before the harness,
whatever their size: the command broker gives every command it starts, and
everything that command starts, the highest OOM score, so the harness, the
runner and the broker outlive them. The agent sees its command exit with 137.
A build the nix daemon runs is not a command, so the kernel kills the largest
process among the builds and the workloads' other processes. The agent is told
to stop and report a required command that is killed rather than substitute
another check. The nix daemon and the workload carry on.

Because the budget is shared, a workload can lose a command to another
workload or to a build. A deploy that builds while workloads are busy can fail,
which is safe to re-run, or cause a workload's command to be killed.

Size the box for the heaviest set of workloads running at once with their
builds. A check that evaluates or builds Nix, such as `nix flake check`, can
need more memory than a cx23's 3.7 GB usable, so use a cx33 or larger for a box
that manages such a repository, and larger again for a higher
`dispatch.maxConcurrent`.

`forge.runtime.workload.memoryMax` has been removed, and setting it fails
evaluation: use `sharedMemoryMax`.

### Workload timeout

A workload may run for at most `forge.runtime.workload.timeout`, 2 hours by
default, a systemd time span of whole seconds, minutes, hours, days or weeks
such as `"90min"` or `"1h 30min"`, at most 2147483 seconds, just under 25 days. A worker overrides it with its own
`timeout`, and `null` means unlimited, either as the default or for one worker.
A malformed timeout does not evaluate. There is no per-repository timeout, and
it applies to scheduled and dispatched workloads alike.

The timeout counts from the harness's start, so checkout and devShell setup
do not use it. When it passes, forge kills the workload's sandbox at once,
the harness and every subagent with it, and ends the run as `exceeded`,
recording the timeout it ran under. Whatever the agent had not pushed is lost,
and the agent is neither warned nor told its timeout. The runner exits as for
a failure, and nothing retries the workload.

A dispatched workload that ends exceeded fails its dispatch with the reason
`exceeded`, labels the ticket `forge:failed`, and posts the fixed failure
comment on it. The
dashboard shows an amber `exceeded` pill with a callout such as "Stopped after
2h of a 2h timeout", and the Work page reads "Exceeded timeout". A running
workload's elapsed time ticks against its timeout, such as "45m / 2h", counted
from the harness's start.

### Workload budget

A workload may spend at most `forge.runtime.workload.maxCost`, 5 USD by
default, a positive number of USD. A worker overrides it with its own
`maxCost`, and `null` means unlimited, either as the default or for one worker.
A budget that is not a positive number does not evaluate. There is no
per-repository budget, and it applies to scheduled and dispatched workloads
alike.

The budget covers the whole workload, subagents included. Spend is each
generation's billed cost where OpenRouter has billed it and forge's estimate at
the model's list price otherwise, and the runner checks it after every
generation it records. A workload with a budget whose model's list price forge
cannot fetch from OpenRouter at start is refused before the harness starts and
spends nothing, and its run ends `error`. A generation that has neither a billed
cost nor an estimate, such as one that used cache tokens of a model with no
cache price, ends the workload exceeded, since forge cannot tell what it cost.
A free model, one whose input and output list prices are both 0, is exempt: forge
prices its missing cache prices at 0.

When spend passes the budget, forge kills the workload's sandbox at once, the
harness and every subagent with it, and ends the run `exceeded` on its budget,
recording the budget it ran under. Because spend is checked between
generations, a workload can overshoot its budget by the generations in flight
when it is checked, and by more when subagents run concurrently. The agent is
neither warned nor told its budget, and nothing retries the workload. A
dispatched workload that ends exceeded fails its dispatch as described above.

The dashboard shows a running workload's spend against its budget, such as
"$3.20 / $5". An exceeded run has an amber `exceeded` pill with a callout such
as "Stopped at $5.21 of a $5 budget", and the Work page reads "Exceeded
budget".

### Running a worker on a Claude subscription

A worker draws on your Claude subscription instead of OpenRouter when it runs on
the `claude-code` harness, which takes the `anthropic` provider and Anthropic's
own model id, and `pi` takes `openrouter` only. A worker pairing a harness with
the other provider fails evaluation, as does a reasoning effort its harness does
not take: `claude-code` takes `low`, `medium`, `high`, `xhigh`, `max` and
`ultracode`.

```nix
forge.runtime.harnesses.claude-code.command = "/run/current-system/sw/bin/claude";
forge.runtime.workers.builder = {
  harness = "claude-code";
  model = "claude-opus-5-5";
  prompt = "/work-on {url}";
  maxCost = null;
};
environment.systemPackages = [ pkgs.claude-code ];
```

`pkgs.claude-code` on a forge host is locked at an exact version with its
auto-updater disabled, and CI checks that the locked version still takes the
flags forge passes it.

Create a long-lived token with `claude setup-token` and store it in
`secrets/runtime.yaml` as `anthropic_oauth_token`. The secret is required only
when some worker uses `anthropic`, and only the runner receives it, as
`CLAUDE_CODE_OAUTH_TOKEN`; no `ANTHROPIC_API_KEY` reaches a run. A workload on
`anthropic` never gets the OpenRouter key, an `openrouter` workload never gets
the token, and the billing service never sees it. The token lasts about a year
and you rotate it by hand, as [Rotating a runtime
secret](#rotating-a-runtime-secret) describes.

Each run starts Claude Code with an empty config dir that is discarded after the
run, so nothing from the host's `~/.claude` is visible. Claude Code loads the
repository's own `AGENTS.md` or `CLAUDE.md`, skills, agents, settings, hooks and
MCP servers natively, and forge's instructions are appended to its system
prompt. A run gets Claude Code's native tools with permission prompts skipped,
less the tools that wait on a human; the sandbox stays the boundary.

A subscription workload is never billed. Its cost reads `subscription` on the
dashboard, and billing neither looks up nor settles its generations. Each
generation, keyed by Anthropic's request id, records its list-price equivalent:
its tokens, cache reads and writes included, at the price of the matching
`anthropic/...` entry in OpenRouter's models list. A run's page shows the total
labelled as a list-price equivalent, never as billed or estimated cost, and
shows the `claude-code` harness and the `anthropic` provider. A change of
provider starts a new cohort, whose page shows the provider.

The workload budget applies to the list-price equivalent, subagents included, and
forge also passes the same cap to Claude Code as `--max-budget-usd` as a
backstop. A budgeted subscription worker whose model has no OpenRouter entry is
refused before it starts as one that "could not be priced", and its run ends `error`; set
its `maxCost` to `null` to run it unbudgeted.

Hitting the subscription's 5-hour or weekly limit ends the run `error` with
Anthropic's message, like any provider error. Nothing pauses dispatch or falls
back to OpenRouter.

## Inspecting the run store

Runs, their generations and billed cost live in the SQLite store
`/var/lib/forge/forge.db`. To inspect them:

```bash
just ssh sudo -u forge-runtime sqlite3 -readonly /var/lib/forge/forge.db \
  "'select id, status, cost_status, cost_usd from runs order by start_time desc limit 5'"
```

## Pinning forge

`.github/workflows/forge-bump.yml` runs `scripts/forge-bump.sh`. It has no
schedule, because GitHub runs scheduled workflows only on a best-effort basis.
Instead the box starts it with `workflow_dispatch` when forge moves.

With the [pull deploy](#following-main) on, every pass of the box looks up the
head of the branch the locked `forge` input follows with `git ls-remote`, and when
that head differs from the forge commit locked on `main` it starts the workflow.
It starts it once for each new upstream commit, and again for the same commit only
if the call to GitHub failed, in which case it tries again at the next pass. A
forge commit the divergence guard rejects is not tried again until forge moves or
you run the workflow by hand from the Actions tab. A forge change should be
running on the box within about ten minutes. The lookup is unauthenticated, so it
needs the upstream to be public and the `forge` input to follow a branch. Without
the pull deploy nothing starts the workflow, so run it by hand or upgrade with
`upgrade-forge`.

The script moves the locked `forge` input to forge's latest commit, runs the
divergence guard on the bumped lock, and only if the guard passes pushes one
commit, `chore: update forge to <short-rev>`, straight to `main`. The commit body
lists the subjects of the upstream commits it pulls in. It makes no commit when
forge has not moved. When the guard fails it pushes nothing and keeps one open
issue in this repository reporting the failure, and the issue closes once a later
bump passes. The workflow needs permission to push to `main` and to write issues,
so a branch protection rule on `main` must let the workflow's token push. The
job evaluates forge's latest code with that token and the failure issue quotes
the guard's output, so follow forge only if you trust it, and pin it otherwise.

The bump never merges template files. `.forge-template-rev` records the forge
commit this repository last synced its template copies to. After each run the
script compares forge's operator template between that commit and the locked
`forge` commit, and when anything changed it keeps one open issue, "Forge's
operator template has changed", listing the changed files and the upstream diff,
updating it rather than opening another. A new required secret shows up there,
since it always comes with a README change. Merge the drift as
[Upgrading forge](#upgrading-forge) describes, which moves the marker, and the
issue closes on the next run. Set the marker once after scaffolding by writing
the locked commit to it, since an empty marker reports no drift:

```bash
jq -r '.nodes.forge.locked.rev' flake.lock >.forge-template-rev
```

To stop following forge's latest commit, pin the `forge` input to a rev by
setting its URL in `flake.nix` to the full 40-character commit, then lock it:

```nix
forge.url = "github:rameezk/forge/<commit>";
```

```bash
nix flake update forge
```

The bump leaves a `forge` input pinned to a rev alone. Do not pin with
`nix flake lock --override-input forge ...`: the lock it writes does not match
`flake.nix`, and the next bump replaces it with forge's latest commit. To follow
forge again, set the URL back to `github:rameezk/forge`.

For co-developing forge and this repository together, override the input with a
local path for a single command, which leaves the lock alone:

```bash
nix flake check --override-input forge path:/path/to/forge
```

`infra/opentofu/main.tf` pins the same forge ref for the OpenTofu module; keep
the two references in step. To co-develop against a local forge, point the module
`source` at a local path (`../../path/to/forge/infra/opentofu`) and rerun
`tofu init`.

## Upgrading forge

Updating the forge input changes the box's NixOS system and your toolchain, but
not the files this repository was scaffolded with. `justfile`, this README,
`tests/divergence-guard.sh`, `scripts/forge-bump.sh` and
`.github/workflows/forge-bump.yml` are copies of forge's template, so a new forge
version can need new copies of them, and new secrets. The forge bump reports
these changes as template drift in one open issue, and this section is how you
merge them.

1. Update the forge input, or lock it to a new commit as
   [Pinning forge](#pinning-forge) describes, and move the ref in
   `infra/opentofu/main.tf` with it if you pinned that too:

   ```bash
   nix flake update forge
   ```

2. Scaffold the template at the commit you now pin into a scratch directory,
   and list the files that differ from yours:

   ```bash
   rev="$(jq -r '.nodes.forge.locked.rev' flake.lock)"
   template="$(mktemp -d)"
   nix flake new -t "github:rameezk/forge/${rev}#operator" "$template"
   diff -rq "$template" . | grep -v '^Only in \.'
   ```

3. Copy over each file that differs and that you have not changed yourself,
   such as `justfile`, `README.md`, `tests/divergence-guard.sh`, `scripts/forge-bump.sh`
   and `.github/workflows/forge-bump.yml`. Merge
   `flake.nix`, `.sops.yaml` and `infra/opentofu/main.tf` by hand instead,
   since they hold your workers, recipients and module ref. `config.json`,
   `known_hosts` and `secrets/` are never in the template.

4. Fetch the OpenTofu module again. `tofu init` keeps the module it fetched
   first, even when its `source` tracks a branch, and this fetches modules
   only, leaving your provider lock as it is:

   ```bash
   tofu -chdir=infra/opentofu get -update
   ```

5. Add any secret the new README asks for, in the secrets step of
   [First run](#first-run). A missing runtime secret fails the build on the
   box, and a missing operator secret fails standup and teardown.

6. Move the template marker to the forge commit you scaffolded the template at
   in step 2, so the drift issue closes on the next bump:

   ```bash
   echo "$rev" >.forge-template-rev
   ```

7. Run the divergence guard, then stage and commit:

   ```bash
   bash tests/divergence-guard.sh
   git add -A
   git commit -m "chore: upgrade forge"
   ```

8. Apply the upgrade with `just deploy`, which keeps the box's state. If the
   upgrade changed how the box is reached, as the move to the tailnet did, or
   changed `infra/opentofu`, run `just teardown` then `just standup` instead,
   which loses the box's state.
