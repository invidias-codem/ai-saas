output "qualification" {
  description = "Non-sensitive read-only qualification evidence. No tenancy, compartment, user, key or state identifiers are exposed."
  value = {
    authenticated            = data.oci_identity_tenancy.current.id == var.tenancy_ocid
    active_compartment_count = length(data.oci_identity_compartments.active.compartments)
    mutations_enabled        = false
  }
}
