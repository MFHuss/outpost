# ecr

One private ECR repository for the backend image. The API and the worker run the same image with different commands ([ADR 0012](../../../docs/adr/0012-workers-on-fargate.md)).

- Scan on push (basic scanning).
- Immutable tags: CI tags each image with the git SHA.
- Lifecycle policy: untagged images expire after 7 days; only the last 30 images are kept.
