# UniFi OS Server

Web UI: `https://unifi.sqweeb.net` (LAN/VPN only, routed in
[traefik/rules.yml](../traefik/rules.yml)). If Traefik is down:
`https://192.168.1.248:11443` (self-signed certificate).

## Migrating from the Network Application

Moving the old `unifi-network-application` + `unifi-db` containers over. Their data can't
be reused in place; settings and adopted devices move with a `.unf` backup.

1. In the old UI (`https://192.168.1.248:8443`), note the version and download a backup
   from Settings > System > Backups. Keep a copy off the server.
2. On the server, **before** pulling this change, stop the old containers (both use 8080,
   3478, 5514 and 6789): `cd ~/homelab/unifi && docker compose down`
3. `git pull`, then `docker compose up -d`. The first start takes a few minutes.
4. Open `https://192.168.1.248:11443` and finish setup.
5. Check that the UniFi Network version is at least the old one; update it in the UI if
   not. Restoring into an older version fails.
6. Restore the `.unf` from Settings > Control Plane > Backups.
7. Check that every AP comes back online. The inform address is unchanged, so they should
   reconnect by themselves. If one doesn't, SSH to it and run
   `set-inform http://192.168.1.248:8080/inform`.

**Rolling back:** `docker compose down`, check out the previous `unifi/`, and
`docker compose up -d`. `config/`, `mongo-data/` and `.env` are untouched, so keep them
until the new server has proven itself, then delete them.

## Adding APs

The container isn't on the host network, so new APs may not be discovered automatically.
SSH to the AP and run the `set-inform` command above, then adopt it in the UI.

## Upgrading

Take a backup, then change the image tag. Each
[release](https://github.com/lemker/unifi-os-server/releases) says which UniFi OS Server
version it carries.
