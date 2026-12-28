# ddns

Keeps the `sqweeb.net` A record in Route53 pointed at the home IP. Every public hostname
is a CNAME to the apex, so this one record is all that changes when Fios hands out a new
address.

Every 5 minutes, [update-ip.sh](update-ip.sh) gets the public IPv4 from
`checkip.amazonaws.com` (with `api.ipify.org` and `ipv4.icanhazip.com` as fallbacks),
reads the record from Route53 and UPSERTs it only if the two differ. It runs in the
official `amazon/aws-cli` image and logs only changes and errors:

```bash
docker logs ddns
# 2026-12-28T18:00:00Z sqweeb.net: 100.36.94.7 -> 96.241.59.80 (PENDING)
```

## Secrets: `ddns/.env` (on the server, never committed)

Copy `.env.example` and fill in the keys from the next step. Compose refuses to start
without them.

## Route53 access (one-time)

A separate IAM user whose only write permission is UPSERT on the `sqweeb.net` A record in
zone `Z3LJL2436H8SQE` ([iam-ddns-policy.json](iam-ddns-policy.json)). If the keys leak,
that one record is all they can change.

```bash
aws iam create-user --user-name ddns
aws iam put-user-policy --user-name ddns --policy-name route53-ddns \
  --policy-document file://ddns/iam-ddns-policy.json
aws iam create-access-key --user-name ddns   # -> ddns/.env
```

To check the policy allows the change the script makes ("allowed" means it does):

```bash
aws iam simulate-principal-policy \
  --policy-source-arn "$(aws iam get-user --user-name ddns --query User.Arn --output text)" \
  --action-names route53:ChangeResourceRecordSets \
  --resource-arns arn:aws:route53:::hostedzone/Z3LJL2436H8SQE \
  --context-entries \
    ContextKeyName=route53:ChangeResourceRecordSetsNormalizedRecordNames,ContextKeyValues=sqweeb.net,ContextKeyType=stringList \
    ContextKeyName=route53:ChangeResourceRecordSetsRecordTypes,ContextKeyValues=A,ContextKeyType=stringList \
    ContextKeyName=route53:ChangeResourceRecordSetsActions,ContextKeyValues=UPSERT,ContextKeyType=stringList \
  --query 'EvaluationResults[0].EvalDecision'
```

## Testing

Run one check in the foreground. It prints nothing if the record is already right:

```bash
docker compose -f ddns/docker-compose.yml run --rm ddns --once
```

## After an IP change

- DNS catches up within the TTL (300 s) after the update.
- WireGuard clients look up `vpn.sqweeb.net` only when the tunnel starts, so connected
  clients need to reconnect.
