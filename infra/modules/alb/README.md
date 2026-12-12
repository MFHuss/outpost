# alb

Internet-facing Application Load Balancer for the API, with one IP target group (health check path set by the caller; the environment module uses `/health/ready`, which also needs the database).

## HTTPS

There is no domain or ACM certificate yet, so `certificate_arn` is optional:

- **`certificate_arn = null`:** only an HTTP listener on port 80 that forwards to the API. Use this for dev smoke tests only; no real tokens or personal data should cross it.
- **`certificate_arn` set:** an HTTPS listener on 443 (TLS 1.3 policy) and port 80 redirects to HTTPS.

The value must be known at plan time (pass it as a variable), because it decides which listeners exist.

## Other notes

- Egress from the ALB is limited to the VPC CIDR on the app port.
- `drop_invalid_header_fields` is on.
- Access logs are off (they need a dedicated bucket); add them when needed.
- WAF is attached separately by the [`waf`](../waf/) module when enabled.
- Cost: about US$16 to 25 a month plus public IPv4 charges (UNVERIFIED).
