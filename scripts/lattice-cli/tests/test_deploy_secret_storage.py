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
        self.home = Path(self.enterContext(tempfile.TemporaryDirectory()))
        self.enterContext(patch.object(config, "LATTICE_HOME", self.home))
        self.enterContext(patch.object(deploy, "LATTICE_HOME", self.home))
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
        self.env_path.unlink()
        with patch.object(deploy.keychain, "store_secret") as store:
            deploy._bootstrap_env(self.instance, {}, "community")

        text = self.env_path.read_text(encoding="utf-8")
        for line in text.splitlines():
            if line.startswith(("PREFLIGHT_SECRET=", "CRON_SECRET=")):
                self.fail("unexpected secret assignment in template")
        if os.name == "posix":
            self.assertEqual(self._mode(self.env_path), 0o600)
        # Secrets reached the keychain, not the .env.
        self.assertEqual(store.call_count, 2)

    def test_bootstrap_does_not_serialize_generated_values(self):
        self.env_path.unlink()
        with patch.object(deploy.keychain, "store_secret") as store:
            deploy._bootstrap_env(self.instance, {}, "community")
        for name, value in (c.args for c in store.call_args_list):
            self.assertIn(self.instance, name)
            for path in (self.home / "deployments").iterdir():
                self.assertNotIn(value, path.read_text(encoding="utf-8"))

    def test_failed_init_rolls_back_only_new_credentials(self):
        self.env_path.unlink()
        with patch.object(deploy.keychain, "store_secret", side_effect=[None, OSError()]), \
                patch.object(deploy.keychain, "delete_secret") as remove:
            with self.assertRaises(OSError):
                deploy._bootstrap_env(self.instance, {}, "community")
        remove.assert_called_once_with("lattice:preflight:synthetic-instance")
        self.assertFalse(self.env_path.exists())

    def test_init_cannot_overwrite_existing_configuration(self):
        original = self.env_path.read_bytes()
        with patch.object(deploy.keychain, "store_secret") as store:
            with self.assertRaises(FileExistsError):
                deploy._bootstrap_env(self.instance, {}, "community")
        self.assertEqual(self.env_path.read_bytes(), original)
        store.assert_not_called()

    def test_missing_or_locked_store_cannot_rotate_on_start(self):
        for responses in ([None], ["synthetic", None], [OSError("locked")]):
            with patch.object(deploy.keychain, "get_secret", side_effect=responses), \
                    patch.object(deploy.keychain, "store_secret") as store:
                with self.assertRaises(OSError):
                    deploy.runtime_credentials(self.instance)
                store.assert_not_called()

    def test_distinct_instances_have_disjoint_accounts(self):
        with patch.object(deploy.keychain, "get_secret", return_value="synthetic") as get:
            for name in ("first", "second"):
                deploy.runtime_credentials(name)
        self.assertEqual(len({c.args[0] for c in get.call_args_list}), 4)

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


    def test_legacy_secrets_require_explicit_migration(self):
        self.env_path.write_text("export CRON_SECRET=synthetic-value\n")
        with self.assertRaisesRegex(ValueError, "Migrate legacy"):
            deploy.read_instance_env(self.env_path)

    def test_compose_receives_names_only_in_arguments_and_overlay(self):
        from lattice_cli import docker_ops
        values = {"PREFLIGHT_SECRET": "synthetic-a", "CRON_SECRET": "synthetic-b"}
        with patch.object(docker_ops.subprocess, "run") as run:
            run.return_value.returncode = 0
            self.assertTrue(docker_ops.compose_up(str(self.compose_file), str(self.env_path),
                                                 self.instance, env=values))
        command = run.call_args.args[0]
        overlay = run.call_args.kwargs["input"]
        for name, value in values.items():
            self.assertEqual(run.call_args.kwargs["env"][name], value)
            self.assertIn(name, overlay)
            self.assertNotIn(value, str(command))
            self.assertNotIn(value, overlay)

    def test_missing_credentials_prevent_upgrade_and_restore_shutdown(self):
        from lattice_cli import backup, docker_ops, upgrade
        from types import SimpleNamespace
        (self.home / "metadata.json").write_text(json.dumps({"instance": self.instance}))
        args = SimpleNamespace(instance=self.instance, path=str(self.home), yes=True, tag="new")
        with patch.object(deploy.keychain, "get_secret", return_value=None), \
                patch.object(upgrade.lic, "get_active_license", return_value={"status": "active"}), \
                patch.object(docker_ops, "pull_image", return_value=True), \
                patch.object(docker_ops, "image_digest", return_value=None), \
                patch.object(docker_ops, "compose_down") as down, contextlib.redirect_stdout(io.StringIO()):
            for operation in (upgrade.cmd_upgrade, backup.cmd_restore):
                with self.assertRaisesRegex(OSError, "Missing preflight"):
                    operation(args)
            down.assert_not_called()
