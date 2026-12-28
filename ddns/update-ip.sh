#!/bin/bash
# Keeps a Route53 A record (the sqweeb.net apex) pointed at this network's public IPv4.
# Every INTERVAL seconds: ask a public "what is my IP" service, read the record from
# Route53, and UPSERT it only when the two differ. Logs only changes and errors.
#
# Usage: update-ip.sh [--once]   (--once: check one time and exit, for testing)
set -uo pipefail

: "${HOSTED_ZONE_ID:?set HOSTED_ZONE_ID}"
: "${RECORD_NAME:?set RECORD_NAME}"
INTERVAL=${INTERVAL:-300}
TTL=${TTL:-300}
SOURCES=(https://checkip.amazonaws.com https://api.ipify.org https://ipv4.icanhazip.com)

log() { echo "$(date -u +%FT%TZ) $*" >&2; }  # stderr: never mixed into captured output

valid_ipv4() {
    local IFS=. octet
    [[ $1 =~ ^[0-9]{1,3}(\.[0-9]{1,3}){3}$ ]] || return 1
    for octet in $1; do ((10#$octet <= 255)) || return 1; done
}

# First valid answer from SOURCES, in order.
public_ip() {
    local src ip
    for src in "${SOURCES[@]}"; do
        ip=$(curl -4 -fsS --max-time 10 "$src" 2>/dev/null | tr -d '[:space:]') || continue
        if valid_ipv4 "$ip"; then
            echo "$ip"
            return 0
        fi
        log "ignoring bad answer from $src: ${ip:0:40}"
    done
    return 1
}

# The record's current value straight from Route53 (no resolver caching), "None" if absent.
record_ip() {
    aws route53 list-resource-record-sets --hosted-zone-id "$HOSTED_ZONE_ID" \
        --query "ResourceRecordSets[?Name=='${RECORD_NAME}.' && Type=='A'].ResourceRecords[0].Value | [0]" \
        --output text
}

check() {
    local ip current change status
    if ! ip=$(public_ip); then
        log "could not get the public IP from any source"
        return 1
    fi
    if ! current=$(record_ip); then
        log "could not read $RECORD_NAME from Route53"
        return 1
    fi
    [ "$ip" = "$current" ] && return 0

    change=$(printf '{"Comment":"ddns","Changes":[{"Action":"UPSERT","ResourceRecordSet":{"Name":"%s","Type":"A","TTL":%d,"ResourceRecords":[{"Value":"%s"}]}}]}' \
        "$RECORD_NAME" "$TTL" "$ip")
    if status=$(aws route53 change-resource-record-sets --hosted-zone-id "$HOSTED_ZONE_ID" \
        --change-batch "$change" --query ChangeInfo.Status --output text); then
        log "$RECORD_NAME: $current -> $ip ($status)"
    else
        log "failed to update $RECORD_NAME to $ip"
        return 1
    fi
}

if [ "${1:-}" = "--once" ]; then
    check
    exit
fi

trap 'exit 0' TERM INT
log "watching $RECORD_NAME every ${INTERVAL}s"
while true; do
    check
    sleep "$INTERVAL" &
    wait $!
done
