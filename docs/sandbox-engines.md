# Sandbox Engines

Visor supports three sandbox engines for isolating command execution. Each engine provides different tradeoffs between isolation strength, platform support, and performance.

## Overview

| Engine | Platform | Startup Overhead | Dependencies | Isolation Model |
|--------|----------|-----------------|--------------|-----------------|
| **Docker** | Linux, macOS, Windows | ~500ms+ | Docker daemon | Full container |
| **Bubblewrap** | Linux only | ~5-50ms | `bwrap` binary | Linux namespaces |
| **Seatbelt** | macOS only | ~10-30ms | Built-in (`sandbox-exec`) | SBPL policy profiles |

All three engines implement the same `SandboxInstance` interface and are configured through the same `sandboxes:` config block. The `engine` field determines which backend handles execution.

## Quick Start

```yaml
# .visor.yaml
sandboxes:
  # Linux: use bubblewrap for lightweight isolation
  bwrap:
    engine: bubblewrap
    network: true

  # macOS: use seatbelt for native isolation
  mac:
    engine: seatbelt
    network: true

  # Any platform: use Docker for full container isolation
  docker:
    image: node:20-alpine

# Default all steps to a sandbox
sandbox: bwrap  # or mac, or docker

steps:
  lint:
    type: command
    exec: eslint src/

  build:
    type: command
    sandbox: docker  # Override: use Docker for this step
    exec: npm run build
```

## Run selected steps on a Linux machine over SSH

Add `transport` to a named Bubblewrap sandbox. Select it with the usual `sandbox: linux` on each remote step. The [example](../examples/ssh-sandbox.yaml) creates a file on Linux, reads it from a second step and then runs the last step locally. The SSH host needs no Visor, Probe or model credentials.

```yaml
sandboxes:
  linux:
    engine: bubblewrap
    network: false
    transport:
      type: ssh
      host: linux.internal.example
      user: visor
      identity_file: /run/visor/id_ed25519
      known_hosts_file: /run/visor/known_hosts
      source: /srv/approved/project
steps:
  build:
    type: command
    sandbox: linux
    exec: go build ./...
```

1. Use a dedicated non-root Linux account. Install Bash, Bubblewrap, GNU coreutils and flock. Enable unprivileged user namespaces and install the build tools on that host. Keep other users' data and host credentials off this machine. Set resource limits on the account. Bubblewrap shares the host kernel.
2. On the Visor side install OpenSSH at `/usr/bin/ssh`. Mount an unencrypted identity file readable only by the service account and a known-hosts file verified through a trusted channel. Use fixed absolute paths. The client ignores SSH config, agents and forwards. Set `port` for a nonstandard SSH port and use the matching `[host]:port` known-hosts entry.
3. Try `visor --config examples/ssh-sandbox.yaml --check report` after replacing its sample connection details. The first two steps should run on Linux. A bad pin, failed connection or unavailable sandbox must fail the remote step. Visor never retries it locally.

Each run gets a new workspace and home per named sandbox. Each command gets new namespaces and temporary storage. A workspace starts empty unless `source` names a trusted, pre-staged directory on the **remote** host. By default (`source_mode: copy`), Visor copies it once, including untracked files. Exclude secrets. Use `sandbox_checkout` below to upload a Git snapshot. There is no automatic cache synchronization or download. Use `workspace_root` to select an existing private disk directory owned by the SSH account (0700) instead of /tmp. `read_only: true` makes the workspace mount read-only.

For large, shared build dependencies set `source: /srv/approved/dependencies` and
`source_mode: readonly` under `transport`. Commands see that directory at
`/seed` through a read-only mount. The workspace starts empty and can still
receive a Git checkout. The archive importer cannot see `/seed`.
Keep the source and its parent directories under trusted operator control.
Use an absolute directory path without symlinks, separate from the workspace
root (neither may contain the other). Every job on this target can read the
entire directory. Keep it free of secrets and stable during builds.

Set `transport.exclusive: true` with a private `workspace_root` to run one command at a time across callers. A competing command returns exit status 75. Keep services that must share a lifetime in one command. The lock covers execution only. Each command still runs in a fresh namespace.

Network access defaults to off for SSH. Enabling it shares the remote host network, including its local services. Command steps forward no inherited environment and reject `env`. Templates and transforms run on the controller. Only use trusted workflows and never interpolate untrusted text directly into shell commands. Do not mount the host Docker socket. A lost connection can leave a scratch directory on the server. Use a host retention policy for abandoned workspaces.

