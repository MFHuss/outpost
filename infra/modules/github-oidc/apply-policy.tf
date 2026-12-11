# What the apply role may do: manage the resources in modules/environment and
# run deploy.yml (push images, snapshot the database, run the migrate task).
# Split into three managed policies to stay under the 6,144 character limit.
#
# UNVERIFIED: nothing has been applied yet, so expect a few AccessDenied errors
# on the first apply. Add the missing action here and re-apply bootstrap; do not
# attach AdministratorAccess.

locals {
  workload_roles = "${local.account_arn}:role/${local.name}-*"
  boundary_arn   = "${local.account_arn}:policy/${local.boundary_name}"
  in_region      = { StringEquals = { "aws:RequestedRegion" = local.region } }

  apply_iam = jsonencode({
    Version = "2012-10-17"
    Statement = [
      { Sid = "ReadIam", Effect = "Allow", Action = ["iam:Get*", "iam:List*"], Resource = "*" },
      # A role can only be created, or given permissions, if it carries the
      # boundary.
      {
        Sid       = "CreateBoundedRoles"
        Effect    = "Allow"
        Action    = ["iam:CreateRole", "iam:PutRolePermissionsBoundary", "iam:PutRolePolicy"]
        Resource  = local.workload_roles
        Condition = { StringEquals = { "iam:PermissionsBoundary" = local.boundary_arn } }
      },
      {
        Sid      = "AttachExecutionPolicyOnly"
        Effect   = "Allow"
        Action   = ["iam:AttachRolePolicy"]
        Resource = local.workload_roles
        Condition = {
          StringEquals = { "iam:PermissionsBoundary" = local.boundary_arn }
          ArnEquals    = { "iam:PolicyARN" = "${local.arn_prefix}:iam::aws:policy/service-role/AmazonECSTaskExecutionRolePolicy" }
        }
      },
      {
        Sid    = "ManageWorkloadRoles"
        Effect = "Allow"
        Action = [
          "iam:DeleteRole",
          "iam:DeleteRolePolicy",
          "iam:DetachRolePolicy",
          "iam:TagRole",
          "iam:UntagRole",
          "iam:UpdateAssumeRolePolicy",
          "iam:UpdateRole",
          "iam:UpdateRoleDescription",
        ]
        Resource = local.workload_roles
      },
      {
        Sid      = "PassWorkloadRoles"
        Effect   = "Allow"
        Action   = ["iam:PassRole"]
        Resource = local.workload_roles
        Condition = {
          StringEquals = {
            "iam:PassedToService" = ["ecs-tasks.amazonaws.com", "scheduler.amazonaws.com", "vpc-flow-logs.amazonaws.com"]
          }
        }
      },
      {
        Sid      = "ServiceLinkedRoles"
        Effect   = "Allow"
        Action   = ["iam:CreateServiceLinkedRole"]
        Resource = "${local.account_arn}:role/aws-service-role/*"
        Condition = {
          StringEquals = {
            "iam:AWSServiceName" = [
              "ecs.amazonaws.com",
              "elasticloadbalancing.amazonaws.com",
              "email.cognito-idp.amazonaws.com",
              "rds.amazonaws.com",
              "wafv2.amazonaws.com",
            ]
          }
        }
      },
      { Sid = "StateObjects", Effect = "Allow", Action = ["s3:DeleteObject", "s3:GetObject", "s3:PutObject"], Resource = "${var.state_bucket_arn}/*" },
      { Sid = "StateBucket", Effect = "Allow", Action = ["s3:GetBucketLocation", "s3:GetBucketVersioning", "s3:ListBucket"], Resource = var.state_bucket_arn },
      { Sid = "StateKey", Effect = "Allow", Action = ["kms:Decrypt", "kms:GenerateDataKey"], Resource = var.state_kms_key_arn },
    ]
  })

  apply_compute = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Sid    = "Network"
        Effect = "Allow"
        Action = [
          "ec2:AssociateRouteTable",
          "ec2:AttachInternetGateway",
          "ec2:AuthorizeSecurityGroup*",
          "ec2:CreateFlowLogs",
          "ec2:CreateInternetGateway",
          "ec2:CreateRoute",
          "ec2:CreateRouteTable",
          "ec2:CreateSecurityGroup",
          "ec2:CreateSubnet",
          "ec2:CreateTags",
          "ec2:CreateVpc",
          "ec2:CreateVpcEndpoint",
          "ec2:DeleteFlowLogs",
          "ec2:DeleteInternetGateway",
          "ec2:DeleteRoute",
          "ec2:DeleteRouteTable",
          "ec2:DeleteSecurityGroup",
          "ec2:DeleteSubnet",
          "ec2:DeleteTags",
          "ec2:DeleteVpc",
          "ec2:DeleteVpcEndpoints",
          "ec2:Describe*",
          "ec2:DetachInternetGateway",
          "ec2:DisassociateRouteTable",
          "ec2:ModifySecurityGroupRules",
          "ec2:ModifySubnetAttribute",
          "ec2:ModifyVpcAttribute",
          "ec2:ModifyVpcEndpoint",
          "ec2:ReplaceRoute",
          "ec2:ReplaceRouteTableAssociation",
          "ec2:RevokeSecurityGroup*",
          "ec2:UpdateSecurityGroupRuleDescriptions*",
        ]
        Resource  = "*"
        Condition = local.in_region
      },
      {
        Sid    = "RegionalServices"
        Effect = "Allow"
        Action = [
          "acm:DescribeCertificate",
          "acm:ListCertificates",
          "acm:ListTagsForCertificate",
          "cognito-idp:*",
          "ecs:*",
          "elasticloadbalancing:*",
          "rds:*",
          "wafv2:*",
        ]
        Resource  = "*"
        Condition = local.in_region
      },
      { Sid = "EcrLogin", Effect = "Allow", Action = ["ecr:GetAuthorizationToken"], Resource = "*" },
      { Sid = "Registry", Effect = "Allow", Action = ["ecr:*"], Resource = "${local.arn_prefix}:ecr:${local.regional}:repository/outpost/*" },
      # CloudFront is global and most of its actions take no resource.
      { Sid = "Cdn", Effect = "Allow", Action = ["cloudfront:*"], Resource = "*" },
    ]
  })
}
