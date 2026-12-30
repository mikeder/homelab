# Migration: docker → pub / priv / net

Moves every stack off **docker** (`192.168.1.248`) onto three VMs on the same Proxmox
host (`liquidwhite`). Replaces the docker-private runbook in `traefik-private/README.md`.
Facts below were checked on 2026-12-30.

## Target layout

| VM | IP today | RAM / disk (now → needed) | Stacks |
| --- | --- | --- | --- |
| **net-docker-01** (VM 101) | 192.168.1.227 | 2 → 4 GB / 32 GB | traefik-private, ddns, wireguard, unifi |
| **priv-docker-01** (VM 103) | 192.168.1.230 | 2 → 4 GB / 32 → 64 GB | traefik-private, gittea + runner, vaultwarden, recikeep, navidrome, watchtower |
| **pub-docker-01** (VM 102) | 192.168.1.228 | 2 → 6 GB / 32 GB | traefik, index, gridlock, dungeons, tgp, larpa, matchbox, minecraft, watchtower |

- **RAM:** Minecraft uses 3.6 GB and UniFi 1.8 GB, so neither fits in 2 GB. With the old
  VM still running, the total is 26 of 32 GB; afterwards it is 14 GB.
- **Disk:** priv gets more because the runner's images and build cache are large (docker
  holds 16 GB of images and 7.6 GB of build cache). `local-store-2` has about 148 GB free.
- **Traefik:** one per VM, each with its own wildcard certificate. net and priv both run
  the `traefik-private` stack, so neither depends on another VM to serve its pages.
- **WireGuard stays a bridge container**, as it runs today. VPN clients reach priv as
  `192.168.1.227`, which `private-only` already allows, so host networking isn't needed.

## Router changes (made during the phases below)

| What | Names / ports | New target |
| --- | --- | --- |
| Local DNS | `wg`, `unifi` | 192.168.1.227 |
| Local DNS | `git`, `vault`, `recipes`, `music` | 192.168.1.230 |
| Local DNS | `sqweeb.net` | 192.168.1.228 |
| Port forward | UDP 51820 | 192.168.1.227 |
| Port forward | TCP 80, 443, 25565 | 192.168.1.228 |

Route53 needs no changes: public names follow the `sqweeb.net` A record.

## Phase 0: prepare (no downtime)

1. **Reserve the IPs.** All three VMs use DHCP. Add router reservations so the IPs can't
   change. (The old `pve` machine that used `192.168.1.230` is gone, so priv keeps it.)
2. **Resize**, on `liquidwhite`. New VMs also lack `onboot`, so they wouldn't come back
   after a host reboot:
   ```bash
   qm set 101 --memory 4096 --onboot 1
   qm set 102 --memory 6144 --onboot 1
   qm set 103 --memory 4096 --onboot 1
   qm resize 103 scsi0 +32G
   for v in 101 102 103; do qm shutdown $v && qm start $v; done
   ```
   Then grow the partition and filesystem inside priv. Its swap partition may sit after
   `/`, so check `lsblk` first.
3. **Back up.** Take a fresh vzdump of VM 100 (the old docker VM; earlier backups are
   filed under its former ID, 101). Export the Vaultwarden vault from the app, and
   download a `.unf` backup from UniFi.
4. **Fix the music share.** `/mnt/music` is not mounted on docker now, and Navidrome
   reports all 19,139 tracks missing. fstab points at `freenas`, which no longer
   resolves; the NAS is now `truenas` (192.168.1.224) and exports only
   `/mnt/redstore/backups`. Check that the music dataset still exists, then export it
   read-only to priv. This blocks only Navidrome.
5. **On each new VM:**
   ```bash
   git clone https://github.com/mikeder/homelab.git ~/homelab
   docker network create proxy
   ```
   On priv: `sudo apt install nfs-common`, then add the music mount to fstab.
   On net, so wg-easy's modules are loaded at boot:
   ```bash
   printf 'wireguard\niptable_nat\nip6table_nat\n' | sudo tee /etc/modules-load.d/wg.conf
   sudo systemctl restart systemd-modules-load && lsmod | grep -E 'wireguard|iptable_nat'
   ```

## Phase 1: repo changes (one commit, before moving anything)

**Don't `git pull` on docker from here on.** Its checkout stays at the current commit, so
its compose files keep matching what it runs and every rollback still works. Only the new
VMs get these changes.

- [x] Add `hosts/net-docker-01`, `hosts/priv-docker-01`, `hosts/pub-docker-01`; delete
      `hosts/docker-private`. Only traefik is active at first;
      uncomment each stack as it moves.
