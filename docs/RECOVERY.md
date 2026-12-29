# Recovery

What to do when the API, the database or a release breaks. Everything is in **us-east-2**, stack `exo`. First run `aws login --profile exo-ultimate` and `export AWS_PROFILE=exo-ultimate AWS_REGION=us-east-2`.

Steps marked **untested** have never been run. Fill in the drill table below when they have.

**Accepted loss:** up to about 5 minutes of data, going back at most 7 days. Phones keep scoring offline meanwhile and upload later.

## Everything stopped at once: project paused by AWS

Signs: the site and API are down together, and commands that used to work say "Access Denied".

1. In [AWS Settings](https://settings.aws.com) > Billing, see why the project is paused and reactivate it. **Do this within 90 days: after that AWS deletes the project's data.**
2. Start the database if it is stopped: `aws rds start-db-instance --db-instance-identifier exo-db`
3. Check `https://api.exoteric.llc/health`, then sign in to the web app. `/health` does not touch the database; a signed-in page does.
4. No backups run while the project is paused. Take one now: `aws rds create-db-snapshot --db-instance-identifier exo-db --db-snapshot-identifier exo-db-after-pause-$(date +%Y%m%d)`

## Bad API release: go back to the previous package

The code bucket keeps each `function.zip` for 30 days after a newer one replaces it. For anything older, check out the old `main` commit, run `pnpm install --frozen-lockfile` and package it again. List what is there, newest first:

```bash
aws s3api list-object-versions --bucket "$(aws cloudformation describe-stacks --stack-name exo --query "Stacks[0].Outputs[?OutputKey=='CodeBucket'].OutputValue" --output text)" --prefix exo-api/function.zip --query 'Versions[].[LastModified,VersionId]' --output text
```

Then update the stack with the older version id and nothing else changed:

```bash
old=<version id>
params=$(aws cloudformation describe-stacks --stack-name exo --query 'Stacks[0].Parameters[].ParameterKey' --output json | jq --arg old "$old" 'map(if . == "ApiCodeVersion" then {ParameterKey: ., ParameterValue: $old} else {ParameterKey: ., UsePreviousValue: true} end)')
aws cloudformation update-stack --stack-name exo --use-previous-template --capabilities CAPABILITY_IAM CAPABILITY_NAMED_IAM --parameters "$params"
aws cloudformation wait stack-update-complete --stack-name exo
```

To go forward again, run the same commands with the newer version id.

Migrations are not undone. The old code must work with the new tables, so add columns in one release and remove old ones in a later release.

**Web:** revert the pull request on `main`; Amplify rebuilds.

## Lost or damaged data: restore the database (steps 1 and 2 tested)

1. Restore to a new instance beside the old one. Allow about 25 minutes: the data is back after about 8, but the instance is only `available` for step 2 once its first backup is done. Pick a time just before the damage, in UTC:

   ```bash
   aws rds restore-db-instance-to-point-in-time --source-db-instance-identifier exo-db --target-db-instance-identifier exo-db-restored \
     --restore-time 2027-01-01T12:00:00Z --db-instance-class db.t4g.micro --no-publicly-accessible --deletion-protection \
     --max-allocated-storage 50 \
     --db-subnet-group-name "$(aws rds describe-db-instances --db-instance-identifier exo-db --query 'DBInstances[0].DBSubnetGroup.DBSubnetGroupName' --output text)" \
     --vpc-security-group-ids "$(aws rds describe-db-instances --db-instance-identifier exo-db --query 'DBInstances[0].VpcSecurityGroups[0].VpcSecurityGroupId' --output text)"
   aws rds wait db-instance-available --db-instance-identifier exo-db-restored
   ```

2. Give it its own managed password: `aws rds modify-db-instance --db-instance-identifier exo-db-restored --manage-master-user-password --apply-immediately`
3. **Untested:** point the API at it. In `infra/aws.yaml`, the endpoint in `DATABASE_URL`, `DB_SECRET_ARN` and the secret in `ApiRole` all come from `Database`; replace them with the restored instance's values and update the stack.
4. Sign in and check the data. Keep the old instance until then.

**Older than 7 days, or the database and its own backups are gone:** use a daily copy from the locked vault `exo-locked`, kept for 14 days. List the copies, then restore one in place of step 1:

```bash
aws rds describe-db-snapshots --snapshot-type awsbackup --query 'DBSnapshots[].[SnapshotCreateTime,DBSnapshotIdentifier]' --output text
aws rds restore-db-instance-from-db-snapshot --db-instance-identifier exo-db-restored --db-snapshot-identifier <name from the list> \
  --db-instance-class db.t4g.micro --no-publicly-accessible --deletion-protection \
  --db-subnet-group-name <subnet group> --vpc-security-group-ids <security group>
```

The subnet group and security group are `DatabaseSubnetGroup` and `DatabaseSecurityGroup` in the stack's resources. This command can't set storage growth, so add `--max-allocated-storage 50` to step 2.

**Sign-ins** live in Cognito, which has no backup. The user pool is kept if the stack is deleted; if the pool itself is lost, everyone needs a new account and invitation.

## Emergency switches

| Problem                           | Switch                                                                                                          |
| --------------------------------- | --------------------------------------------------------------------------------------------------------------- |
| Attack or flood on the API        | `infra/waf.sh block` enforces the firewall; `infra/waf.sh` goes back to counting                                |
| Unwanted sign-ups                 | `AllowAdminCreateUserOnly: true` in `infra/aws.yaml`, then update the stack (closed now)                        |
| A broken app version in the field | Raise `MIN_CLIENT_VERSION` in `apps/api/src/app.ts` and release the API; older apps show only the update screen |

## Drills

| Drill                | Date       | Time taken                                                | Result                                                                               |
| -------------------- | ---------- | --------------------------------------------------------- | ------------------------------------------------------------------------------------ |
| Restore the database | 2026-12-29 | 8 min until the data was restored, 21 min until available | Steps 1 and 2 worked on a separate copy. Not checked: the data inside it, and step 3 |
| Roll back the API    | 2026-12-29 | 25 s until live, 34 s in all; 33 s to go forward again    | Worked, public requests answered. No migration was involved                          |
| Restore from the locked vault | 2026-12-29 | 8 min to take the copy; 3 min until the data was restored, 7 min until available | The restore and step 2 worked on a separate copy. Not checked: the data inside it, and step 3 |
