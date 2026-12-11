#!/usr/bin/env bash
# Creates or updates the API firewall. Not CloudFormation: projects deny it in us-east-1,
# where CloudFront web ACLs must live.
#   infra/waf.sh         count only: log what would be blocked, block nothing
#   infra/waf.sh block   enforce
# Then update stack `exo` with ApiWebAclArn=<the ARN printed at the end>.
set -euo pipefail
cd "$(dirname "$0")"
export AWS_PROFILE=${AWS_PROFILE:-exo-ultimate} AWS_REGION=us-east-1
name=exo-api
log_group=aws-waf-logs-$name # WAF requires the aws-waf-logs- prefix

case ${1:-count} in
  # SizeRestrictions_BODY stays counted in both: schedule imports and event uploads exceed 8 KB.
  block) rules=$(cat waf-rules.json) ;;
  count) rules=$(jq 'map(if .Action then .Action = {Count: {}} else .OverrideAction = {Count: {}} end)' waf-rules.json) ;;
  *) echo "usage: $0 [count|block]" >&2; exit 1 ;;
esac

acl=(--scope CLOUDFRONT --name $name)
settings=(--default-action Allow={} --rules "$rules"
  --visibility-config CloudWatchMetricsEnabled=true,SampledRequestsEnabled=false,MetricName=$name)
id=$(aws wafv2 list-web-acls --scope CLOUDFRONT --query "WebACLs[?Name=='$name'].Id" --output text)
if [[ -z $id || $id == None ]]; then
  aws wafv2 create-web-acl "${acl[@]}" "${settings[@]}" >/dev/null
  id=$(aws wafv2 list-web-acls --scope CLOUDFRONT --query "WebACLs[?Name=='$name'].Id" --output text)
else
  lock=$(aws wafv2 get-web-acl "${acl[@]}" --id "$id" --query LockToken --output text)
  aws wafv2 update-web-acl "${acl[@]}" --id "$id" --lock-token "$lock" "${settings[@]}" >/dev/null
fi
arn=$(aws wafv2 get-web-acl "${acl[@]}" --id "$id" --query WebACL.ARN --output text)

account=$(aws sts get-caller-identity --query Account --output text)
log_arn=arn:aws:logs:$AWS_REGION:$account:log-group:$log_group
if [[ $(aws logs describe-log-groups --log-group-name-prefix $log_group --query 'length(logGroups)') == 0 ]]; then
  aws logs create-log-group --log-group-name $log_group
fi
aws logs put-retention-policy --log-group-name $log_group --retention-in-days 30
aws logs put-resource-policy --policy-name exo-waf-log-delivery --policy-document "$(jq -n \
  --arg account "$account" --arg group "$log_arn:*" --arg source "arn:aws:logs:$AWS_REGION:$account:*" '{
  Version: "2012-10-17",
  Statement: [{
    Effect: "Allow", Principal: {Service: "delivery.logs.amazonaws.com"},
    Action: ["logs:CreateLogStream", "logs:PutLogEvents"], Resource: $group,
    Condition: {StringEquals: {"aws:SourceAccount": $account}, ArnLike: {"aws:SourceArn": $source}}
  }]
}')" >/dev/null

# Only blocked or counted requests are kept; headers that grant access are redacted.
aws wafv2 put-logging-configuration --logging-configuration "$(jq -n --arg acl "$arn" --arg group "$log_arn" '{
  ResourceArn: $acl,
  LogDestinationConfigs: [$group],
  RedactedFields: [("authorization", "cookie", "x-device-id") | {SingleHeader: {Name: .}}],
  LoggingFilter: {DefaultBehavior: "DROP", Filters: [{
    Behavior: "KEEP", Requirement: "MEETS_ANY",
    Conditions: [("BLOCK", "COUNT") | {ActionCondition: {Action: .}}]
  }]}
}')" >/dev/null

echo "$arn"
