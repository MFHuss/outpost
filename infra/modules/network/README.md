# network

VPC across two availability zones with:

- public subnets (routed to an internet gateway) for the ALB and the API and worker Fargate tasks;
- private subnets with no internet route, for RDS;
- a free S3 gateway endpoint;
- the default security group emptied so nothing uses it by accident.

**No NAT gateway** ([ADR 0012](../../../docs/adr/0012-workers-on-fargate.md)). Interface endpoints are skipped too, because at roughly US$7 to 8 per AZ per month each (UNVERIFIED) the set the tasks need would cost more than a NAT gateway. Tasks reach AWS APIs over their public IPs.

VPC flow logs are not enabled yet (CloudWatch ingestion cost). Add them if an investigation needs them.
