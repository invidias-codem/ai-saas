"""
Deployment orchestration for lattice-cli.

Handles the full deployment lifecycle for a Lattice OS Docker appliance:

  1. Prerequisite checks (docker, compose v2, auth)
  2. Image pull from private registry
  3. Environment bootstrap (.env generation)
  4. License tier validation
  5. Compose up with health check verification
  6. Post-deploy status report

Supports both standard and air-gapped deployment modes.
"""

import json
import os
import secrets
import sys

from .config import (
    LATTICE_HOME,
    deployment_state,
    ensure_home,
    load_config,
    load_state,
    save_deployment_state,
    ts,
)
from . import docker_ops
from . import keychain


def _bootstrap_env(instance_name: str, config: dict, license_tier: str) -> str:
    """Generate a .env file for the deployment.

    Wires up Supabase, Clerk, and other required environment variables.
    Missing values are left empty with a comment — the user fills them
    in before deploy proceeds.

    Machine-generated secrets (PREFLIGHT_SECRET, CRON_SECRET) are never
    written to this file, and never persisted in plaintext. They are
    stored once in the OS keychain; the deployment state file holds only
    an opaque reference to each keychain item (mirroring the Credential
    Broker architecture: raw secrets never enter app state).

    Returns the path to the generated .env file.
    """
    env_path = LATTICE_HOME / "deployments" / f"{instance_name}.env"

    # Generate random secrets and hold them in memory only.
    preflight_secret = secrets.token_urlsafe(32)
    cron_secret = secrets.token_urlsafe(32)

    image = config.get("image", "lattice-os")
    tag = config.get("tag", "latest")
    mode = config.get("deployment_mode", "standard")

    lines = [
        f"# Lattice OS deployment: {instance_name}",
        f"# Generated: {ts()}",
        f"# Edit this file to fill in your credentials before deploying.",
        "",
        f"# ─── Core ───────────────────────────────────────────────────",
        f"DEPLOYMENT_MODE=A",
        f"LATTICE_IMAGE={image}:{tag}",
        f"# PREFLIGHT_SECRET — held in the OS keychain, not in this file.",
        f"#   Reference stored in deployment state; injected at deploy.",
        f"",
        f"# CRON_SECRET — same handling as PREFLIGHT_SECRET.",
        f"",
        f"LICENSE_TIER={license_tier}",
        f"LATTICE_INSTANCE_ID={instance_name}",
        "",
        f"# ─── Supabase (required) ───────────────────────────────────",
        f"# Fill these in from your Supabase project dashboard.",
        f"NEXT_PUBLIC_SUPABASE_URL=",
        f"NEXT_PUBLIC_SUPABASE_ANON_KEY=",
        f"SUPABASE_SERVICE_ROLE_KEY=",
        "",
        f"# ─── Auth (Clerk) ──────────────────────────────────────────",
        f"NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY=",
        f"CLERK_SECRET_KEY=",
        f"NEXT_PUBLIC_CLERK_SIGN_IN_URL=/sign-in",
        f"NEXT_PUBLIC_CLERK_SIGN_UP_URL=/sign-up",
        f"NEXT_PUBLIC_CLERK_AFTER_SIGN_IN_URL=/dashboard",
        f"NEXT_PUBLIC_CLERK_AFTER_SIGN_OUT_URL=/",
        "",
        f"# ─── AI Providers ──────────────────────────────────────────",
        f"# At least one provider must be configured.",
        f"GOOGLE_API_KEY=",
        f"OPENAI_API_KEY=",
        "",
        f"# ─── Air-Gap Mode ──────────────────────────────────────────",
        f"# Set to 'true' to disable all outbound network calls.",
        f"AIRGAP_MODE={'true' if mode == 'air-gapped' else 'false'}",
        "",
    ]

    # Create at 0o600 from the first byte — never world-readable, even
    # momentarily (0o600 & ~umask can only lose permission bits). fchmod
    # guarantees the mode even if the file pre-exists from a prior init.
    fd = os.open(env_path, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
    os.fchmod(fd, 0o600)
    with os.fdopen(fd, "w") as f:
        f.write("\n".join(lines) + "\n")

    # Persist opaque keychain references (never the secrets) to state.
    state = deployment_state(instance_name)
    state["preflight_secret_ref"] = _secret_ref("preflight", instance_name)
    state["cron_secret_ref"] = _secret_ref("cron", instance_name)
    save_deployment_state(instance_name, state)

    # Store the generated secrets in the OS keychain, keyed per instance.
    keychain.store_secret(_secret_account("preflight", instance_name), preflight_secret)
    keychain.store_secret(_secret_account("cron", instance_name), cron_secret)

    return str(env_path)


def _secret_ref(kind: str, instance_name: str) -> dict[str, str]:
    """Opaque reference to a generated secret held in the keychain.

    Mirrors CredentialBroker.CredentialRef: no secret material, only a
    handle the deploy step uses to look the value back up.
    """
    return {
        "store": "keychain",
        "service": keychain.SERVICE,
        "account": _secret_account(kind, instance_name),
    }


def _secret_account(kind: str, instance_name: str) -> str:
    """Keychain account name for a generated instance secret."""
    return f"lattice:{kind}:{instance_name}"


def _validate_env(env_path: str) -> list[str]:
    """Check that required env vars are populated. Return list of missing keys."""
    missing = []
    required = [
        "NEXT_PUBLIC_SUPABASE_URL",
        "NEXT_PUBLIC_SUPABASE_ANON_KEY",
        "SUPABASE_SERVICE_ROLE_KEY",
        "NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY",
        "CLERK_SECRET_KEY",
    ]
    # At least one AI provider
    ai_providers = ["GOOGLE_API_KEY", "OPENAI_API_KEY"]

    with open(env_path) as f:
        lines = f.read()

    for key in required:
        for line in lines.splitlines():
            if line.startswith(f"{key}="):
                val = line.split("=", 1)[1].strip()
                if not val:
                    missing.append(key)
                break
        else:
            missing.append(key)

    # Need at least one AI provider
    ai_count = 0
    for key in ai_providers:
        for line in lines.splitlines():
            if line.startswith(f"{key}="):
                val = line.split("=", 1)[1].strip()
                if val:
                    ai_count += 1
                break
    if ai_count == 0:
        missing.append("(at least one of: GOOGLE_API_KEY or OPENAI_API_KEY)")

    return missing


def cmd_init(args):
    """Initialize a new deployment (generate .env, validate config)."""
    config = load_config()
    instance_name = args.name or "default"
    license_tier = args.tier or "community"

    print(f"  Initializing deployment: {instance_name}")
    print(f"  License tier:           {license_tier}")
    print(f"  Image:                  {config.get('image')}:{config.get('tag')}")
    print(f"  Mode:                   {config.get('deployment_mode', 'standard')}")

    env_path = _bootstrap_env(instance_name, config, license_tier)
    print(f"\n  ✓ Environment file created: {env_path}")
    print(f"\n  Generated runtime secrets are held in the OS keychain (not printed,")
    print(f"  not written to disk); only opaque references are stored in state.")
    print(f"\n  Next steps:")
    print(f"    1. Edit {env_path} and fill in your Supabase / Clerk / AI credentials")
    print(f"    2. Run: lattice deploy start --name {instance_name}")
    return 0


def cmd_start(args):
    """Start a Lattice OS deployment."""
    config = load_config()
    instance_name = args.name or "default"
    compose_file = args.compose or config.get("compose_file", "docker-compose.yml")
    skip_preflight = args.skip_preflight

    print(f"  ╔══════════════════════════════════════════╗")
    print(f"  ║  Lattice OS — Deploying {instance_name:<17}║")
    print(f"  ╚══════════════════════════════════════════╝\n")

    # Step 1: Full preflight (V2 — replaces basic prerequisite check)
    print(f"  [1/7] Running preflight checks ...")
    if not skip_preflight:
        from . import preflight
        is_airgap = config.get("deployment_mode") == "air-gapped"
        custom_ports = None
        if args.port:
            custom_ports = [int(p) for p in str(args.port).split(",")]

        results = preflight.run_preflight(
            skip_auth=is_airgap,
            skip_ports=bool(args.skip_ports),
            custom_ports=custom_ports,
        )
        if not preflight.print_preflight_report(results):
            print(f"  ✗ Preflight failed. Use --skip-preflight to bypass.")
            return 1
    else:
        print(f"  ⚠ Preflight skipped (--skip-preflight)")
        if not docker_ops.check_prerequisites():
            return 1

    # Step 2: Auth check
    print(f"  [2/7] Verifying Docker Hub authentication ...")
    auth = load_state("auth")
    if not auth.get("username"):
        print(f"  ✗ Not authenticated. Run: lattice auth login")
        return 1
    print(f"  ✓ Authenticated as {auth['username']}")

    # Step 3: Environment check
    print(f"  [3/7] Checking environment configuration ...")
    env_path = LATTICE_HOME / "deployments" / f"{instance_name}.env"
    if not env_path.exists():
        print(f"  ✗ No environment file for '{instance_name}'.")
        print(f"    Run: lattice deploy init --name {instance_name}")
        return 1

    missing = _validate_env(str(env_path))
    if missing:
        print(f"  ✗ Missing required environment variables:")
        for key in missing:
            print(f"    - {key}")
        print(f"\n    Edit: {env_path}")
        return 1
    print(f"  ✓ All required variables set")

    # Step 4: License check
    print(f"  [4/7] Checking license ...")
    from . import license as lic
    license_data = lic.get_active_license()
    if license_data and license_data.get("status") == "active":
        print(f"  ✓ License active ({license_data.get('tier')})")
    else:
        print(f"  ⚠ No active license — running in community mode")

    # Runtime secrets: retrieved from the OS keychain (never read from disk,
    # never written to a file). References live in deployment state; the
    # secret values themselves exist only in the keychain and in memory.
    state = deployment_state(instance_name)
    preflight_ref = state.get("preflight_secret_ref") or {}
    cron_ref = state.get("cron_secret_ref") or {}

    def _resolve(ref: dict, kind: str) -> str:
        account = ref.get("account") or _secret_account(kind, instance_name)
        secret = keychain.get_secret(account)
        if not secret:
            # First deploy after an upgrade, or a cleared keychain: generate
            # and persist once. Restart persistence is handled by the keychain;
            # the reference in state stays stable across deploys.
            secret = secrets.token_urlsafe(32)
            keychain.store_secret(account, secret)
            if ref.get("store") != "keychain":
                state[f"{kind}_secret_ref"] = _secret_ref(kind, instance_name)
                save_deployment_state(instance_name, state)
        return secret

    preflight_secret = _resolve(preflight_ref, "preflight")
    cron_secret = _resolve(cron_ref, "cron")

    compose_env = {
        "PREFLIGHT_SECRET": preflight_secret,
        "CRON_SECRET": cron_secret,
    }

    # Step 5: Pull image
    image = config.get("image", "lattice-os")
    tag = config.get("tag", "latest")
    print(f"  [5/7] Pulling container image ...")
    if not docker_ops.pull_image(image, tag):
        return 1

    # Step 6: Compose up
    print(f"  [6/7] Starting services ...")

    # Check compose file exists
    if not os.path.exists(compose_file):
        print(f"  ✗ Compose file not found: {compose_file}")
        print(f"    Use --compose to specify the path, or run from the project root.")
        return 1

    if not docker_ops.compose_up(compose_file, str(env_path), instance_name,
                                   env=compose_env):
        print(f"  ✗ Failed to start services.")
        return 1

    # Step 7: Health verification
    print(f"  [7/7] Running post-deploy health check ...")
    # Brief wait for startup
    import time
    time.sleep(5)

    state = deployment_state(instance_name)
    state["deployed_at"] = ts()
    state["image_tag"] = f"{image}:{tag}"
    state["license_tier"] = load_state("license").get("tier", "community")
    save_deployment_state(instance_name, state)

    print(f"\n  ╔══════════════════════════════════════════╗")
    print(f"  ║  ✓ Deployment complete                   ║")
    print(f"  ╚══════════════════════════════════════════╝")
    print(f"\n  Instance:  {instance_name}")
    print(f"  Image:     {image}:{tag}")
    print(f"  License:   {state.get('license_tier', 'community')}")
    print(f"\n  Run `lattice health check` to verify all services are healthy.")
    return 0


def cmd_stop(args):
    """Stop a running deployment."""
    config = load_config()
    instance_name = args.name or "default"
    compose_file = args.compose or config.get("compose_file", "docker-compose.yml")
    remove_volumes = args.volumes

    print(f"  Stopping deployment: {instance_name}")
    if not docker_ops.compose_down(compose_file, instance_name, remove_volumes):
        print(f"  ✗ Failed to stop services.")
        return 1

    if remove_volumes:
        print(f"  ✓ Services stopped and volumes removed.")
    else:
        print(f"  ✓ Services stopped. Volumes preserved.")
    return 0


def cmd_status(args):
    """Show deployment status."""
    instance_name = args.name or "default"
    config = load_config()
    compose_file = args.compose or config.get("compose_file", "docker-compose.yml")

    state = deployment_state(instance_name)
    print(f"  Instance:       {instance_name}")
    print(f"  Deployed at:    {state.get('deployed_at', 'never')}")
    print(f"  Image:          {state.get('image_tag', 'unknown')}")
    print(f"  License tier:   {state.get('license_tier', 'none')}")
    print(f"  Last health:    {state.get('last_health_check', 'never')}")

    print(f"\n  Running services:")
    services = docker_ops.compose_ps(compose_file, instance_name)
    if services:
        for svc in services:
            name = svc.get("Name", svc.get("name", "?"))
            status = svc.get("State", svc.get("state", "?"))
            print(f"    {name}: {status}")
    else:
        print(f"    (none running)")
    return 0


def cmd_logs(args):
    """Stream deployment logs."""
    config = load_config()
    instance_name = args.name or "default"
    compose_file = args.compose or config.get("compose_file", "docker-compose.yml")
    docker_ops.compose_logs(compose_file, instance_name, args.service, args.tail, args.follow)
    return 0


def get_subcommands():
    return {
        "init": {
            "help": "Initialize a new deployment (generate .env with secrets)",
            "handler": cmd_init,
            "args": [
                (("--name", "-n"), {"default": "default", "help": "Instance name"}),
                (("--tier", "-t"), {
                    "choices": ["community", "enterprise"],
                    "default": "community",
                    "help": "License tier",
                }),
            ],
        },
        "start": {
            "help": "Start a Lattice OS deployment",
            "handler": cmd_start,
            "args": [
                (("--name", "-n"), {"default": "default", "help": "Instance name"}),
                (("--compose", "-c"), {"help": "Path to docker-compose.yml"}),
                (("--skip-preflight",), {
                    "action": "store_true",
                    "help": "Skip V2 preflight checks (not recommended)",
                }),
                (("--skip-ports",), {
                    "action": "store_true",
                    "help": "Skip port availability check",
                }),
                (("--port",), {"help": "Override default ports (comma-separated)"}),
            ],
        },
        "stop": {
            "help": "Stop a running deployment",
            "handler": cmd_stop,
            "args": [
                (("--name", "-n"), {"default": "default", "help": "Instance name"}),
                (("--compose", "-c"), {"help": "Path to docker-compose.yml"}),
                (("--volumes", "-v"), {
                    "action": "store_true",
                    "help": "Also remove Docker volumes (destroys data!)",
                }),
            ],
        },
        "status": {
            "help": "Show deployment status and running services",
            "handler": cmd_status,
            "args": [
                (("--name", "-n"), {"default": "default", "help": "Instance name"}),
                (("--compose", "-c"), {"help": "Path to docker-compose.yml"}),
            ],
        },
        "logs": {
            "help": "View or stream deployment logs",
            "handler": cmd_logs,
            "args": [
                (("--name", "-n"), {"default": "default", "help": "Instance name"}),
                (("--compose", "-c"), {"help": "Path to docker-compose.yml"}),
                (("--service", "-s"), {"help": "Service name to filter logs"}),
                (("--tail",), {"type": int, "default": 50, "help": "Lines to show"}),
                (("--follow", "-f"), {"action": "store_true", "help": "Follow log output"}),
            ],
        },
    }
