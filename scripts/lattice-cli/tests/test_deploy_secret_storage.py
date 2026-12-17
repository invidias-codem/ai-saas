"""Contracts for deployment secret handling (CodeQL: cleartext secret storage).

Generated runtime secrets (PREFLIGHT_SECRET, CRON_SECRET):
  - never written to the user-facing .env file,
  - never persisted in plaintext in deployment state (only opaque keychain
    references, mirroring the Credential Broker architecture),
  - never printed to the terminal,
  - injected into `docker compose` through the subprocess environment
    (no temporary credential file on disk).
"""

import contextlib
import io
import json
import os
import stat
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[1]
import sys

sys.path.insert(0, str(ROOT))

from lattice_cli import config, deploy  # noqa: E402


class DeploySecretStorage(unittest.TestCase):
    def setUp(self):
        self.home = Path(tempfile.mkdtemp(prefix="lattice-secret-test-"))
        config.LATTICE_HOME = self.home
        deploy.LATTICE_HOME = self.home
        config.ensure_home()
        self.instance = "synthetic-instance"
        self.env_path = self.home / "deployments" / f"{self.instance}.env"
        self.env_path.write_text("DEPLOYMENT_MODE=A\nLATTICE_IMAGE=lattice-os:latest\n")
        (self.home / "auth.json").write_text(
            json.dumps({"username": "synthetic", "registry": "docker.io"}) + "\n"
        )
        self.compose_file = self.home / "docker-compose.yml"
        self.compose_file.write_text("services:\n  app:\n    image: lattice-os:latest\n")

    def _mode(self, path: Path) -> int:
        return stat.S_IMODE(os.stat(path).st_mode)

    def _start_args(self):
        return type(
            "Args",
            (),
            {
                "name": self.instance,
                "compose": str(self.compose_file),
                "skip_preflight": True,
                "port": None,
                "skip_ports": False,
            },
        )()

    def test_bootstrap_env_never_writes_cleartext_secrets(self):
        with patch.object(deploy.keychain, "store_secret") as store:
            deploy._bootstrap_env(self.instance, {}, "community")

        text = self.env_path.read_text()
        for line in text.splitlines():
            if line.startswith(("PREFLIGHT_SECRET=", "CRON_SECRET=")):
                self.fail(f"cleartext secret in {self.env_path}: {line!r}")
        self.assertEqual(self._mode(self.env_path), 0o600)
        # Secrets reached the keychain, not the .env.
        self.assertEqual(store.call_count, 2)

    def test_state_holds_references_not_secrets(self):
        with patch.object(deploy.keychain, "store_secret"):
            deploy._bootstrap_env(self.instance, {}, "community")
        state_path = self.home / "deployments" / f"{self.instance}.json"
        state = json.loads(state_path.read_text())
        for key in ("preflight_secret_ref", "cron_secret_ref"):
            ref = state[key]
            self.assertEqual(ref["store"], "keychain")
            self.assertEqual(ref["service"], deploy.keychain.SERVICE)
            self.assertIn("account", ref)
        # The state file must not contain any secret value.
        state_text = state_path.read_text()
        for token in ("PREFLIGHT_SECRET=", "CRON_SECRET="):
            self.assertNotIn(token, state_text)

    @patch("time.sleep")
    def test_start_injects_secrets_via_compose_env_no_temp_file(self, _mock_sleep):
        from lattice_cli import docker_ops
        from lattice_cli import license as lic_mod

        preflight_value = "synthetic-preflight-value"
        cron_value = "synthetic-cron-value"

        captured = {}

        def fake_compose_up(compose_file, env_file, project_name="lattice",
                            detach=True, env=None):
            captured["env"] = env
            captured["env_file"] = env_file
            return True

        args = self._start_args()
        with patch.object(deploy, "_validate_env", return_value=[]), \
                patch.object(docker_ops, "check_prerequisites", return_value=True), \
                patch.object(docker_ops, "pull_image", return_value=True), \
                patch.object(docker_ops, "compose_up", side_effect=fake_compose_up), \
                patch.object(lic_mod, "get_active_license", return_value=None), \
                patch.object(deploy.keychain, "get_secret",
                             side_effect=[preflight_value, cron_value]), \
                patch.object(deploy.keychain, "store_secret"), \
                contextlib.redirect_stdout(io.StringIO()) as output:
            result = deploy.cmd_start(args)

        self.assertEqual(result, 0, output.getvalue())
        self.assertIsNotNone(captured["env"])
        self.assertEqual(captured["env"]["PREFLIGHT_SECRET"], preflight_value)
        self.assertEqual(captured["env"]["CRON_SECRET"], cron_value)
        # No temporary secrets file is written to disk.
        secrets_path = self.home / "deployments" / f"{self.instance}.secrets.env"
        self.assertFalse(secrets_path.exists())
        # No secret value is printed.
        out = output.getvalue()
        self.assertNotIn(preflight_value, out)
        self.assertNotIn(cron_value, out)

    @patch("time.sleep")
    def test_start_restart_persistence_reuses_keychain_secret(self, _mock_sleep):
        from lattice_cli import docker_ops
        from lattice_cli import license as lic_mod

        stable_value = "stable-restart-secret"
        calls = []

        def fake_get_secret(account):
            calls.append(account)
            return stable_value

        captured = {}

        def fake_compose_up(compose_file, env_file, project_name="lattice",
                            detach=True, env=None):
            captured["env"] = env
            return True

        args = self._start_args()
        with patch.object(deploy, "_validate_env", return_value=[]), \
                patch.object(docker_ops, "check_prerequisites", return_value=True), \
                patch.object(docker_ops, "pull_image", return_value=True), \
                patch.object(docker_ops, "compose_up", side_effect=fake_compose_up), \
                patch.object(lic_mod, "get_active_license", return_value=None), \
                patch.object(deploy.keychain, "get_secret", side_effect=fake_get_secret), \
                patch.object(deploy.keychain, "store_secret"), \
                contextlib.redirect_stdout(io.StringIO()):
            result = deploy.cmd_start(args)

        self.assertEqual(result, 0)
        self.assertEqual(captured["env"]["PREFLIGHT_SECRET"], stable_value)
        self.assertEqual(captured["env"]["CRON_SECRET"], stable_value)
        # The keychain was consulted (not regenerated) for both secrets.
        self.assertEqual(len(calls), 2)
