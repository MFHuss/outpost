# Generic Fargate service: used for both the API (behind the ALB) and the
# worker (no inbound traffic). Creates the task and execution roles, the log
# group, the task definition and the service. Security groups are passed in so
# the caller can wire them to the ALB and the database.

data "aws_region" "current" {}

locals {
  otel_environment = var.enable_otel_sidecar ? {
    # 4318, OTLP over HTTP: the app's exporter is @opentelemetry/exporter-trace-otlp-http
    # (apps/api/src/instrumentation.ts), and 4317 is the gRPC port (G021).
    OTEL_EXPORTER_OTLP_ENDPOINT = "http://localhost:4318"
    OTEL_SERVICE_NAME           = var.name
  } : {}

  app_environment = merge(local.otel_environment, var.environment)

  # The command key is left out when null so the image's CMD applies.
  # Likewise workingDirectory, so the image's WORKDIR applies.
  app_container = merge(
    var.command == null ? {} : { command = var.command },
    var.working_directory == null ? {} : { workingDirectory = var.working_directory },
    {
      name      = var.container_name
      image     = var.image
      essential = true

      portMappings = var.container_port == null ? [] : [{
        containerPort = var.container_port
        protocol      = "tcp"
      }]

      environment = [for k in sort(keys(local.app_environment)) : {
        name  = k
        value = local.app_environment[k]
      }]

      secrets = [for k in sort(keys(var.secrets)) : {
        name      = k
        valueFrom = var.secrets[k]
      }]

      readonlyRootFilesystem = var.readonly_root_filesystem
      linuxParameters        = { capabilities = { drop = ["ALL"] } }
      stopTimeout            = var.stop_timeout_seconds

      logConfiguration = {
        logDriver = "awslogs"
        options = {
          awslogs-group         = aws_cloudwatch_log_group.this.name
          awslogs-region        = data.aws_region.current.region
          awslogs-stream-prefix = var.container_name
        }
      }
  })

  # AWS Distro for OpenTelemetry collector. The app exports OTLP over HTTP to
  # localhost:4318 and the collector forwards traces to X-Ray and metrics to
  # CloudWatch using its bundled default ECS config. That the bundled config
  # listens for OTLP HTTP on 4318 (and gRPC on 4317) follows the OpenTelemetry
  # port convention; UNVERIFIED against the ADOT image's config file.
  otel_container = {
    name      = "otel-collector"
    image     = var.otel_collector_image
    essential = false
    command   = ["--config=/etc/ecs/ecs-default-config.yaml"]

    logConfiguration = {
      logDriver = "awslogs"
      options = {
        awslogs-group         = aws_cloudwatch_log_group.this.name
        awslogs-region        = data.aws_region.current.region
        awslogs-stream-prefix = "otel"
      }
    }
  }

  container_definitions = concat(
    [local.app_container],
    var.enable_otel_sidecar ? [local.otel_container] : [],
  )
}

resource "aws_cloudwatch_log_group" "this" {
  name              = "/ecs/${var.name}"
  retention_in_days = var.log_retention_days
}

# ---------------------------------------------------------------------------
# Execution role: used by the ECS agent to pull the image, write logs and
# inject secrets at task start.
# ---------------------------------------------------------------------------

data "aws_iam_policy_document" "ecs_tasks_assume" {
  statement {
    actions = ["sts:AssumeRole"]

    principals {
      type        = "Service"
      identifiers = ["ecs-tasks.amazonaws.com"]
    }
  }
}

resource "aws_iam_role" "execution" {
  name                 = "${var.name}-execution"
  permissions_boundary = var.permissions_boundary_arn
  assume_role_policy   = data.aws_iam_policy_document.ecs_tasks_assume.json
}

# ECR pull and CloudWatch Logs write.
resource "aws_iam_role_policy_attachment" "execution_managed" {
  role       = aws_iam_role.execution.name
  policy_arn = "arn:aws:iam::aws:policy/service-role/AmazonECSTaskExecutionRolePolicy"
}

data "aws_iam_policy_document" "execution_secrets" {
  count = length(var.secret_arns) + length(var.ssm_parameter_arns) > 0 ? 1 : 0

  dynamic "statement" {
    for_each = length(var.secret_arns) > 0 ? [1] : []

    content {
      sid       = "ReadSecrets"
      actions   = ["secretsmanager:GetSecretValue"]
      resources = var.secret_arns
    }
  }

  dynamic "statement" {
    for_each = length(var.ssm_parameter_arns) > 0 ? [1] : []

    content {
      sid       = "ReadParameters"
      actions   = ["ssm:GetParameters"]
      resources = var.ssm_parameter_arns
    }
  }
}

