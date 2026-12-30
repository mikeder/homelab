#!/bin/bash
# Starts Navidrome after a reboot, once the TrueNAS music share can be mounted.
# Docker gives up on a container if its NFS volume can't be mounted at boot (network not up
# yet, or TrueNAS still starting), so this retries every 30 seconds for up to 30 minutes.
#
# Installed in meder's crontab on priv-docker-01:
#   @reboot /home/meder/homelab/navidrome/start-on-boot.sh
# Log: journalctl -t navidrome-boot
export PATH=/usr/local/bin:/usr/bin:/bin

for try in $(seq 60); do
    if [ "$(docker inspect -f '{{.State.Running}}' navidrome 2>/dev/null)" = true ]; then
        logger -t navidrome-boot "running (try $try)"
        exit 0
    fi
    if err=$(docker start navidrome 2>&1 >/dev/null); then
        logger -t navidrome-boot "started (try $try)"
        exit 0
    fi
    logger -t navidrome-boot "try $try failed: ${err:0:300}"
    sleep 30
done
logger -t navidrome-boot "gave up after 30 minutes"
exit 1
