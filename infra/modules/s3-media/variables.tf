variable "name" {
  description = "Name prefix, for example outpost-dev. The bucket is <name>-media-<account id>."
  type        = string
}

variable "cors_allowed_origins" {
  description = "Web origins allowed to upload with presigned URLs (for example http://localhost:3000)."
  type        = list(string)
  default     = []
}

variable "enable_cloudfront" {
  description = "Serve the bucket through a CloudFront distribution with Origin Access Control."
  type        = bool
  default     = true
}

variable "cloudfront_price_class" {
  description = "CloudFront price class. PriceClass_100 covers North America and Europe."
  type        = string
  default     = "PriceClass_100"
}

variable "noncurrent_version_retention_days" {
  description = "Days to keep overwritten or deleted object versions."
  type        = number
  default     = 30
}

variable "force_destroy" {
  description = "Allow destroying the bucket while it still holds objects. Keep false outside throwaway environments."
  type        = bool
  default     = false
}

variable "recaps_prefix" {
  description = "Key prefix (no slashes) of event recap photos (ADR 0050). Private: must not be the public prefix. The app writes recaps/ (apps/api/src/media/storage.ts)."
  type        = string
  default     = "recaps"

  validation {
    condition     = var.recaps_prefix != var.public_prefix
    error_message = "recaps_prefix must differ from public_prefix: recap photos are never served."
  }
}

variable "public_prefix" {
  description = "Key prefix (no slashes) of approved media. CloudFront serves this prefix only, as its origin path."
  type        = string
  default     = "public"
}

variable "upload_prefix" {
  description = "Key prefix (no slashes) of browser uploads waiting for moderation. Never served."
  type        = string
  default     = "uploads"
}

variable "upload_expiration_days" {
  description = "Days after which an upload that was never processed is deleted."
  type        = number
  default     = 7
}
