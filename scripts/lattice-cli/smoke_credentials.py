"""Run on disposable CI runners with synthetic credentials only."""
import hashlib
import json
import secrets
import subprocess
import sys
import tempfile
import time
from pathlib import Path

from lattice_cli import docker_ops, keychain


def check_keychain():
    account = "lattice:ci:" + secrets.token_hex(12)
    value = secrets.token_urlsafe(32)
    keychain.store_secret(account, value)
    try:
        assert keychain.get_secret(account) == value
    finally:
        keychain.delete_secret(account)
    assert keychain.get_secret(account) is None
    print("Native Keychain create, read and delete passed")


def check_compose(root):
    project = "latticecheck" + secrets.token_hex(6)
    root.chmod(0o755)  # allow the unprivileged fixture to read its scripts
    env_file = root / "instance.env"
    env_file.write_text("INSTANCE_MARKER=fixture\n")
    compose = root / "compose.yaml"
    compose.write_text("""services:
  app:
    image: node:22-alpine
    working_dir: /app
    user: "1000:1000"
    network_mode: none
    env_file: [".env"]
    volumes: ["./:/app:ro"]
    healthcheck:
      interval: 2s
      timeout: 3s
      retries: 6
""")
    values = {"PREFLIGHT_SECRET": secrets.token_urlsafe(), "CRON_SECRET": secrets.token_urlsafe()}
    # Compare digests, never print the generated values or put them in the fixture.
    expected = {k: hashlib.sha256(v.encode()).hexdigest() for k, v in values.items()}
    check = """const hash = key => require('node:crypto').createHash('sha256')
      .update(process.env[key] || '').digest('hex');
    """
    (root / "server.js").write_text(check + """
      if (process.env.INSTANCE_MARKER !== 'fixture') process.exit(1);
      for (const [key, digest] of Object.entries(%s)) {
        if (hash(key) !== digest) process.exit(1);
      }
      setInterval(() => {}, 10000);
    """ % json.dumps(expected))
    (root / "preflight-healthcheck.cjs").write_text(check +
        "process.exit(hash('PREFLIGHT_SECRET') === '%s' ? 0 : 1);" % expected["PREFLIGHT_SECRET"])
    (root / ".env").touch()  # empty base config for compose down
    try:
        if not docker_ops.compose_up(str(compose), str(env_file), project, env=values):
            raise RuntimeError("Compose startup failed")
        container = subprocess.check_output([
            "docker", "ps", "-aq", "--filter", "label=com.docker.compose.project=" + project
        ], text=True).strip()
        for attempt in range(2):
            if attempt:
                subprocess.run(["docker", "restart", "-t", "1", container], check=True)
            for _ in range(45):
                raw = subprocess.check_output(["docker", "inspect", container], text=True)
                if any(v in raw for v in values.values()):
                    raise RuntimeError("Found secret in container metadata")
                state = json.loads(raw)[0]["State"]
                if not state["Running"]:
                    raise RuntimeError("App did not receive its runtime credentials")
                if state["Health"]["Status"] == "healthy":
                    break
                time.sleep(1)
            else:
                raise RuntimeError("Credential probe did not become healthy")
        print("Non-root Compose app and health probe passed before and after restart")
    finally:
        subprocess.run(["docker", "compose", "-p", project, "down", "--remove-orphans"],
                       cwd=root, check=True)


if __name__ == "__main__":
    if sys.platform == "darwin":
        check_keychain()
    else:
        with tempfile.TemporaryDirectory() as directory:
            check_compose(Path(directory))
