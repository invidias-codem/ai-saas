# OCI read-only qualification

Terraform `1.16.7`; `oracle/oci` `9.15.0`. This root contains data sources only. It has no resources, modules, provisioners, apply, import or destroy path.

Local API-key authentication uses the existing `~/.oci/config` profile. Set `TF_VAR_tenancy_ocid` and `TF_VAR_region` in the shell without printing their values. Direct `OCI_*` variables take precedence over the profile and are used only by the protected manual workflow.

```sh
terraform -chdir=infrastructure/terraform/qualification/oci init -backend=false -input=false -lockfile=readonly
terraform -chdir=infrastructure/terraform/qualification/oci validate
terraform -chdir=infrastructure/terraform/qualification/oci test -no-color
terraform -chdir=infrastructure/terraform/qualification/oci plan -input=false -no-color
```

The last command performs read-only OCI API calls. Never add `-out`, apply, refresh-apply, import or destroy to this qualification path. Output is limited to authentication status, active compartment count and `mutations_enabled=false`.

## HCP Terraform remote state

`../oci-state` contains the partial `remote` backend and deliberately has no committed organization or workspace. After an authorized organization and Local-execution workspace exist, supply a gitignored backend file:

```hcl
hostname     = "app.terraform.io"
organization = "approved-organization"
workspaces   = { name = "approved-local-execution-workspace" }
```

Authenticate with `TF_TOKEN_app_terraform_io`, initialize with `-backend-config=<gitignored-file>`, and use only `state list`/`plan` for connectivity qualification. HCP local execution stores state remotely while GitHub Actions or the local operator executes Terraform. Do not commit state, backend files, plans, credentials or plan JSON. Organization/workspace creation and lock-setting are outside this read-only cycle.
