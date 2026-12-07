terraform {
  required_version = "= 1.16.7"

  # Partial configuration intentionally fails until an approved HCP
  # organization and Local-execution workspace are supplied.
  backend "remote" {}
}
