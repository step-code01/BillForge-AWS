"""Clean teardown script that empties BillForge S3 buckets and deletes the CloudFormation stack."""

from __future__ import annotations

import argparse
import os

import boto3
from botocore.exceptions import ClientError


def _empty_bucket(s3, bucket_name: str) -> None:
    try:
        s3.head_bucket(Bucket=bucket_name)
    except ClientError:
        return

    print(f"Emptying bucket s3://{bucket_name}...")
    paginator = s3.get_paginator("list_objects_v2")
    for page in paginator.paginate(Bucket=bucket_name):
        objs = [{"Key": o["Key"]} for o in page.get("Contents", [])]
        if objs:
            s3.delete_objects(Bucket=bucket_name, Delete={"Objects": objs})


def main() -> None:
    parser = argparse.ArgumentParser(description="Destroy BillForge AWS resources")
    parser.add_argument("--stack-name", default="billforge-prod")
    parser.add_argument("--project-name", default="billforge")
    parser.add_argument("--region", default=os.environ.get("AWS_REGION") or os.environ.get("AWS_DEFAULT_REGION") or "ap-south-1")
    args = parser.parse_args()

    session = boto3.Session(region_name=args.region)
    sts = session.client("sts")
    account_id = sts.get_caller_identity()["Account"]
    s3 = session.client("s3")
    cfn = session.client("cloudformation")

    for suffix in ("storage", "portal", "artifacts"):
        _empty_bucket(s3, f"{args.project_name}-{suffix}-{account_id}-{args.region}")

    print(f"Deleting CloudFormation stack '{args.stack_name}'...")
    cfn.delete_stack(StackName=args.stack_name)
    waiter = cfn.get_waiter("stack_delete_complete")
    waiter.wait(StackName=args.stack_name, WaiterConfig={"Delay": 5, "MaxAttempts": 120})

    artifacts_bucket = f"{args.project_name}-artifacts-{account_id}-{args.region}"
    try:
        s3.delete_bucket(Bucket=artifacts_bucket)
    except ClientError:
        pass

    print("BillForge AWS teardown complete.")


if __name__ == "__main__":
    main()
