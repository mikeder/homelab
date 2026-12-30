# Traefik for the private services

Runs on **priv-docker-01** (Vaultwarden, Gitea, Navidrome, Recikeep) and **net-docker-01**
(wg-easy admin page, UniFi). Each VM has its own `.env`, `acme.json` and certificate.

- The hostnames exist only in the router's local DNS, so they work at home and over the VPN
  and go nowhere from the internet.
- The router forwards no web traffic to these VMs, only UDP 51820 to net-docker-01 for
  WireGuard.
- Every private router also uses the `private-only` middleware (LAN, VPN and Docker
  addresses only) as a second lock.
- The `unifi` route in `rules.yml` works only on net-docker-01, where UniFi runs.

## First start on a VM

```bash
(umask 077; : > traefik-private/acme.json)
cp traefik-private/.env.example traefik-private/.env   # same keys as traefik/.env
chmod 600 traefik-private/.env
docker compose -f traefik-private/docker-compose.yml up -d
```

Create `acme.json` before the first start. If it's missing, Docker creates a directory in
its place and Traefik can't store certificates. The wildcard certificate takes about two
minutes. Start one VM's Traefik at a time: they all use the same DNS challenge record.