### Keep the SSH key in a separate container

Direct SSH is the simplest choice when every process in your runner may use
the worker account. If the runner has other tools with local shell access,
put the SSH settings and key in a second container running the same Visor build.

1. Save just the `sandboxes` section of the SSH example above as
   `/etc/visor/targets.yaml` in that container. Keep `network: false`.
2. Share a private directory between the two containers. Run both under the
   same UID and mount the directory read-only in the client.
3. Start `visor sandbox-server --config /etc/visor/targets.yaml --socket /run/visor/worker.sock`.
4. In the client's workflow, replace the SSH definition with the following.

```yaml
sandboxes:
  linux:
    engine: bubblewrap
    network: false
    transport: {type: socket, path: /run/visor/worker.sock, target: linux}
```

Any process with socket access can run arbitrary commands inside the configured
offline sandboxes. Keep the socket away from untrusted clients. The server owns
the SSH destination, host pin, identity and workspace root. It does not
authenticate end users or authorize repository selection. Enforce those
policies before dispatch.

### Run concurrent workspaces on one host

By default the server accepts one workspace and returns a busy error to the
next caller. To share a worker, add this section alongside `sandboxes` in
the server's trusted YAML. The example assumes an existing target named `linux`.

```yaml
sandbox_server:
  max_concurrent: 4
  target_limits: {linux: 2}
  max_queue: 8
  queue_timeout_ms: 180000
```

This server can host four workspaces in total, including up to two for
`linux`. Other targets share the remaining capacity. Omit `target_limits`
to share all slots. Remove `transport.exclusive: true` before enabling
parallel workspaces. Use a single server per worker to enforce one total.

- Each connection owns a fresh workspace and home. Commands within one
  workspace run in order. Waiting clients hold no remote workspace.
- The oldest eligible request goes next. A full queue returns a busy error.
  A timeout or disconnect drops the request. No command is replayed.
- A slot stays occupied through cleanup. If cleanup fails only that slot
  remains unavailable. Inspect the worker before restarting the server.
- Limits are 1–128 active workspaces and 0–1024 waiting. Waiting defaults
  to 120 seconds when enabled and supports up to 900 seconds. Include
  queue time in workflow deadlines.

For CPU and memory limits set `resources: {cpu: 2, memory: 4g}` alongside
`engine` on an SSH target in the server file. Set both values. Memory uses
MiB (`m`) or GiB (`g`). This requires a Linux host with a working systemd
user manager and delegated CPU, memory and PID controllers. Visor launches
each operation in a transient scope with those ceilings and a 512-task
limit. Cleanup runs independently. Leave room for the OS and account for
disk space separately. Bubblewrap isolates files and networking but all
jobs share the host kernel and disk capacity.

For a shared budget, create a systemd user slice on the worker, enable it
and set `transport.resource_slice: visor.slice` on each SSH target using
that slice. Configure the aggregate memory and process limits in the unit.
Omit `resources` to let jobs share CPU and memory dynamically. A missing
unit prevents execution. Cleanup runs outside the slice.

With `VISOR_TELEMETRY_ENABLED=true` on the sandbox server, configure the
usual Visor trace exporter to collect `visor.sandbox.pool` spans. Monitor
`sandbox.event` and `sandbox.result` together. Admissions report queue wait
in milliseconds. Finished events report workspace lifetime including
cleanup. A nonzero command exit is counted separately since a workflow
can recover from it. Occupancy is sampled on changes and every 15 seconds.
During active work the server samples each configured slice once per
interval. CPU cores are calculated between successive samples. Missing
samples do not imply zero utilization. Pool spans include target names,
counts, timings and resource measurements. Keep target names non-sensitive.

### Stage a Git checkout for remote commands or AI

Keep the `linux` sandbox above, remove `transport.source` and `transport.source_mode` unless using a read-only seed, and install GNU tar on the remote host. To build a repository selected by the workflow, use these steps.

```yaml
steps:
  source:
    type: git-checkout
    repository: example/project
    ref: main
  prepare:
    type: command
    depends_on: [source]
    sandbox: linux
    sandbox_checkout: source
    exec: cd /workspace/source && go build ./...
  inspect:
    type: ai
    depends_on: [prepare]
    sandbox: linux
    ai:
      provider: openai
      allowedTools: [remote_read]
    prompt: Read source/go.mod with remote_read and summarize its requirements.
```

