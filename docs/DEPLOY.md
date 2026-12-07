# Deploying QCart on a server

This puts the full QCart stack on one Linux server with HTTPS: the web app, the API, the demo provider APIs and PostgreSQL, settling real tUSD8 on QDay Aevum Testnet through the deployed contract.

```
Internet ──HTTPS──▶ Caddy (80/443, automatic certificate)
                      └──▶ web (Next.js :3000) ──/api──▶ server (API :4000) ──▶ PostgreSQL
                                                              ├──▶ providers (demo APIs :4100)
                                                              └──▶ Aevum Testnet RPC (tUSD8 escrow)
```

Only Caddy is reachable from the internet. Everything else stays on Docker's internal network.

## Fastest way: the install script

`deploy/server-deploy.sh` does steps 2 to 7 below by itself. It checks the server first (system, disk, memory, Docker, DNS, the Aevum RPC, Docker Hub, and what already uses ports 80/443). It then installs into `/opt/qcart` as the Docker project `qcart`, and never stops or edits anything that belongs to other projects:

- **Ports 80/443 free:** QCart's Caddy serves the domain and gets the HTTPS certificate itself.
- **nginx already serves 80/443:** QCart runs on a local port, and the script adds one nginx site file for the domain (checked with `nginx -t` before reloading) plus a Let's Encrypt certificate.
- **Another web server:** QCart runs on a local port, and the script prints the one forwarding rule to add.

```bash
# on the server, from a copy of the repo, with the settings file next to it:
mkdir -p /root/qcart-upload
tar -czf /root/qcart-upload/qcart-app.tgz --exclude=node_modules --exclude=.git .
cp /path/to/your-settings.env /root/qcart-upload/qcart-server.env
bash deploy/server-deploy.sh qcart.example.com /root/qcart-upload
```

Run it again to update; settings and data are kept, and the previous version stays in `/opt/qcart.prev`. With `QCART_DRY_RUN=1` it only checks and prints the plan.

## What you need

- A Linux server (Ubuntu 22.04 or 24.04), at least **2 vCPU, 4 GB RAM** (2 GB works with the swap step below) and 20 GB disk.
- A **domain or subdomain** for it, for example `qcart.example.com`. Sign-in cookies are HTTPS-only, and HTTPS needs a name.
- The testnet settings file: wallet keys, contract address and secrets (see step 4).
- Testnet funds: the demo owner wallet pays **0.30 tUSD8 per demo purchase**, and the relayer pays a little **tQDAY** for gas (step 9).

## 1. Point the domain at the server

At your DNS provider, add an **A record**: name `qcart` (or `@` for the bare domain), value = the server's public IP. Check it from your computer:

```bash
nslookup qcart.example.com      # must show the server's IP
```

## 2. Prepare the server

```bash
ssh root@SERVER_IP

# Docker Engine + Compose plugin (official install script)
curl -fsSL https://get.docker.com | sh

# Firewall: SSH, HTTP (certificate check), HTTPS
ufw allow OpenSSH && ufw allow 80/tcp && ufw allow 443/tcp && ufw allow 443/udp && ufw --force enable

# Only on servers with less than 4 GB RAM: add 2 GB swap so the build doesn't run out of memory
fallocate -l 2G /swapfile && chmod 600 /swapfile && mkswap /swapfile && swapon /swapfile && echo '/swapfile none swap sw 0 0' >> /etc/fstab
```

## 3. Get the code

```bash
git clone https://github.com/YOUR_GITHUB_USER/qcart.git /opt/qcart
cd /opt/qcart
```

## 4. Add the settings

Start from `.env.example` (or a filled settings file you already have) and save it as `/opt/qcart/.env`. From Windows, in PowerShell:

```powershell
scp .\qcart-server.env root@SERVER_IP:/opt/qcart/.env
```

Then, on the server, put your domain in and lock the file down:

```bash
cd /opt/qcart
sed -i 's/CHANGE-ME.example.com/qcart.example.com/g' .env     # your real domain
chmod 600 .env
grep -E '^(DOMAIN|PUBLIC_API_URL|WEB_ORIGIN|SETTLEMENT_ADDRESS)=' .env
```

The values that matter:

| Setting | Value |
|---|---|
| `DOMAIN` | `qcart.example.com` |
| `PUBLIC_API_URL` | `https://qcart.example.com/api` |
| `WEB_ORIGIN` | `https://qcart.example.com` |
| `SETTLEMENT_ADDRESS` | `0xC2DFC76F39FDAe94c599DDb55840EB27F6c50184` (only its operator key, `RELAYER_PRIVATE_KEY`, can settle through it) |
| `RELAYER_PRIVATE_KEY`, `DEMO_OWNER_PRIVATE_KEY` | the testnet wallets |
| `MASTER_ENCRYPTION_KEY`, `QUOTE_SIGNING_SECRET` | 32-byte hex secrets, required in production |
| `DEMO_SEED_SECRET` | keep the value used for the testnet deployment: it derives the demo providers' registered payout wallets |
| `POSTGRES_PASSWORD` | any long random string |

Never commit `.env`.

## 5. Check that the server can reach Aevum

```bash
curl -s -X POST https://rpc-test.qday.info -H 'content-type: application/json' \
  -d '{"jsonrpc":"2.0","id":1,"method":"eth_chainId","params":[]}'
# expected: {"jsonrpc":"2.0","id":1,"result":"0xabe5"}   (0xabe5 = 44005)
```

## 6. Start QCart

```bash
cd /opt/qcart
docker compose up -d --build        # first build takes about 5 to 10 minutes
docker compose ps                   # postgres, providers and server show "healthy"; web and caddy "running"
```

## 7. Check it

