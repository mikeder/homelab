# UniFi OS Server

Web UI: `https://unifi.sqweeb.net` (LAN/VPN only, routed in
[traefik-private/rules.yml](../traefik-private/rules.yml)). Runs on net-docker-01. If
Traefik is down: `https://192.168.1.227:11443` (self-signed certificate).

## Moving to another host

1. Download a backup from Settings > Control Plane > Backups, and keep a copy off the server.
2. Set the inform host override to the new IP and wait a few minutes. Don't remove the
   access points: that deletes their keys from the server.
3. Stop the stack, copy `unifi/data`, change `UOS_SYSTEM_IP`, and start it on the new host.
4. Check that every AP comes back online. If one doesn't, SSH to it and run
   `set-inform http://192.168.1.227:8080/inform` (with the new IP).

## Adding APs

The container isn't on the host network, so new APs may not be discovered automatically.
SSH to the AP and run the `set-inform` command above, then adopt it in the UI.

## Upgrading

Take a backup, then change the image tag. Each
[release](https://github.com/lemker/unifi-os-server/releases) says which UniFi OS Server
version it carries.