The controller checks out the repository, verifies HEAD still matches the resolved commit and streams `git archive` to `/workspace/source`. The archive excludes Git metadata, uncommitted changes and untracked files. It honors `export-ignore` and does not populate submodules. Keep secrets out of committed files. Builds run offline, so preinstall or vendor dependencies.

Set `sandbox_checkout` **once**, on the first command or AI step that needs the source. Subsequent steps reuse that named sandbox. The target must be writable, offline and able to import archives. An existing destination fails the import.

Use a literal step ID and a direct `git-checkout` dependency in the same workflow. A path returned by a child workflow, a mock, a custom `working_directory` or a `forEach` checkout cannot supply the snapshot. If the repository comes from a Liquid expression, select an `owner/repo` slug from an operator-approved list. Keep repository and ref selection under trusted workflow control.

### Stream source with the SDK

Use `SshSandbox.importArchive(stream, directory)` before the first job command when
the controller already has a trusted source snapshot. The Linux account needs
GNU tar, GNU findutils and GNU coreutils. Use a writable sandbox with networking
off. Each import gets its own offline Bubblewrap namespace and an empty staging
directory. Only that directory is mounted writable from the host.

```ts
import { createReadStream } from 'node:fs';
import { SshSandbox } from '@probelabs/visor/sdk';

const sandbox = new SshSandbox('build', config.sandboxes.linux);
try {
  // Prepare the snapshot with git archive --format=tar <reviewed-commit>.
  await sandbox.importArchive(createReadStream('project.tar'), 'project');
  const result = await sandbox.exec({
    command: 'cd project && go test ./...',
    env: {}, timeoutMs: 600000, maxBuffer: 1024 * 1024
  });
  if (result.exitCode !== 0) throw new Error('Remote tests failed');
} finally {
  await sandbox.stop();
}
```

Send a single uncompressed tar of up to 512 MiB per call. Choose a new directory
name of up to 128 ASCII letters, digits, periods, underscores or hyphens starting
with a letter or digit. Name each repository separately. Extraction preserves
executable bits and permits regular files, directories and relative symbolic
links inside that repository. An existing destination or any failed import
discards the whole job. Exclude credentials and check the exit status of any
archive producer before starting work. Keep host retention in place for a
lost connection.

### Let Probe use the remote workspace

The model runs on the controller. For an AI step select the same sandbox and an explicit API provider. Allow just the tools needed. For example, after the `prepare` step in the example use

```yaml
  explain:
    type: ai
    sandbox: linux
    depends_on: [prepare]
    ai:
      provider: openai
      allowedTools: [remote_read]
    prompt: Read platform.txt with remote_read and report the OS.
```

Add `remote_write` and `allowEdit: true` to write files. `remote_shell` also needs `allowBash: true` and allows arbitrary shell commands in the sandbox. These steps cannot reuse a local agent session or add local tools, other MCP servers or delegation. Keep orchestration in the parent. A failed transport invalidates the AI result even if the model tries to report success.

For longer builds, set `ai.remoteToolTimeoutMs` on the SSH AI step or pass
`remoteToolTimeoutMs` in the SDK's `AIReviewConfig`. For example,
`remoteToolTimeoutMs: 1200000` allows 20 minutes per remote command. The
default is 55 seconds. The value must be a whole number from 1 to 1,500,000
milliseconds (25 minutes). Tool arguments cannot extend it.

Visor gives the MCP client five additional minutes for queueing, workspace
setup and returning the result. This keeps the client timeout within Probe's
default 30-minute maximum. A lower `MCP_MAX_TIMEOUT` or a shorter enclosing
step timeout can still interrupt a call. Run long commands sequentially on
exclusive workspaces.

## Require sandboxed execution for a step

Set `require_sandbox: true` on the step that runs a provider. Pin a literal `sandbox` on that step or in the workspace default, and set `engine` explicitly on the named sandbox. The step selection takes precedence. Workflow inputs cannot redirect a required step.

```yaml
sandboxes:
  build:
    engine: bubblewrap
    network: false

steps:
  compile:
    type: command
    sandbox: build
    require_sandbox: true
    exec: go build ./...
```

A missing manager, unresolved name or unavailable engine fails the check without a host retry. Legacy workflow execution, direct `on_init` step invocations and managed providers without sandbox support reject required steps. Existing checks omit this flag by default and keep their current routing.

The requirement covers the selected provider invocation. Configure each step that needs isolation. Keep workflow definitions, hooks, mounts and environment settings under operator control. The flag alone does not isolate host-side orchestration or change an engine's network and filesystem permissions.

