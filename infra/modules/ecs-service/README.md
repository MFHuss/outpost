# ecs-service

A generic Fargate service used for both the API and the worker ([ADR 0012](../../../docs/adr/0012-workers-on-fargate.md)).

It creates:

- a task definition with one app container (image, command, environment, secrets, `awslogs`);
- an execution role (ECR pull, logs, and read access to exactly the secrets and parameters passed in);
- a task role whose permissions come from `task_role_policies`;
- a CloudWatch log group with a retention period;
- the ECS service with the deployment circuit breaker and rollback on.

Options:

- `load_balancer`: attach to an ALB target group (API only).
- `enable_otel_sidecar` (default false): add the AWS Distro for OpenTelemetry collector; the app then exports OTLP over HTTP to `localhost:4318` (its exporter is `@opentelemetry/exporter-trace-otlp-http`; 4317 is the gRPC port). That the collector's bundled ECS config listens on 4318 is UNVERIFIED against the ADOT image.
- `enable_execute_command`: allow ECS Exec for debugging.
- `cpu_architecture`: ARM64 by default; CI must build the image for the same architecture.

Security groups are created by the caller so they can be referenced by the ALB and database rules without cycles.

Secrets referenced in `secrets` must have a value before a task starts, or the task fails to launch.
