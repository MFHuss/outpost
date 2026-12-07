variable "name" {
  description = "Repository name, for example outpost/backend."
  type        = string
}

variable "keep_image_count" {
  description = "Number of most recent images to keep. Older ones expire (so rollback is limited to these). Each release pushes two images (the API and the -migrate image), so 60 keeps about 30 releases."
  type        = number
  default     = 60
}

variable "untagged_expiry_days" {
  description = "Days after which untagged images expire."
  type        = number
  default     = 7
}

variable "force_delete" {
  description = "Allow destroying the repository while it still holds images. Keep false outside throwaway environments."
  type        = bool
  default     = false
}
