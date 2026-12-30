# Firewall for pub-docker-01

Applied 2026-12-30. If a public service is ever hacked, these Proxmox rules
keep the attacker off the rest of the LAN. Proxmox enforces them outside the VM, so root
inside the VM can't switch them off.

| From pub-docker-01 to | Result |
| --- | --- |
| the internet (IPv4) | allowed |
| router, port 53 | allowed (DNS) |
| priv-docker-01, port 443 | allowed (image pulls from Gitea) |
| anything else on the LAN, including the router's admin page | rejected and logged |
| anything over IPv6 | rejected; nothing here needs it |

| To pub-docker-01 from | Result |
| --- | --- |
| anywhere, TCP 80, 443, 25565 | allowed |
| LAN and VPN, SSH and ping | allowed |
| anything else | dropped |

| File | Goes to (on liquidwhite) |
| --- | --- |
| [102.fw](102.fw) | `/etc/pve/firewall/102.fw` |
| [host.fw](host.fw) | `/etc/pve/nodes/liquidwhite/host.fw` |
| [cluster.fw](cluster.fw) | `/etc/pve/firewall/cluster.fw` (the master switch, so last) |

## Traefik on priv-docker-01

The firewall can only allow port 443 as a whole, and every private site shares it. So in
[traefik-private/rules.yml](../traefik-private/rules.yml), `private-only` leaves out
`192.168.1.228`, and only Gitea uses `private-and-pub`, which includes it. Without this,
pub-docker-01 could open Recikeep (which has no login) and the Vaultwarden login page.

## Applying a change

On liquidwhite, with these files copied there. The timer switches the firewall off again after 10 minutes unless it is
cancelled, so a mistake fixes itself:

```bash
systemd-run --unit=fw-undo --on-active=10m rm -f /etc/pve/firewall/cluster.fw
cp host.fw /etc/pve/nodes/liquidwhite/host.fw
cp 102.fw /etc/pve/firewall/102.fw
cp cluster.fw /etc/pve/firewall/cluster.fw
pve-firewall status   # enabled/running
```

## Testing

- Every public site, the game connections and Minecraft work through the public IP.
- SSH to pub-docker-01 works from the LAN.
- From pub-docker-01, these work: DNS, `docker pull` from Gitea and Docker Hub, and
  `https://api.tgp.sqweeb.net`.
- From pub-docker-01, these fail: `vault` and `recipes` (403), and TrueNAS, the Proxmox web
  page, the router's admin page and SSH to the other VMs (refused).
- The other VMs are unaffected.

If everything passes, keep it: `systemctl stop fw-undo.timer`

## Undo

`rm /etc/pve/firewall/cluster.fw` on liquidwhite switches all of it off within about ten
seconds. If a port is ever blocked by mistake, the log is in `/var/log/pve-firewall.log`.

If pub-docker-01, priv-docker-01 or the router changes address, update `102.fw` and the
Traefik ranges too.