```bash
docker compose exec -T server node -e "fetch('http://127.0.0.1:4000/health').then(r=>r.text()).then(console.log)"
#   {"ok":true,...,"db":"postgres","chain":{"configured":true,...}}
curl -s https://qcart.example.com/api/v1/network | head -c 200    # Aevum Testnet, chain 44005
```

Then open `https://qcart.example.com` in a browser:

1. The padlock shows a valid certificate.
2. **Try demo** (top bar) runs a real purchase on Aevum Testnet with the shared demo wallet; the summary links to both transactions on the QDay explorer.
3. **Setup** → create the agent's spending rules on-chain → run the first purchase. The receipt links to the transactions on the QDay explorer.

## 8. Day-to-day commands

```bash
cd /opt/qcart
docker compose logs -f server               # API logs (Ctrl+C to stop following)
docker compose logs --tail 100 caddy        # certificate / HTTPS logs
docker compose restart server               # restart one part
git pull && docker compose up -d --build    # deploy a new version
docker compose down                         # stop everything (data is kept in Docker volumes)
docker compose exec postgres pg_dump -U qcart qcart > backup-$(date +%F).sql   # database backup
```

Containers restart automatically after a crash or a server reboot.

## 9. Keep the demo funded

| Wallet | Needs | Used for |
|---|---|---|
| Demo owner `0xB905C409D2FCBaf6323Cd822BC452c8909cf4053` | ~2 tUSD8 and a little tQDAY | pays demo purchases into escrow; signs visitors' spending authorizations |
| Relayer `0xf673E147305324226f6511D064036BA72eBFacdc` | tQDAY | gas for lock, release and refund (about 0.0006 tQDAY per purchase) |

The public demo is built to run on one faucet drip:

- **It can't be drained.** Every spending authorization the demo wallet signs carries an on-chain recipient list: QCart's own demo providers only. The contract refuses to pay anyone else, including providers that visitors register. Each visitor's authorization is capped (`DEMO_WALLET_MAX_TOTAL`, `DEMO_WALLET_MAX_PER_TX`, at most 24 hours), and the demo wallet signs at most `DEMO_WALLET_AUTHORIZATIONS_PER_DAY` of them (5 per visitor) and pays for at most `DEMO_WALLET_PURCHASES_PER_DAY` on-chain purchases a day (`DEMO_WALLET_PURCHASES_PER_AGENT_PER_DAY` per agent). Simulated purchases are not limited.
- **The tUSD8 goes round.** The demo providers' payout keys derive from `DEMO_SEED_SECRET`, so every `DEMO_RECYCLE_INTERVAL_SEC` the server sends their earnings back to the demo wallet (the relayer tops up their gas first). Each return is in the audit log as `demo.earnings_recycled`.
- **Older unrestricted authorizations are revoked** at start-up, and the authorizations of the seeded research agent and of the public demo (at most 5 tUSD8, 7 days each) renew themselves when they run low.
- **The public demo pays for real.** Every run on `/playground` is an on-chain purchase by the shared demo wallet (`DEMO_PLAYGROUND_LIVE_PER_DAY` a day, 10 runs per visitor per 10 minutes). When it can't pay at that moment, the run is a labelled simulation that says why.

Only gas is really spent. Check the balances on the explorer (`https://explorer-test.qday.info/address/<wallet>`); the server log warns when the demo wallet drops under 1 tUSD8. Visitors who have their own test tokens can sign with their own wallet in the setup wizard instead.

## Troubleshooting

| Symptom | Cause and fix |
|---|---|
| Browser shows a certificate error | DNS doesn't point at the server yet, or ports 80/443 are closed. Check `nslookup`, `ufw status` and `docker compose logs caddy`, then `docker compose restart caddy`. |
| `502 Bad Gateway` right after start | The web app is still starting. Wait 30 seconds; check `docker compose ps`. |
| Sign-in or the shared demo wallet doesn't stick | The site must be opened over `https://`. Session cookies are HTTPS-only in production. |
| Purchases fail with balance or allowance errors | The demo owner wallet is out of tUSD8. Top it up (step 9). |
| Transactions fail or time out | The relayer is out of tQDAY, or the RPC is unreachable (step 5). |
| "cannot reach Docker Hub" | Some networks block Docker Hub. The install script then uses images already on the server, the mirror Docker is configured with, or a public mirror (pulled by name and tagged; Docker's settings are not changed). If none works, ask your host for a mirror and run `QCART_REGISTRY_MIRROR=<host> bash /root/qcart-upload/run.sh <domain> /root/qcart-upload`. The npm registry has the same fallback (`QCART_NPM_REGISTRY=<https://mirror>`). |
| The shared demo wallet "reached today's limit" | The daily caps in step 9 did their job. Raise `DEMO_WALLET_AUTHORIZATIONS_PER_DAY` or `DEMO_WALLET_PURCHASES_PER_DAY` in `/opt/qcart/.env` and run `docker compose -p qcart up -d`. |
| Build stops with "Killed" | Not enough memory: add swap (step 2) and run `docker compose up -d --build` again. |
| Port 80 or 443 already in use by another site | Use `deploy/server-deploy.sh`: it keeps the existing web server and connects QCart through it. Manually: set `HTTP_PORT=127.0.0.1:8380`, `HTTPS_PORT=127.0.0.1:8381`, `CADDYFILE=Caddyfile.local` in `.env` and forward the domain to `http://127.0.0.1:8380`. |

Testing over plain `http://SERVER_IP` without a domain is possible for a quick look: set `CADDYFILE=Caddyfile.local`, `COOKIE_SECURE=false` and `WEB_ORIGIN=http://SERVER_IP`. Don't use that for the public link.
