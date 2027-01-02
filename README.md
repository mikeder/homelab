# Homelab

Docker Compose stacks for my home server: public sites and game servers at
`*.sqweeb.net`, plus private services reachable only from home or over the VPN.

## Overview

```
Internet ──► home router ──┬─ TCP 80/443 ─► pub-docker-01: Traefik ─► public sites and game servers
                           ├─ TCP 25565 ──► pub-docker-01: Minecraft
                           └─ UDP 51820 ──► net-docker-01: WireGuard ─► LAN

LAN and VPN ──┬─► priv-docker-01: Traefik ─► git, vault, music, recipes
              └─► net-docker-01:  Traefik ─► unifi, wg
```

- **Hosts:** three Debian 13 VMs on one Proxmox machine, **liquidwhite** (32 GB RAM).

  | VM | IP | Runs |
  | --- | --- | --- |
  | **pub-docker-01** | `192.168.1.228` | everything the internet can reach, except the VPN |
  | **priv-docker-01** | `192.168.1.230` | private services |
  | **net-docker-01** | `192.168.1.227` | network infrastructure: VPN, UniFi, dynamic DNS |

  TrueNAS (`192.168.1.224`) is a separate machine. It provides the music share (NFS) and
  stores the VM backups.
- **Ingress:** each VM has its own Traefik v3, which routes by hostname. Each stack
  declares its routes with Docker labels.
- **TLS:** each Traefik gets its own Let's Encrypt wildcard certificate (`sqweeb.net`,
  `*.sqweeb.net`) from the DNS challenge through Route53. See
  [traefik/README.md](traefik/README.md).
- **DNS:** Route53, with no wildcard record: a hostname resolves only if it has its own
  record.

The move from a single VM is described in [MIGRATION.md](MIGRATION.md).

## Stacks

### Public (pub-docker-01)

| Stack                     | Hostname            | What it is                                                                                              | Updates    |
| ------------------------- | ------------------- | ------------------------------------------------------------------------------------------------------- | ---------- |
| [traefik](traefik/)       | —                   | Reverse proxy and TLS. Dashboard on `localhost:8888` (SSH tunnel)                                       | manual     |
| [index](index/)           | `sqweeb.net`, `www` | Landing page: nginx serving [index/site](index/site/)                                                   | manual     |
| [gridlock](gridlock/)     | `gridlock`          | Gridlock web game                                                                                       | Watchtower |
| [dungeons](dungeons/)     | `dungeons`          | Dungeon Loot Adventure; co-op server at `/ws`                                                           | Watchtower |
| [tgp](tgp/)               | `tgp`, `api.tgp`    | Tiny Game Platform: admin/player site, API (gRPC/Connect), Postgres. See [tgp/README.md](tgp/README.md) | Watchtower |
| [larpa](larpa/)           | `larpa`             | LARPA game server (Godot, WebSocket)                                                                    | Watchtower |
| [matchbox](matchbox/)     | `match`             | Matchbox WebRTC signaling server                                                                        | manual     |
| [minecraft](minecraft/)   | port 25565          | Paper server. Not behind Traefik. Console: `docker attach minecraft`                                    | manual     |
| [watchtower](watchtower/) | —                   | Checks every 60 s for new images of the stacks marked Watchtower                                        | manual     |

### Private (LAN and VPN only)

These routers use the `private-only` middleware
([traefik-private/rules.yml](traefik-private/rules.yml)), so anyone outside the LAN, VPN
and Docker networks gets 403. The router also forwards no web traffic to these VMs.

On **priv-docker-01**:

| Stack                               | Hostname  | What it is                                                                                               | Updates    |
| ----------------------------------- | --------- | -------------------------------------------------------------------------------------------------------- | ---------- |
| [traefik-private](traefik-private/) | —         | Reverse proxy and TLS (also on net-docker-01)                                                            | manual     |
| [vaultwarden](vaultwarden/)         | `vault`   | Password manager (Bitwarden-compatible)                                                                  | manual     |
| [gittea](gittea/)                   | `git`     | Gitea and its Actions runner. Also the Go module host (`git.sqweeb.net/mikeder/...`)                     | manual     |
| [navidrome](navidrome/)             | `music`   | Music streaming from TrueNAS                                                                             | manual     |
| [recikeep](recikeep/)               | `recipes` | Recipe box: imports recipes from URLs and photos (Claude). No login, and photo import spends API credits | Watchtower |
| [watchtower](watchtower/)           | —         | Same stack as on pub-docker-01                                                                           | manual     |

On **net-docker-01**:

