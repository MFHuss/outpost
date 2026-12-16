# ADR 0055: The load balancer checks liveness only; readiness keeps the database check

- **Status:** Accepted (approved by Fahad on 2026-12-16)
- **Date:** 2026-12-16
- **Refines:** SOC-APP-12 in [gaps.md](../compliance/gaps.md) (which pointed the target group at `/health/ready`) and [ADR 0043](0043-alarms-and-on-call-routing.md) (alarms).

## Context

Since SOC-APP-12 (pull request #42) the API target group checked `/health/ready`, which runs `SELECT 1` with a 2 second timeout, and `/health` ran the same query without a timeout. The target group checks every 15 seconds and calls a target unhealthy after 3 failures (`infra/modules/alb/main.tf`). ECS replaces a task that the load balancer calls unhealthy.

So a database outage of about 45 seconds (a Multi-AZ failover, a minor version upgrade, a burst of connection errors) made every task fail its check at the same time, and ECS stopped and replaced all of them. New tasks cannot pass either while the database is away, so the API went from "slow or erroring for a minute" to "no healthy host" and recovered only after the database was back and new tasks had started and passed two checks. Replacing a task does not fix a database that is down; it only adds a cold start.

## Decision

- **`GET /health` is liveness.** It answers 200 as long as the process serves HTTP and never touches the database. The ALB target group checks it (`infra/modules/environment/main.tf`), so ECS replaces a task only when the process itself is stuck or gone.
- **Every API and worker process checks the database once at start-up,** in both `DB_AUTH` modes: `SELECT 1` within 10 seconds (`PrismaService.onModuleInit`), or the process exits before it listens. Before this, only IAM mode did that and master mode connected lazily, so with a liveness-only target group a release that cannot reach the database (wrong host, password, security group or certificate) would have passed its health checks, ECS would have drained the old tasks, and the circuit breaker would never have rolled it back. Now its tasks never become healthy, the old tasks keep serving, and the circuit breaker rolls the release back. The check runs only at start, so a database outage later does not affect running tasks.
- **`GET /health/ready` is readiness.** Unchanged: `SELECT 1` within 2 seconds, 503 otherwise, one warn line. The deploy smoke test (`deploy.yml`) and the load test's start-up wait (`load-test.yml`) use it as a second check after the rollout.
- No container health check is added to the ECS task definition; the load balancer check stays the only one that replaces tasks.
- Both probes stay out of the request log and the rate limiter.

## Consequences

- A database outage no longer empties the target group. Requests that need the database fail with 5xx while it is away and recover by themselves, because the Prisma pool reconnects.
- The "no healthy API task" alarm no longer fires for a database outage. That outage shows instead in the API 5xx alarm, the error-log alarm and the database alarms (ADR 0043). This is the intended split: no healthy host means the API processes are down.
- A task that has lost its own database connections while the database is fine stays in service and returns 5xx. This was the case SOC-APP-12 was written for; we accept it, because the pool reconnects on the next query and the 5xx alarm catches a task that does not.
- A task that starts while the database is down (a deploy, or ECS replacing a crashed task during an outage) exits and is retried until the database is back. A deploy that happens during an outage can therefore be rolled back even though the release is fine; deploy it again afterwards.
- Starting the API or worker locally now needs the database running, as the e2e tests already do. Code that builds the module without `init` (the OpenAPI generator, the route inventory test) and the operator CLIs and seed, which use their own client, need no change.
- Nothing in AWS polls `/health/ready` between deploys. A scheduled synthetic check on it is possible later if the 5xx alarm proves too slow.

## Alternatives considered

- **Keep the readiness check on the target group and raise `unhealthy_threshold` or the interval.** Only moves the cliff: a longer outage still replaces every task, and a hung process is noticed later.
- **Readiness on the target group with a fail-open rule** (ALB keeps routing when all targets are unhealthy). ALB fails open in that case (UNVERIFIED here against AWS's documentation), but ECS still replaces the tasks it calls unhealthy, which is the problem here.
- **An ECS container health check on readiness.** Same effect: ECS replaces unhealthy containers.
