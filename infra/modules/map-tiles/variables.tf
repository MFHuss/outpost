variable "name" {
  description = "Name prefix, for example outpost-dev. The bucket is <name>-tiles-<account id>."
  type        = string
}

variable "cors_allowed_origins" {
  description = "Web origins allowed to fetch tiles from a browser. Tiles and the style are public map data, so the default allows any origin; list the web origins to tighten it."
  type        = list(string)
  default     = ["*"]
}

variable "cloudfront_price_class" {
  description = "CloudFront price class. PriceClass_100 covers North America and Europe."
  type        = string
  default     = "PriceClass_100"
}

variable "style_key" {
  description = "Object key of the MapLibre style JSON. NEXT_PUBLIC_MAP_STYLE_URL points at it."
  type        = string
  default     = "style.json"
}

variable "noncurrent_version_retention_days" {
  description = "Days to keep overwritten or deleted object versions (a bad extract can be rolled back until then)."
  type        = number
  default     = 30
}

variable "force_destroy" {
  description = "Allow destroying the bucket while it still holds objects. Keep false outside throwaway environments."
  type        = bool
  default     = false
}