- [x] `wireguard`: move to wg-easy v15 (`ghcr.io/wg-easy/wg-easy:15`, which follows v15
      updates). It is a rewrite: settings live in its admin page, not `WG_*` variables.
      - Remove `LANG`, `PASSWORD_HASH` and every `WG_*` variable. Set `DISABLE_IPV6=true`,
        since the VPN is IPv4-only today.
      - Mount `/lib/modules:/lib/modules:ro`.
      - Hard-code `wg.sqweeb.net` in the labels and delete `wireguard/.env.example`; the
        stack no longer needs an `.env`.
      - Drop the `tls.certresolver` label (the wildcard covers `wg`). Keep `private-only`.
- [x] `traefik-private/rules.yml`: remove the `wg-easy` routers and service (the
      container's labels do it), and add the `unifi` routers, service and
      `serversTransport` from `traefik/rules.yml`. Remove them from `traefik/rules.yml`. On priv the unifi route is unused.
- [x] `unifi`: set `UOS_SYSTEM_IP=192.168.1.227`.
- [x] `watchtower`: switch to `nickfedor/watchtower`, the maintained fork. The current
      `containrrr/watchtower` is archived, and its last release is too old for Docker 29.
      The fork keeps the `depends-on` label tgp uses. It needs Docker 24 or later,
      so it can't run on docker (20.10). The same container
      list goes on pub and priv; on each, check the logs for complaints about names that
      aren't there.
- [x] `.gitignore`: add `gittea/data/`, `larpa/larpa_data/`, `tgp/data/`,
      `wireguard/config/`, `tgp/*.sql`. Some hold keys and none are ignored today.

## How each stack moves

Run from the Mac, which can reach every VM. Copying through a root container keeps file
owners and avoids needing sudo.

```bash
R=/home/meder/homelab
copydata() { # copydata <new-host> <stack/dir>
  ssh meder@docker "docker run --rm -v $R/${2}:/d:ro debian:13 tar -C /d --numeric-owner -cf - ." |
    ssh "meder@${1}" "mkdir -p $R/${2} && docker run --rm -i -v $R/${2}:/d debian:13 tar -C /d --numeric-owner -xpf -"
}
copyenv() { # copyenv <new-host> <stack>
  ssh meder@docker "cat $R/${2}/.env" | ssh "meder@${1}" "umask 077; cat > $R/${2}/.env"
}
copyimage() { # copyimage <new-host> <image>: same version, so a move is never also an upgrade
  ssh meder@docker "docker save ${2} | gzip" | ssh "meder@${1}" docker load
}
```

1. Copy `.env` and the image ahead of time. Use `copyimage` for the `:latest` third-party
   images: gitea, act_runner, vaultwarden, navidrome and minecraft.
2. On docker: `docker compose -f <stack>/docker-compose.yml down`.
3. `copydata` into an empty directory.
4. On the new VM: `docker compose -f <stack>/docker-compose.yml up -d`.
5. Test before switching traffic:
   `curl -I --resolve git.sqweeb.net:443:192.168.1.230 https://git.sqweeb.net`
6. Change the router entry, test again, and move the line between `hosts/` files.

**Rollback:** `down` on the new VM, `up -d` on docker, and revert the router entry. The
old data is untouched, but anything written on the new VM is lost, so test promptly.
Never run both copies of a stack with data at once.

**Traefik on each VM** (first in every phase): `touch acme.json && chmod 600 acme.json`
in the stack directory, copy `traefik/.env` from docker to that stack's `.env`, start it,
and wait for the certificate. Start one VM's Traefik at a time: all three write the same
DNS challenge record, and Let's Encrypt allows only five identical certificates a week.

## Phase 2: net-docker-01

1. **traefik-private.**
2. **ddns:** `.env` only. Running it in two places briefly is harmless.
3. **unifi** (2.1 GB, `unifi/data`):
   - In the old UI, set the inform host override to `192.168.1.227` and give the APs a
     few minutes to pick it up.
   - Move the stack, then the `unifi` DNS entry.
   - For any AP that stays offline, SSH to it and run
     `set-inform http://192.168.1.227:8080/inform`. Wi-Fi keeps working meanwhile.
4. **wireguard** (v14 → v15): do this at home, not over the VPN. v15 imports v14's
   `wg0.json`, so `wireguard/config` isn't copied. Your file meets its import rules: three
   clients, all with unique keys and addresses.
   - Save the backup on the Mac. It contains private keys, so delete it afterwards:
     `(umask 077; ssh meder@docker docker exec wg-easy cat /etc/wireguard/wg0.json > ~/wg0.json)`
   - Start v15 on net with an empty `wireguard/config`, while v14 keeps serving. Move the
     `wg` DNS entry and open `https://wg.sqweeb.net`.
   - In the setup wizard, create the admin account, say **Yes** to an existing setup, and
     upload `wg0.json`.
   - In the admin panel, set what the `WG_*` variables used to: host `vpn.sqweeb.net`, port
     51820, DNS `192.168.1.1`, allowed IPs `0.0.0.0/0, ::/0, 192.168.1.0/24`, keepalive 25.
     Check that the clients show the same values.
   - Rehearse on the LAN: on one client, temporarily set the endpoint to
     `192.168.1.227:51820` and check that it connects.
   - Move the UDP 51820 forward, then stop v14 on docker. The keys and endpoint are the
     same, so the existing client configs should keep working.
   - From a phone on cellular, check a handshake, LAN access by IP, and
     `https://git.sqweeb.net` by name.
   - **Rollback:** point the forward and the `wg` DNS entry back at docker and start v14.
     Its config was never changed.

## Phase 3: priv-docker-01

Order runs from least to most critical. pub pulls its images from Gitea, so finish this
phase before Phase 4.

| # | Stack | Data | Check |
| --- | --- | --- | --- |
| 1 | traefik-private | none | Wildcard certificate issued |
| 2 | recikeep | `recikeep/data` (2 MB) | Recipes and photos load |
| 3 | navidrome | `navidrome/data` (1.1 GB) | Only once `/mnt/music` is mounted on priv |
| 4 | gittea | `gittea/data` (1.2 GB, includes the runner's registration) | `git pull`, `docker pull` from pub, one Actions run |
| 5 | vaultwarden | `vaultwarden/vw-data` (5 MB) | Log in and sync on phone and browser |
| 6 | watchtower | none | Logs show a completed scan and no errors |

After each one, check that it returns 403 from cellular with the VPN off.

## Phase 4: pub-docker-01

All web stacks share ports 80 and 443, so they switch together.

1. **Before the window:** start traefik, then index, gridlock, dungeons and matchbox,
   which hold no data. Copy `.env` for dungeons, tgp and larpa, and pull their images.
   Test each hostname with `curl --resolve <name>:443:192.168.1.228`.
2. **Switch the web stacks:**
   - Stop watchtower, larpa and tgp on docker.
   - Copy `tgp/data` (69 MB; Postgres 16 on both sides) and `larpa/larpa_data`.
   - Start tgp, then larpa, on pub and test with `--resolve`.
   - Move the TCP 80 and 443 forwards and the `sqweeb.net` DNS entry.
   - Start watchtower on pub.
3. **From cellular, check:** every public site, a TGP login, a LARPA game, and a
   Dungeons co-op session (WebSockets). Also check that TGP sees real client IPs.
4. **Minecraft, separately:** warn players, `down` (saves the world), copy
   `minecraft/data` (544 MB), start, move the 25565 forward, and join from outside.

## Phase 5: finish

1. Shut down docker, but keep it for two weeks: `qm shutdown 100 && qm set 100 --onboot 0`.
   Check that everything still works with it off.
2. Reboot `liquidwhite` once and check that all three VMs and their stacks return.
3. Schedule nightly vzdump for 101, 102 and 103 **with a retention limit**. Nothing is
   scheduled today, and the backup store keeps everything forever.
   The old docker VM's backups are filed under ID 101, which is now net-docker-01: mark
   the ones you want as protected first, or retention for 101 will prune them.
4. Set Proxmox firewall rules for pub: allow the internet, router DNS and priv:443 (image
   pulls), and block the rest of the LAN. Until then, a compromised public service can
   still reach the private ones, because `private-only` trusts the whole LAN.
5. Update `README.md` (hosts, IPs, DNS, 32 GB of RAM), `traefik-private/README.md` and
   `unifi/README.md`. The README also says private names have Route53 records; they don't.
6. Once each VM has been stable for a few days, run `./update.sh` on it. The images copied
   from docker kept their old versions only so that a move and an upgrade never happened
   together. Back up first.
7. After two weeks, take a last backup of VM 100 and delete it. Before that, decide
   whether `clicker/data` (50 MB, a database with no stack in the repo) and the old
   `unifi/config` and `unifi/mongo-data` are worth keeping.

**Later:** the Gitea runner controls priv's Docker socket, so any workflow it runs could
read the Vaultwarden data. That's already true on docker; a small separate runner VM
would fix it.