## Configuration

### Common Options

These options apply to all engine types:

| Field | Type | Default | Description |
|-------|------|---------|-------------|
| `engine` | `'docker' \| 'bubblewrap' \| 'seatbelt'` | `'docker'` | Sandbox engine backend |
| `network` | `boolean` | `true` | Enable/disable network access |
| `read_only` | `boolean` | `false` | Mount repository as read-only |
| `workdir` | `string` | `'/workspace'` | Working directory inside sandbox. Use `"host"` to keep the real repo path. (Docker/Bubblewrap only) |
| `env_passthrough` | `string[]` | — | Glob patterns for host env vars to forward |
| `bind_paths` | `SandboxBindPath[]` | — | Additional host paths to mount into sandbox |
| `visor_path` | `string` | `'/opt/visor'` | Where visor is mounted inside the sandbox |

### Docker-Only Options

These fields are only valid when `engine` is `'docker'` (or omitted):

| Field | Type | Description |
|-------|------|-------------|
| `image` | `string` | Docker image (e.g., `node:20-alpine`) |
| `dockerfile` | `string` | Path to Dockerfile |
| `dockerfile_inline` | `string` | Inline Dockerfile content |
| `compose` | `string` | Path to docker-compose file |
| `service` | `string` | Service name within compose file |
| `resources` | `object` | Memory/CPU limits (`memory: '512m'`, `cpu: 1.0`) |
| `cache` | `object` | Cache volume configuration |

Using Docker-only fields with `engine: bubblewrap` or `engine: seatbelt` produces a validation error.

### Bind Paths

The `bind_paths` option mounts additional host directories into the sandbox. This works with all three engines.

Each entry is a `SandboxBindPath` object:

| Field | Type | Required | Default | Description |
|-------|------|----------|---------|-------------|
| `host` | `string` | Yes | — | Host path to mount (supports `~` for home directory) |
| `container` | `string` | No | Resolved `host` path | Mount destination inside the sandbox |
| `read_only` | `boolean` | No | `true` | Mount as read-only |

```yaml
sandboxes:
  dev:
    engine: bubblewrap
    bind_paths:
      - host: ~/.gitconfig             # read-only by default
      - host: ~/.ssh                    # read-only by default
      - host: /opt/custom-tools        # read-only, same path inside sandbox
        container: /opt/custom-tools
      - host: ~/shared-cache           # writable mount
        container: /cache
        read_only: false
```

**Security note:** Host paths are validated — `..` path traversal is rejected, and container paths must be absolute.

### Host Workdir Mode

By default, the repository is mounted at `/workspace` inside Docker and Bubblewrap sandboxes. Setting `workdir: "host"` keeps the real repository path instead.

This is useful when AI agents or tools reference files by their absolute host paths — the paths remain valid inside the sandbox.

```yaml
sandboxes:
  agent-sandbox:
    engine: bubblewrap
    workdir: "host"
    bind_paths:
      - host: ~/.gitconfig
```

With `workdir: "host"`, if your repo is at `/home/user/projects/myapp`, commands inside the sandbox run from `/home/user/projects/myapp` rather than `/workspace`.

> **Note:** Seatbelt always uses the real repo path regardless of the `workdir` setting.

---

## Bubblewrap Engine

Bubblewrap (`bwrap`) provides lightweight process isolation using Linux kernel namespaces. It creates an isolated filesystem view, PID namespace, and optionally isolated network for each command execution.

### Requirements

- **Linux only** (uses kernel namespaces, which are not available on macOS/Windows)
- `bwrap` binary must be installed:

```bash
# Debian / Ubuntu
apt install bubblewrap

# Fedora / RHEL / CentOS
dnf install bubblewrap

# Arch Linux
pacman -S bubblewrap

# Alpine
apk add bubblewrap
```

### How It Works

Each `exec()` call spawns a fresh `bwrap` process with:

1. **Mount namespace**: Read-only system dirs (`/usr`, `/bin`, `/lib`, `/etc`) + writable workspace at `/workspace`
2. **PID namespace**: Sandboxed process cannot see host PIDs (`--unshare-pid`)
3. **Clean environment**: `--clearenv` strips all host env vars; only explicitly passed vars are visible (`--setenv`)
4. **Session isolation**: `--new-session` prevents terminal injection attacks
5. **Orphan cleanup**: `--die-with-parent` kills sandbox if parent dies
6. **Network isolation**: `--unshare-net` when `network: false`

