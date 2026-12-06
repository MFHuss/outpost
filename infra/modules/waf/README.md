# waf

A regional AWS WAF web ACL attached to the API load balancer:

1. per-IP rate limit (2,000 requests per 5 minutes by default);
2. AWS managed IP reputation list;
3. AWS managed common rule set, with the 8 KB body-size rule set to count so webhooks are not blocked;
4. AWS managed known-bad-inputs rule set.

**Off by default.** WAF availability in ca-west-1 is UNVERIFIED (as of 2026-09-29), so the environment module creates this only when `enable_waf = true`. Cost is roughly US$5 per web ACL, US$1 per rule and a per-request charge each month (UNVERIFIED).
