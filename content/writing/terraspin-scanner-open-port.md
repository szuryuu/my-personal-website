---
title: "My Terraform Scanner Scored One Open Port 85 and All 65,536 Ports 25"
description: "I tried to fool my own AWS security rules for Terraform plans. Moving a port range by one was enough. Here is what broke, and jq checks that do better."
date: 2026-12-28
tags: ["AWS", "Terraform", "Security", "IAM", "S3", "DevSecOps"]
---

I maintain [Terraspin](https://github.com/terraspin/terraspin), an open source CLI that reads `terraform show -json` and scores how risky the plan is. Open port 22 to the internet and it says CRITICAL, score 85. Open every TCP port, including 22, and it says LOW, score 25. So I spent some time breaking my own rules to see how deep that goes.

## How far do you have to move a port to hide it?

One. You can check it without an AWS account, because the test plans in the repository were generated offline. You need Terraspin v0.3.0 on your `PATH`, and `jq`.

```bash
git clone --branch v0.3.0 https://github.com/terraspin/terraspin
cd terraspin

scan() {
  terraspin --no-ai --fail-on high "$1" > out.txt 2>/dev/null
  echo "exit=$? $(sed -n 's/.*Overall Risk *//p' out.txt)"
}

while read -r from to; do
  jq --argjson f "$from" --argjson t "$to" \
    '.resource_changes[0].change.after |= (.from_port = $f | .to_port = $t)' \
    testdata/aws/sg_ingress_rule_ssh_world/plan.json > edited.json
  echo "ports $from-$to: $(scan edited.json)"
done <<'PORTS'
22 22
21 22
0 65535
PORTS
```

```text
ports 22-22: exit=1 CRITICAL (score: 85)
ports 21-22: exit=0 LOW (score: 25)
ports 0-65535: exit=0 LOW (score: 25)
```

The rule compares `from_port` with 22 and stops there. Start the range at 21 and the score drops 60 points, while the firewall gets wider. With `--fail-on high`, that is the difference between a blocked pull request and a green check.

## Can you write "everyone" so the scanner misses it?

Yes, and AWS documents the spelling. For anonymous users, `"Principal": "*"` and `"Principal": {"AWS": "*"}` are [equivalent](https://docs.aws.amazon.com/IAM/latest/UserGuide/reference_policies_elements_principal.html#principal-anonymous). I put both into the same bucket policy:

```bash
for principal in '"*"' '{"AWS":"*"}'; do
  jq --argjson p "$principal" \
    '.resource_changes[0].change.after.policy |=
      (fromjson | .Statement[0].Principal = $p | tojson)' \
    testdata/aws/s3_policy_restricted/plan.json > edited.json
  echo "$principal: $(scan edited.json)"
done
```

```text
"*": exit=1 HIGH (score: 60)
{"AWS":"*"}: exit=0 LOW (score: 18)
```

Same access, 42 points apart. (New S3 buckets [block public access by default](https://docs.aws.amazon.com/AmazonS3/latest/userguide/access-control-block-public-access.html), so AWS may still save you here. My scanner did not.)

IAM has the same hole. This turns `"Action": "*"` into `"Action": ["*"]`, which is still full admin:

```bash
jq '.resource_changes[0].change.after.policy |=
    (fromjson | .Statement[0].Action = ["*"] | tojson)' \
  testdata/aws/iam_wildcard/plan.json > edited.json
echo "before: $(scan testdata/aws/iam_wildcard/plan.json)"
echo "after:  $(scan edited.json)"
```

```text
before: exit=1 CRITICAL (score: 85)
after:  exit=0 LOW (score: 25)
```

The cause is simple. This is the whole match for the S3 rule:

```yaml
match:
  resource_type_pattern: aws_s3_bucket_policy
  attribute_path: policy
  contains: '"Principal":"*"'
  attribute_path_2: policy
  contains_2: '"Effect":"Allow"'
```

It is Ctrl+F with a severity attached. It never parses the policy, so it only finds the spelling I thought of.

## Does it also flag things that are fine?

It does. The repository has five plans for that:

| Plan | What it does | What Terraspin says |
| --- | --- | --- |
| `s3_policy_deny_tls` | Denies plain HTTP, allows one principal | HIGH, public bucket policy |
| `s3_policy_allow_conditioned` | Allows `*`, only through one VPC endpoint | HIGH, public bucket policy |
| `iam_deny_all` | Denies every action | CRITICAL, allows every action |
| `iam_split_statements` | Every action on one bucket, one action everywhere | CRITICAL, allows every action on everything |
| `sg_ingress_rule_udp_22` | Opens UDP 22 | CRITICAL, public SSH |

The first one bothers me most. Denying requests where `aws:SecureTransport` is false is how AWS documents [enforcing HTTPS on a bucket](https://docs.aws.amazon.com/AmazonS3/latest/userguide/UsingEncryptionInTransit.html). The word `Allow` appears in a different statement, the search finds both strings, and a bucket gets flagged for following the docs.

All of these inputs were picked to break the rules, so please don't read them as an error rate.

## What does a better check look like?

For ports, ask whether the range contains 22:

```bash
cat > public-ssh.jq <<'JQ'
.resource_changes[]
| select(.type == "aws_vpc_security_group_ingress_rule")
| .address as $addr
| .change.after
| select(.cidr_ipv4 == "0.0.0.0/0")
| select(.ip_protocol == "-1"
    or (.ip_protocol == "tcp" and .from_port <= 22 and .to_port >= 22))
| "\($addr): port 22 is open to the internet"
JQ
for s in ssh_world range_world udp_22; do
  echo "$s: $(jq -r -f public-ssh.jq "testdata/aws/sg_ingress_rule_$s/plan.json")"
done
```

```text
ssh_world: aws_vpc_security_group_ingress_rule.public: port 22 is open to the internet
range_world: aws_vpc_security_group_ingress_rule.public: port 22 is open to the internet
udp_22: 
```

That fixes the miss and the UDP false alarm at once. It still ignores IPv6 and inline security group rules.

For policies, parse the JSON and look at one statement at a time. In a plan the policy is a JSON string inside JSON, so it needs `fromjson`:

```bash
cat > s3-public.jq <<'JQ'
def list: if type == "array" then . else [.] end;
.resource_changes[]
| select(.type == "aws_s3_bucket_policy")
| .address as $addr
| .change.after.policy | fromjson | .Statement | list | .[]
| select(.Effect == "Allow")
| select(.Principal == "*"
    or ((.Principal | objects | .AWS // [] | list | index("*")) != null))
| if .Condition
  then "\($addr): public, limited by \(.Condition | keys | join(", "))"
  else "\($addr): public, no condition" end
JQ
for s in s3_public s3_policy_deny_tls s3_policy_allow_conditioned; do
  echo "$s: $(jq -r -f s3-public.jq "testdata/aws/$s/plan.json")"
done
```

```text
s3_public: aws_s3_bucket_policy.public: public, no condition
s3_policy_deny_tls: 
s3_policy_allow_conditioned: aws_s3_bucket_policy.allow_conditioned: public, limited by StringEquals
```

It handles both spellings of "everyone", and the HTTPS policy goes quiet. I left the VPC endpoint case visible on purpose. S3 treats a fixed `aws:SourceVpce` as non-public but [a wildcard value as public](https://docs.aws.amazon.com/AmazonS3/latest/userguide/access-control-block-public-access.html#access-control-block-public-access-policy-status), so a condition alone proves nothing.

## Why not let AWS answer the question?

If your pipeline has AWS credentials, you probably should. IAM Access Analyzer has a [`check-no-public-access`](https://docs.aws.amazon.com/IAM/latest/UserGuide/access-analyzer-custom-policy-checks.html) command that evaluates what a resource policy grants. I haven't run it on these plans, because their ARNs are fake. Custom policy checks are also [billed per call](https://aws.amazon.com/iam/access-analyzer/pricing).

I still want the offline version, for pull requests that should not get AWS credentials. It just has to stop guessing from text.

## What comes next?

Some of these problems were not surprises. Terraspin's [known limitations](https://github.com/terraspin/terraspin/blob/v0.3.0/docs/aws-rules.md#known-limitations) already call out the false positives and the full port range. But I hadn't accounted for equivalent spellings like `{"AWS":"*"}` or `["*"]`; I found those while trying to break the scanner for this post.

The fix isn't another pattern. The rule engine needs to understand port ranges and parse policy statements instead of searching their serialized text. Version 0.3.0 isn't built for that yet, and I'm sure there are edge cases I haven't found. If you discover another one, please [open an issue](https://github.com/terraspin/terraspin/issues) with the smallest Terraform plan that reproduces it.

*I build Terraspin with AI coding agents, and I used AI to help draft this post.*