### Configuration

```yaml
sandboxes:
  bwrap:
    engine: bubblewrap
    network: true        # Allow network access (default: true)
    read_only: false     # Writable workspace (default: false)
    workdir: /workspace  # Working directory inside sandbox (default: /workspace)
```

### Filesystem Layout Inside Sandbox

| Path | Access | Source |
|------|--------|--------|
| `/workspace` | Read-write (or read-only) | Host repository directory |
| `/usr`, `/bin`, `/lib` | Read-only | Host system directories |
| `/etc/resolv.conf`, `/etc/ssl` | Read-only | DNS and TLS certificates |
| `/tmp` | Read-write | Fresh tmpfs per execution |
| `/dev`, `/proc` | Minimal | Virtual filesystems |
| `~/.ssh`, `~/.aws`, `~/.config` | **Not mounted** | Not mounted by default (use `bind_paths`) |

### Security Properties

| Property | Status |
|----------|--------|
| Filesystem isolation | Commands cannot access files outside allowed paths |
| Process isolation | PID namespace hides other processes |
| Environment isolation | `--clearenv` prevents credential theft |
| Terminal injection | `--new-session` prevents TIOCSTI attacks |
| Orphan cleanup | `--die-with-parent` ensures cleanup |
| Network isolation | Optional via `--unshare-net` |
| Resource limits | Not enforced (use cgroups separately) |

### CI/CD Notes

- Works in unprivileged CI runners (no Docker-in-Docker needed)
- May need `--cap-add SYS_ADMIN` or `--privileged` when running inside Docker containers
- On non-Linux platforms, `engine: bubblewrap` will fail at runtime with a clear error

---

## Seatbelt Engine

Seatbelt uses macOS's built-in `sandbox-exec` with dynamically-generated SBPL (Seatbelt Profile Language) profiles. Unlike bubblewrap, it does not create mount namespaces — commands see the real filesystem but are restricted by ACL-style policy rules.

### Requirements

- **macOS only** (`sandbox-exec` ships with macOS)
- No additional installation needed

### How It Works

Each `exec()` call:

1. **Generates an SBPL profile** with `(deny default)` base policy and explicit `(allow ...)` rules
2. **Runs** `sandbox-exec -p '<profile>' /usr/bin/env -i KEY=VAL ... /bin/sh -c '<command>'`
3. **Resolves symlinks** via `realpathSync` (macOS uses `/var` -> `/private/var`, `/tmp` -> `/private/tmp`)
4. **Cleans environment** using `env -i` (sandbox-exec inherits parent env, unlike bubblewrap's `--clearenv`)

### Configuration

```yaml
sandboxes:
  mac:
    engine: seatbelt
    network: true        # Allow network access (default: true)
    read_only: false     # Writable workspace (default: false)
```

Note: The `workdir` field is ignored for seatbelt — commands run from the real repository path (no mount remapping).

### SBPL Profile

The generated profile follows a deny-by-default model:

```scheme
(version 1)
(deny default)

;; Process execution
(allow process-exec)
(allow process-fork)

;; System paths (read-only)
(allow file-read*
  (literal "/")
  (subpath "/usr") (subpath "/bin") (subpath "/sbin")
  (subpath "/Library") (subpath "/System")
  (subpath "/private") (subpath "/var") (subpath "/etc")
  (subpath "/dev") (subpath "/tmp"))

;; Temp and device writes
(allow file-write*
  (subpath "/tmp") (subpath "/private/tmp") (subpath "/dev"))

;; xcrun cache (macOS Xcode tools)
(allow file-write* (regex #"/private/var/folders/.*/T/xcrun_db"))

;; Workspace access
(allow file-read* (subpath "/path/to/repo"))
(allow file-write* (subpath "/path/to/repo"))  ;; omitted when read_only

;; Network (omitted when network: false)
(allow network*)

;; System operations
(allow sysctl-read)
(allow mach-lookup)
(allow signal)
```

### Filesystem Access Inside Sandbox

| Path | Access | Notes |
|------|--------|-------|
| Repository directory | Read-write (or read-only) | Real filesystem path |
| `/usr`, `/bin`, `/Library`, `/System` | Read-only | System binaries and libraries |
| `/private`, `/var`, `/etc` | Read-only | System config (symlink-resolved) |
| `/tmp` | Read-write | Temporary files |
| `~/Documents`, `~/Desktop` | **Denied** | "Operation not permitted" |
| `~/.ssh`, `~/.aws`, `~/.claude` | **Denied** | Denied by default (use `bind_paths`) |
| `~/.gitconfig`, `~/.zsh_history` | **Denied** | Denied by default (use `bind_paths`) |

### Security Properties

| Property | Status |
|----------|--------|
| Filesystem isolation | ACL-style policy blocks access to unauthorized paths |
| Process isolation | Limited (no PID namespace) |
| Environment isolation | `env -i` strips inherited vars; only explicitly passed vars visible |
| Network isolation | Optional via omitting `(allow network*)` rule |
| Resource limits | Not enforced |
| Write protection | `read_only: true` omits file-write rules for workspace |

### Known Limitations

- **No mount namespaces**: Commands see real filesystem paths (no `/workspace` remapping)
- **Git worktrees**: If the repository is a git worktree, the `.git` file points outside the repo directory. Git commands may fail because the parent `.git` directory is not in the allowed paths. Standalone git repos work fine.
- **Deprecated API**: Apple has deprecated `sandbox-exec` but it remains functional on current macOS versions. There is no replacement API for command-line use.

---

## Choosing an Engine

### Use Docker When

- You need custom runtimes, specific OS packages, or language versions
- Full container isolation is required
- Cross-platform consistency matters
- You need cache volumes for persistent caches (e.g., `node_modules`)

### Use Bubblewrap When

- Running on Linux and need fast, lightweight isolation
- CI runners don't have Docker available
- You're running many short-lived commands (the ~5-50ms overhead adds up much less than Docker's ~500ms)
- You need namespace-level isolation (PID, mount, network) without containers