resource "aws_iam_role_policy" "execution_secrets" {
  count = length(var.secret_arns) + length(var.ssm_parameter_arns) > 0 ? 1 : 0

  name   = "read-secrets"
  role   = aws_iam_role.execution.id
  policy = data.aws_iam_policy_document.execution_secrets[0].json
}

# ---------------------------------------------------------------------------
# Task role: the identity the application code runs as. Permissions come from
# the caller (task_role_policies) plus the collector's needs when enabled.
# ---------------------------------------------------------------------------

resource "aws_iam_role" "task" {
  name                 = "${var.name}-task"
  permissions_boundary = var.permissions_boundary_arn
  assume_role_policy   = data.aws_iam_policy_document.ecs_tasks_assume.json
}

resource "aws_iam_role_policy" "task" {
  for_each = var.task_role_policies

  name   = each.key
  role   = aws_iam_role.task.id
  policy = each.value
}

data "aws_iam_policy_document" "otel" {
  statement {
    sid = "XRay"
    actions = [
      "xray:PutTraceSegments",
      "xray:PutTelemetryRecords",
      "xray:GetSamplingRules",
      "xray:GetSamplingTargets",
      "xray:GetSamplingStatisticSummaries",
    ]
    resources = ["*"]
  }

  statement {
    sid       = "Metrics"
    actions   = ["cloudwatch:PutMetricData"]
    resources = ["*"]
  }

  statement {
    sid = "EmfLogs"
    actions = [
      "logs:CreateLogGroup",
      "logs:CreateLogStream",
      "logs:PutLogEvents",
      "logs:DescribeLogStreams",
      "logs:DescribeLogGroups",
    ]
    resources = ["*"]
  }
}

resource "aws_iam_role_policy" "otel" {
  count = var.enable_otel_sidecar ? 1 : 0

  name   = "otel-collector"
  role   = aws_iam_role.task.id
  policy = data.aws_iam_policy_document.otel.json
}

# ECS Exec (shell into a running task) needs these on the task role.
data "aws_iam_policy_document" "exec" {
  statement {
    actions = [
      "ssmmessages:CreateControlChannel",
      "ssmmessages:CreateDataChannel",
      "ssmmessages:OpenControlChannel",
      "ssmmessages:OpenDataChannel",
    ]
    resources = ["*"]
  }
}

resource "aws_iam_role_policy" "exec" {
  count = var.enable_execute_command ? 1 : 0

  name   = "ecs-exec"
  role   = aws_iam_role.task.id
  policy = data.aws_iam_policy_document.exec.json
}

# ---------------------------------------------------------------------------
# Task definition and service
# ---------------------------------------------------------------------------

resource "aws_ecs_task_definition" "this" {
  family                   = var.name
  requires_compatibilities = ["FARGATE"]
  network_mode             = "awsvpc"
  cpu                      = var.cpu
  memory                   = var.memory
  execution_role_arn       = aws_iam_role.execution.arn
  task_role_arn            = aws_iam_role.task.arn
  container_definitions    = jsonencode(local.container_definitions)

  runtime_platform {
    operating_system_family = "LINUX"
    cpu_architecture        = var.cpu_architecture
  }
}

# Skipped for one-off tasks (for example database migrations), which are
# started with `aws ecs run-task` against the task definition above.
resource "aws_ecs_service" "this" {
  count = var.create_service ? 1 : 0

  name            = var.name
  cluster         = var.cluster_arn
  task_definition = aws_ecs_task_definition.this.arn
  desired_count   = var.desired_count

  platform_version       = "LATEST"
  enable_execute_command = var.enable_execute_command
  propagate_tags         = "SERVICE"

  capacity_provider_strategy {
    capacity_provider = var.capacity_provider
    weight            = 1
  }

  network_configuration {
    subnets          = var.subnet_ids
    security_groups  = var.security_group_ids
    assign_public_ip = var.assign_public_ip
  }

  dynamic "load_balancer" {
    for_each = var.load_balancer == null ? [] : [var.load_balancer]

    content {
      target_group_arn = load_balancer.value.target_group_arn
      container_name   = var.container_name
      container_port   = var.container_port
    }
  }

  health_check_grace_period_seconds = var.load_balancer == null ? null : var.health_check_grace_period_seconds

  deployment_minimum_healthy_percent = var.deployment_minimum_healthy_percent
  deployment_maximum_percent         = 200

  deployment_circuit_breaker {
    enable   = true
    rollback = true
  }

  lifecycle {
    precondition {
      condition     = var.load_balancer == null || var.container_port != null
      error_message = "container_port is required when load_balancer is set."
    }
  }
}