| Stack                               | Hostname                                            | What it is                                                                 | Updates |
| ----------------------------------- | --------------------------------------------------- | -------------------------------------------------------------------------- | ------- |
| [traefik-private](traefik-private/) | —                                                   | Reverse proxy and TLS                                                      | manual  |
| [wireguard](wireguard/)             | `wg` (admin page); `vpn` is the public VPN endpoint | wg-easy v15 VPN. Its settings and clients are managed in the admin page    | manual  |
| [unifi](unifi/)                     | `unifi`                                             | UniFi OS Server: manages the APs. See [unifi/README.md](unifi/README.md)   | manual  |
| [ddns](ddns/)                       | —                                                   | Keeps the `sqweeb.net` A record in Route53 on the home IP (every 5 min)    | manual  |

## Network and DNS

**Router port forwards:**

| Port | To |
| --- | --- |
| TCP 80, 443 | pub-docker-01 (`192.168.1.228`) |
| TCP 25565 | pub-docker-01 (`192.168.1.228`) |
| UDP 51820 | net-docker-01 (`192.168.1.227`) |

Nothing else is needed. Web services go through Traefik and publish no ports of their own.
The exception is unifi, which also publishes LAN ports for its UI (11443) and for the APs
(see [unifi/docker-compose.yml](unifi/docker-compose.yml)). The VMs use DHCP, so their
addresses need reservations in the router.

**Firewall:** Proxmox keeps pub-docker-01 off the rest of the LAN, except for DNS and pulling
images from Gitea. See [firewall/README.md](firewall/README.md).

**Public hostnames** are Route53 CNAMEs to `sqweeb.net`, whose A record is the home IP.
When the home IP changes, only that one record needs updating, and the
[ddns](ddns/) stack does that automatically.

**Private hostnames** exist only in the **router's local DNS**, which LAN devices and VPN
clients use:

| Names | Address |
| --- | --- |
| `git`, `vault`, `music`, `recipes` | `192.168.1.230` (priv-docker-01) |
| `unifi`, `wg` | `192.168.1.227` (net-docker-01) |
| `sqweeb.net` | `192.168.1.228` (pub-docker-01) |

They have no Route53 records, so a device that skips the router's DNS (such as a browser
with secure DNS turned on) can't find them.

## Running it

Each VM has this repo at `/home/meder/homelab` and runs the stacks listed in
`hosts/<its hostname>`, for example [hosts/pub-docker-01](hosts/pub-docker-01):

```bash
./start.sh      # docker compose up -d for each stack
./update.sh     # pull, down, up for each stack, then docker system prune -af
./restart.sh    # restart each stack
```

To work on one stack: `docker compose -f <stack>/docker-compose.yml up -d`.

Traefik doesn't reload its `rules.yml` after `git pull` replaces it (Docker keeps
the old file mounted), so restart Traefik after pulling a change to it.

After a reboot, every stack starts by itself. Navidrome needs help, because Docker doesn't
retry if the music share isn't reachable yet: meder's crontab on priv-docker-01 runs
[navidrome/start-on-boot.sh](navidrome/start-on-boot.sh).

Running containers and loading sites don't prove that DNS works inside the containers, so
check that too. This should print GitHub's address:

```bash
docker run --rm --network container:<name> alpine nslookup github.com
```

`tinygameplatform-db` can't look up names, by design: its network has no internet access.

### Setting up another VM

Install Docker, clone this repo to `/home/meder/homelab` (compose files use absolute
paths), run `docker network create proxy`, and add a `hosts/<hostname>` list. Before
starting Traefik, copy its `.env` and create an empty `acme.json` with mode 600. Its
certificate takes about two minutes.

Give Docker a fixed DNS server in `/etc/docker/daemon.json`, then restart Docker:

```json
{ "dns": ["192.168.1.1"] }
```

Without it, containers that start at boot before the VM has its DNS settings can't look up
any names until they are restarted.

In Proxmox, turn on `discard` for the VM's disk. Otherwise deleted files stay in the
backups and make them much bigger.

## Journal page