### Use Seatbelt When

- Running on macOS (local development, macOS CI runners)
- You want filesystem and network restrictions without Docker
- You want near-zero setup (sandbox-exec is built into macOS)

### Mixing Engines

You can define multiple sandboxes with different engines and assign them per-step:

```yaml
sandboxes:
  fast:
    engine: bubblewrap  # Quick commands
    network: false

  full:
    image: node:20-alpine  # Heavy builds
    cache:
      paths: [node_modules]

sandbox: fast  # Default to bubblewrap

steps:
  lint:
    type: command
    exec: eslint src/         # Uses bubblewrap (fast)

  build:
    type: command
    sandbox: full              # Uses Docker (full isolation)
    exec: npm run build

  test:
    type: command
    exec: npm test             # Uses bubblewrap (fast)
    read_only: true
```

---

## Credential Propagation

All sandbox engines work with Visor's credential propagation system. The `injectGitHubCredentials()` function from `src/github-auth.ts` passes authentication via environment variables:

- `GITHUB_TOKEN` / `GH_TOKEN` for `gh` CLI
- `GIT_CONFIG_COUNT` / `GIT_CONFIG_KEY_*` / `GIT_CONFIG_VALUE_*` for authenticated `git` HTTPS access

No temp files are written and no global git config is modified, so credentials work inside any sandbox engine without special handling.

---

## Environment Variable Filtering

SSH starts with an empty environment and rejects environment forwarding. For local engines, environment variables pass through `filterEnvForSandbox()` from `src/sandbox/env-filter.ts`. This applies glob-based patterns from `env_passthrough` config and a built-in passthrough list (`PATH`, `HOME`, `USER`, `CI`, `NODE_ENV`, `LANG`).

Only filtered variables are passed into the sandbox:
- **Bubblewrap**: Via `--setenv KEY VALUE` args
- **Seatbelt**: Via `env -i KEY=VALUE` args
- **Docker**: Via `-e KEY=VALUE` args to `docker exec`

---

## Telemetry

All sandbox engines emit telemetry events:

| Event | Attributes |
|-------|-----------|
| `visor.sandbox.bwrap.exec` | `visor.sandbox.name`, `visor.sandbox.exit_code` |
| `visor.sandbox.seatbelt.exec` | `visor.sandbox.name`, `visor.sandbox.exit_code` |
| `visor.sandbox.docker.exec` | `visor.sandbox.name`, `visor.sandbox.exit_code` |

These integrate with Visor's OpenTelemetry tracing via `src/sandbox/sandbox-telemetry.ts`.

---

## Related Documentation

- [Configuration](./configuration.md) - General configuration and `sandboxes:` block
- [Security](./security.md) - Security overview and best practices
- [Command Provider](./command-provider.md) - Command execution in sandboxes
- [GitHub Authentication](./github-auth.md) - Credential propagation into sandboxes
- [Architecture](./architecture.md) - System architecture overview
