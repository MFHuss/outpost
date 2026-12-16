output "user_pool_id" {
  description = "User pool ID."
  value       = aws_cognito_user_pool.this.id
}

output "user_pool_arn" {
  description = "User pool ARN (for IAM policies)."
  value       = aws_cognito_user_pool.this.arn
}

output "issuer_url" {
  description = "JWT issuer URL; the API fetches JWKS from <issuer>/.well-known/jwks.json."
  value       = "https://cognito-idp.${data.aws_region.current.region}.amazonaws.com/${aws_cognito_user_pool.this.id}"
}

output "web_client_id" {
  description = "Public web app client ID."
  value       = aws_cognito_user_pool_client.web.id
}

output "hosted_domain" {
  description = "Hosted OAuth domain, or null if no domain_prefix was given."
  value       = var.domain_prefix == null ? null : "${var.domain_prefix}.auth.${data.aws_region.current.region}.amazoncognito.com"
}

output "email_otp_enabled" {
  description = "Whether EMAIL_OTP is an allowed first factor (needs SES)."
  value       = contains(local.first_auth_factors, "EMAIL_OTP")
}

output "identity_providers" {
  description = "Identity providers enabled on the web client."
  value       = aws_cognito_user_pool_client.web.supported_identity_providers
}

output "logout_urls" {
  description = "Sign-out redirect URLs registered on the app client."
  value       = aws_cognito_user_pool_client.web.logout_urls
}