[gittea/journal](gittea/journal/) is a static page for writing entries in the
[journal repo](https://git.sqweeb.net/mikeder/journal). Gitea serves it at
<https://git.sqweeb.net/assets/journal/index.html>, so it works only from the LAN or VPN.
It has to share Gitea's hostname because it calls the Gitea API from the browser, and
Gitea's CORS support is off.

- **Account:** the page uses the restricted Gitea bot account `journal-page`, which also
  appears as the commit author. It should be a collaborator, with write access, on the
  journal repo only: Gitea's access tokens can't be limited to one repo, and its
  repo-scoped deploy tokens work only for git, not the API.
- **Token:** each device needs one, pasted in on first use. The browser stores it
  unencrypted, so use only your own devices. This prints a new token once (use a different
  name for each device):

  ```bash
  ssh priv docker exec -u git gitea gitea admin user generate-access-token \
    --username journal-page --token-name <device> --scopes write:repository --raw
  ```

- **Deploying:** `git pull` on priv-docker-01 is enough for changes to the page, though
  browsers may cache the old version for a few hours. Don't put anything private in the
  folder: Gitea serves it without a login.
- **Settings:** the repo, branch and timezone are constants at the top of `compose.js`.

## Secrets

Each stack that needs secrets reads them from its own `<stack>/.env` on the server.
These are never committed (`**/.env` is in [.gitignore](.gitignore)).

| Stack                    | Needs                                                                                        |
| ------------------------ | -------------------------------------------------------------------------------------------- |
| traefik, traefik-private | Route53 keys for the DNS challenge ([.env.example](traefik/.env.example))                    |
| ddns                     | Route53 keys that can only update the apex A record ([.env.example](ddns/.env.example))      |
| tgp                      | `AUTH_KEY`, `TGP_DB_PASSWORD`, … ([tgp/README.md](tgp/README.md))                            |
| larpa, dungeons          | `TGP_SERVER_KEY`                                                                             |
| gittea                   | `GITEA_RUNNER_REGISTRATION_TOKEN`                                                            |
| recikeep                 | `ANTHROPIC_API_KEY` for photo import; optional ([.env.example](recikeep/.env.example))       |

Data directories (`*/data`, `vaultwarden/vw-data`, `traefik/acme.json`, …) stay on the
server and are gitignored too.

## Adding a service

1. Create `<stack>/docker-compose.yml` on the external `proxy` network, with Traefik
   labels (the template below), and add the stack to its VM's list in `hosts/`.
2. **Public:** add a Route53 CNAME `<name>.sqweeb.net → sqweeb.net`.
   **Private:** add `middlewares=private-only@file` to the https router, plus a DNS
   entry in the router pointing at the VM.
   The wildcard certificate covers one level only: a name like `api.tgp.sqweeb.net` must
   also be listed in [traefik/rules.yml](traefik/rules.yml).
3. For your own images that should deploy automatically, add the container name to
   the [watchtower](watchtower/docker-compose.yml) command.

```yaml
services:
  myapp:
    container_name: myapp
    image: git.sqweeb.net/mikeder/myapp:latest
    restart: unless-stopped
    networks:
      - proxy
    labels:
      - traefik.enable=true
      - traefik.http.routers.myapp-http.entrypoints=http
      - traefik.http.routers.myapp-http.rule=Host(`myapp.sqweeb.net`)
      - traefik.http.routers.myapp-http.middlewares=redirect-https
      - traefik.http.routers.myapp-https.entrypoints=https
      - traefik.http.routers.myapp-https.rule=Host(`myapp.sqweeb.net`)
      - traefik.http.routers.myapp-https.tls=true
      # no tls.certresolver: the wildcard certificate covers it
      # private only: - traefik.http.routers.myapp-https.middlewares=private-only@file
      # if the container is on more networks than proxy:
      # - traefik.docker.network=proxy
      # if the container listens on several ports:
      # - traefik.http.services.myapp.loadbalancer.server.port=8080
networks:
  proxy:
    external: true
```

Don't publish ports (`ports:`) for web services: a published port skips Traefik and the
host firewall.

## Proxmox

VMs on `liquidwhite` (`192.168.1.254`):

| ID | Name | Cores | RAM | Disk | Starts at boot |
| --- | --- | --- | --- | --- | --- |
| 101 | net-docker-01 | 2 | 4 GB | 32 GB | yes |
| 102 | pub-docker-01 | 2 | 6 GB | 32 GB | yes |
| 103 | priv-docker-01 | 2 | 4 GB | 64 GB | yes |
| 100 | docker-04 | 4 | 12 GB | 200 GB | no: the old single VM, shut down 2026-12-30 and kept for a while as a fallback |

**Don't start UniFi on docker-04:** its database no longer has the access points.

## Backups

Proxmox job `nightly-docker-vms` backs up VMs 101 to 103 to TrueNAS (storage `backups`) at
03:00 and keeps 7 daily and 4 weekly copies. A backup includes the whole VM: data, `.env`
files and certificates. It does not include the music or other files on TrueNAS, and there
is no offsite copy.

Older archives share these IDs, so check the date before restoring. Those under 101 from
before 2026-12-30 16:00 are the old docker VM; the one under 102 from May 2026 predates
pub-docker-01.
