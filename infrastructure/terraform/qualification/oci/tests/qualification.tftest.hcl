mock_provider "oci" {
  override_data {
    target = data.oci_identity_tenancy.current
    values = {
      id   = "ocid1.tenancy.oc1..synthetic"
      name = "synthetic-tenancy"
    }
  }

  override_data {
    target = data.oci_identity_compartments.active
    values = {
      compartments = [
        { id = "ocid1.compartment.oc1..one", name = "one", state = "ACTIVE" },
        { id = "ocid1.compartment.oc1..two", name = "two", state = "ACTIVE" },
      ]
    }
  }
}

variables {
  tenancy_ocid = "ocid1.tenancy.oc1..synthetic"
  region       = "us-ashburn-1"
}

run "read_only_discovery" {
  command = plan

  assert {
    condition     = output.qualification.authenticated && output.qualification.active_compartment_count == 2
    error_message = "The mocked provider must return authenticated compartment discovery evidence."
  }

  assert {
    condition     = output.qualification.mutations_enabled == false
    error_message = "The OCI qualification root must remain read-only."
  }
}

run "accept_gov_region" {
  command = plan

  variables {
    region = "us-gov-ashburn-1"
  }
  assert {
    condition     = output.qualification.authenticated
    error_message = "Multi-segment OCI regions must be accepted"
  }
}

run "accept_dcc_region" {
  command = plan

  variables {
    region = "ap-dcc-canberra-1"
  }
  assert {
    condition     = output.qualification.authenticated
    error_message = "Dedicated-region identifiers must be accepted"
  }
}

run "reject_invalid_tenancy" {
  command = plan

  variables {
    tenancy_ocid = "not-a-tenancy"
  }

  expect_failures = [var.tenancy_ocid]
}

run "reject_invalid_region" {
  command = plan

  variables {
    region = "invalid"
  }

  expect_failures = [var.region]
}
