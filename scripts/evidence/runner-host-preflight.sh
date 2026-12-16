#!/usr/bin/env bash
# EI-5E.2b.2a read-only host preflight. No container/image mutations or pulls.
# Operator confirmation is not proof that the host is disposable.
set -euo pipefail
deny() { printf 'PREFLIGHT=BLOCKED reason=%s\n' "$1"; exit 1; }
[[ $# -eq 1 && "$1" == "--disposable-host-confirmed" ]] || deny "explicit_disposable_host_confirmation_required"
[[ "$(uname -s)" == Linux ]] || deny "linux_required"
uid="$(id -u)"
[[ "$uid" != 0 ]] || deny "nonroot_operator_required"
docker_bin="$(command -v docker)" || deny "docker_unavailable"
timeout_bin="$(command -v timeout)" || deny "timeout_unavailable"
socket="/run/user/$uid/docker.sock"
[[ -S "$socket" ]] || deny "local_rootless_socket_unavailable"
[[ "$(stat -c %u "$socket")" == "$uid" ]] || deny "socket_owner_mismatch"
[[ -f /sys/fs/cgroup/cgroup.controllers ]] || deny "cgroup_v2_unavailable"
scratch="$(mktemp -d)"
trap 'rm -rf -- "$scratch"' EXIT
# Explicit local socket, empty Docker config and scrubbed environment. Do not
# consult configured remote contexts or print daemon credentials/configuration.
format='{{.OSType}}|{{.CgroupVersion}}|{{.CgroupDriver}}|{{json .SecurityOptions}}|{{.MemoryLimit}}|{{.SwapLimit}}|{{.CPUCfsQuota}}|{{.PidsLimit}}'
result="$(env -i PATH=/usr/bin:/bin HOME="$scratch" "$timeout_bin" 15 "$docker_bin" --config "$scratch" --host "unix://$socket" info --format "$format" 2>/dev/null)" || deny "daemon_info_unavailable"
IFS='|' read -r os cg driver security memory swap cpu pids extra <<< "$result"
[[ -z "$extra" && "$os" == linux && "$cg" == 2 && "$driver" == systemd ]] || deny "unsupported_daemon_or_cgroup"
[[ "$security" == *'"name=rootless"'* && "$security" == *'"name=seccomp,profile=builtin"'* ]] || deny "rootless_or_builtin_seccomp_not_reported"
[[ "$memory" == true && "$swap" == true && "$cpu" == true && "$pids" == true ]] || deny "resource_controller_support_missing"
printf 'PREFLIGHT=PASSED\nLIVE_ISOLATION_QUALIFIED=FALSE\nAUTHORIZATION_GRANTED=FALSE\n'
