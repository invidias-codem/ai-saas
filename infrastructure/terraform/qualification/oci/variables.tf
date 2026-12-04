variable "tenancy_ocid" {
  description = "Existing tenancy used only for read-only identity and compartment discovery."
  type        = string
  nullable    = false

  validation {
    condition     = can(regex("^ocid1\\.tenancy\\.", var.tenancy_ocid))
    error_message = "Provide a valid OCI tenancy OCID."
  }
}

variable "region" {
  description = "Existing OCI region for read-only provider calls."
  type        = string
  nullable    = false

  validation {
    condition     = can(regex("^[a-z]+(?:-[a-z0-9]+)+-[0-9]+$", var.region))
    error_message = "Provide an OCI region identifier such as us-ashburn-1."
  }
}

variable "config_file_profile" {
  description = "Profile in the existing OCI SDK configuration file. Direct OCI_* credentials take precedence in protected CI."
  type        = string
  default     = "DEFAULT"
  nullable    = false

  validation {
    condition     = length(trimspace(var.config_file_profile)) > 0
    error_message = "The OCI config profile cannot be empty."
  }
}
