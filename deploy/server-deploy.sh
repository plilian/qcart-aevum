#!/usr/bin/env bash
# QCart: install or update on a Linux server, next to whatever else already runs there.
#
#   bash deploy/server-deploy.sh <domain> <upload-dir>
#
# <upload-dir> holds qcart-app.tgz (the code) and, for the first install, qcart-server.env (the settings).
# The Windows helper (deploy-to-server.bat) uploads both and runs this script over SSH.
#
# What it creates or changes, and nothing else:
#   - /opt/qcart (code and .env); the previous version is kept in /opt/qcart.prev for one update
#   - the Docker Compose project "qcart" (containers qcart-*, network qcart_default, volumes qcart_*)
#   - Docker itself, only if it is not installed yet; a 2 GB swap file only if RAM is under 4 GB and there is no swap
#   - "allow" rules for the ports QCart needs, only if ufw or firewalld is active
#   - only if nginx already owns ports 80/443: one new nginx site file for <domain> (validated with nginx -t before
#     reload, removed again if invalid) and a Let's Encrypt certificate for <domain> via certbot
# It never stops, edits or removes containers, files or settings of other projects.
#
# Exit codes: 0 live, 3 running but the domain still needs to be routed to it (instructions printed), other = failed.
set -Eeuo pipefail

DOMAIN="${1:?usage: server-deploy.sh <domain> <upload-dir>}"
UPLOAD="${2:?usage: server-deploy.sh <domain> <upload-dir>}"
APP=/opt/qcart
PROJECT=qcart
MARKER=.qcart-deploy
DRY="${QCART_DRY_RUN:-0}" # 1 = check the server and print the plan, change nothing

B=$'\e[1m'; G=$'\e[32m'; Y=$'\e[33m'; R=$'\e[31m'; D=$'\e[2m'; N=$'\e[0m'
step() { printf '\n%s==> %s%s\n' "$B" "$*" "$N"; }
ok() { printf '   %s✓%s %s\n' "$G" "$N" "$*"; }
warn() { printf '   %s!%s %s\n' "$Y" "$N" "$*"; }
info() { printf '   %s%s%s\n' "$D" "$*" "$N"; }
die() {
  printf '\n%s[X] %s%s\n' "$R" "$*" "$N" >&2
  exit 1
}
trap 'die "Stopped unexpectedly at line $LINENO of server-deploy.sh."' ERR
trap 'rm -f "$UPLOAD/qcart-server.env"' EXIT # the uploaded settings copy never stays in the upload folder

[[ "$DOMAIN" =~ ^[A-Za-z0-9]([A-Za-z0-9.-]*[A-Za-z0-9])?$ ]] || die "Invalid domain: $DOMAIN"

# ---------------------------------------------------------------- 1. checks (read only)
step "1/6 Checking the server (read only)"
[ "$(id -u)" = 0 ] || die "Run as root."
OS_NAME=$(. /etc/os-release 2>/dev/null && echo "${PRETTY_NAME:-Linux}" || echo Linux)
ARCH=$(uname -m)
case "$ARCH" in x86_64 | aarch64) ;; *) die "Unsupported CPU architecture: $ARCH" ;; esac
CPUS=$(nproc)
MEM_MB=$(awk '/^MemTotal/ {print int($2/1024)}' /proc/meminfo)
SWAP_MB=$(awk '/^SwapTotal/ {print int($2/1024)}' /proc/meminfo)
DISK_GB=$(df -BG --output=avail / | tail -1 | tr -dc '0-9')
ok "$OS_NAME, $ARCH, $CPUS CPU, ${MEM_MB} MB RAM, ${SWAP_MB} MB swap, ${DISK_GB} GB free disk"
[ "$DISK_GB" -ge 5 ] || die "Only ${DISK_GB} GB free on /. QCart needs at least 5 GB for its images and build."
command -v curl >/dev/null || die "curl is missing."

if [ -e "$APP" ] && [ ! -f "$APP/$MARKER" ]; then die "$APP exists but was not created by this script. Leaving it untouched; nothing was changed."; fi
for d in "$APP.new" "$APP.prev"; do
  if [ -e "$d" ] && [ ! -f "$d/$MARKER" ]; then die "$d exists but was not created by this script. Leaving it untouched; nothing was changed."; fi
done
if [ -f "$APP/$MARKER" ]; then FIRST=0; ok "QCart is already installed in $APP: updating it (settings and data are kept)"; else FIRST=1; ok "$APP is free: new install"; fi
if [ "$FIRST" = 1 ] && [ ! -s "$UPLOAD/qcart-server.env" ]; then die "The settings file (qcart-server.env) was not uploaded."; fi

HAVE_DOCKER=0
if command -v docker >/dev/null 2>&1 && docker info >/dev/null 2>&1; then
  HAVE_DOCKER=1
  OTHERS=$(docker ps --format '{{.Names}}' | grep -cv "^${PROJECT}-" || true)
  DV=$(docker version --format '{{.Server.Version}}' 2>/dev/null || echo "?")
  ok "Docker $DV is running; $OTHERS container(s) of other projects will not be touched"
else
  warn "Docker is not installed yet: it will be installed"
fi

PUBLIC_IP=$(curl -4 -fsS --max-time 8 https://api.ipify.org 2>/dev/null || curl -4 -fsS --max-time 8 https://ifconfig.me 2>/dev/null || hostname -I | awk '{print $1}')
DNS_IP=$(getent ahostsv4 "$DOMAIN" 2>/dev/null | awk 'NR==1 {print $1}' || true)
if [ -n "$DNS_IP" ] && [ "$DNS_IP" = "$PUBLIC_IP" ]; then
  DNS_OK=1; ok "$DOMAIN points to this server ($PUBLIC_IP)"
else
  DNS_OK=0; warn "$DOMAIN does not point to this server yet (now: ${DNS_IP:-no record}; this server: $PUBLIC_IP)"
fi

if curl -fsS --max-time 15 -X POST https://rpc-test.qday.info -H 'content-type: application/json' \
  -d '{"jsonrpc":"2.0","id":1,"method":"eth_chainId","params":[]}' 2>/dev/null | grep -q '"0xabe5"'; then
  ok "QDay Aevum Testnet RPC reachable (chain 44005)"
else
  warn "Could not reach https://rpc-test.qday.info: the site runs, but on-chain payments need it"
fi
# Base images (node for the build, postgres, caddy). Docker Hub is blocked from some networks, so this finds a
# source that works WITHOUT changing Docker's own settings (that would restart every other container here):
# images already on this server, Docker Hub, a mirror Docker is already configured with, or a public mirror
# (pulled by its own name, then tagged). QCART_REGISTRY_MIRROR=<host> tries your own mirror first.
IMAGES=(node:22-bookworm-slim postgres:16-alpine caddy:2-alpine)
PUBLIC_MIRRORS="mirror.gcr.io docker.arvancloud.ir docker.iranserver.com focker.ir registry.docker.ir hub.hamdocker.ir docker.mobinhost.com dockerhub.timeweb.cloud docker.m.daocloud.io"
http_code() { curl -s -o /dev/null -w '%{http_code}' --max-time "${2:-10}" "$1" 2>/dev/null || true; }
reg_ok() { case "$(http_code "https://$1/v2/")" in 200 | 401) return 0 ;; *) return 1 ;; esac; }
MISSING=()
DAEMON_MIRRORS=""
if [ "$HAVE_DOCKER" = 1 ]; then
  for i in "${IMAGES[@]}"; do docker image inspect "$i" >/dev/null 2>&1 || MISSING+=("$i"); done
  DAEMON_MIRRORS=$(docker info --format '{{range .RegistryConfig.Mirrors}}{{.}} {{end}}' 2>/dev/null || true)
  DAEMON_MIRRORS=${DAEMON_MIRRORS% }
else
  MISSING=("${IMAGES[@]}")
fi
HUB_OK=0; reg_ok registry-1.docker.io && HUB_OK=1
IMG_MIRRORS=""
for m in ${QCART_REGISTRY_MIRROR:-} $PUBLIC_MIRRORS; do reg_ok "$m" && IMG_MIRRORS="$IMG_MIRRORS $m"; done
IMG_MIRRORS=${IMG_MIRRORS# }
if [ ${#MISSING[@]} -eq 0 ]; then
  ok "Base images already on this server (node, postgres, caddy)"
elif [ "$HUB_OK" = 1 ]; then
  ok "Docker Hub reachable (base images)"
elif [ -n "$DAEMON_MIRRORS" ] || [ -n "$IMG_MIRRORS" ]; then
  SRC=""
  [ -n "$DAEMON_MIRRORS" ] && SRC="the Docker mirror this server already uses ($DAEMON_MIRRORS)"
  [ -n "$IMG_MIRRORS" ] && SRC="${SRC:+$SRC, or }the public mirror ${IMG_MIRRORS%% *}"
  ok "Docker Hub is blocked here; base images will come from $SRC (Docker settings stay unchanged)"
elif [ "$DRY" = 1 ]; then
  warn "Docker Hub and the known Docker mirrors are not reachable from this server"
else
  die "This server can reach neither Docker Hub nor a known Docker Hub mirror, so the base images (${MISSING[*]}) cannot be downloaded.
    Ask your hosting provider which Docker registry mirror to use, then run on the server:
      QCART_REGISTRY_MIRROR=<mirror host> bash /root/qcart-upload/run.sh $DOMAIN /root/qcart-upload
    (or pull ${MISSING[*]} onto the server any other way and double-click the deploy file again)."
fi

# Build packages come from the npm registry; fall back to a public npm mirror if it is blocked.
NPM_REGISTRY=""
if [ "$(http_code https://registry.npmjs.org/react 15)" = 200 ]; then
  ok "npm registry reachable (build packages)"
else
  for r in ${QCART_NPM_REGISTRY:-} https://registry.npmmirror.com https://mirror-npm.runflare.com https://npm.iranrepo.ir; do
    if [ "$(http_code "${r%/}/react" 15)" = 200 ]; then NPM_REGISTRY=${r%/}; break; fi
  done
  if [ -n "$NPM_REGISTRY" ]; then
    ok "registry.npmjs.org is blocked here; build packages will come from $NPM_REGISTRY"
  elif [ "$DRY" = 1 ]; then
    warn "Neither the npm registry nor a known npm mirror is reachable"
  else
    die "This server cannot reach the npm registry or a known npm mirror, so the app cannot be built.
    If your hosting provider offers an npm mirror, run on the server:
      QCART_NPM_REGISTRY=<https://mirror> bash /root/qcart-upload/run.sh $DOMAIN /root/qcart-upload"
  fi
fi
case "$(http_code https://acme-v02.api.letsencrypt.org/directory)" in
  200) ok "Let's Encrypt reachable (HTTPS certificate)" ;;
  *) warn "Let's Encrypt is not reachable from this server: the HTTPS certificate may not be issued" ;;
esac

# Who owns a port: "" (free), "qcart" (this project), "docker:<name>" (another container) or a process name.
port_owner() {
  local p=$1 n proc
  if [ "$HAVE_DOCKER" = 1 ]; then
    n=$(docker ps --filter "publish=$p" --format '{{.Names}}' | awk 'NR==1')
    if [ -n "$n" ]; then
      if [ "$n" = "${PROJECT}-caddy-1" ]; then echo qcart; else echo "docker:$n"; fi
      return
    fi
  fi
  if command -v ss >/dev/null; then
    proc=$(ss -Hltnp "sport = :$p" 2>/dev/null | sed -n 's/.*users:(("\([^"]*\)".*/\1/p' | awk 'NR==1')
    if [ -z "$proc" ] && [ -n "$(ss -Hltn "sport = :$p" 2>/dev/null)" ]; then proc=unknown; fi
  else
    proc=$(proc_listener "$p")
  fi
  echo "$proc"
}
# Without ss: find a listening TCP socket on port $1 in /proc and name the process that holds it.
proc_listener() {
  local hex inode pid fd
  hex=$(printf '%04X' "$1")
  inode=$(awk -v h=":$hex" '$4 == "0A" && substr($2, length($2) - 4) == h {print $10; exit}' /proc/net/tcp /proc/net/tcp6 2>/dev/null || true)
  [ -n "$inode" ] || return 0
  for pid in /proc/[0-9]*; do
    for fd in "$pid"/fd/*; do
      if [ "$(readlink "$fd" 2>/dev/null)" = "socket:[$inode]" ]; then cat "$pid/comm" 2>/dev/null; return 0; fi
    done
  done
  echo unknown
}
port_free() { [ -z "$(port_owner "$1")" ]; }

O80=$(port_owner 80)
O443=$(port_owner 443)
info "port 80: ${O80:-free}   port 443: ${O443:-free}"
if { [ -z "$O80" ] || [ "$O80" = qcart ]; } && { [ -z "$O443" ] || [ "$O443" = qcart ]; }; then
  MODE=direct
  ok "Ports 80 and 443 are free for QCart: it will get its own HTTPS certificate"
elif { [ "$O80" = nginx ] || [ "$O443" = nginx ]; } && command -v nginx >/dev/null && systemctl is-active --quiet nginx; then
  MODE=nginx
  ok "nginx already serves ports 80/443: QCart will run on a local port and get one extra nginx site for $DOMAIN"
else
  MODE=other
  warn "Ports 80/443 are used by ${O80:-$O443}: QCart will run on a local port; your web server then needs to forward $DOMAIN to it"
fi

# Local-only ports for the nginx/other modes (kept stable across updates).
LOCAL_HTTP=""
LOCAL_HTTPS=""
if [ "$MODE" != direct ]; then
  if [ "$FIRST" = 0 ]; then
    LOCAL_HTTP=$(sed -n 's/^HTTP_PORT=127\.0\.0\.1:\([0-9]*\)$/\1/p' "$APP/.env" | tail -1)
    LOCAL_HTTPS=$(sed -n 's/^HTTPS_PORT=127\.0\.0\.1:\([0-9]*\)$/\1/p' "$APP/.env" | tail -1)
  fi
  if [ -z "$LOCAL_HTTP" ] || [ -z "$LOCAL_HTTPS" ]; then
    for p in 8380 8390 8480 8580 18380 28380; do
      if port_free "$p" && port_free $((p + 1)); then LOCAL_HTTP=$p; LOCAL_HTTPS=$((p + 1)); break; fi
    done
  fi
  [ -n "$LOCAL_HTTP" ] || die "Could not find a free local port pair for QCart."
  info "QCart local entry: http://127.0.0.1:$LOCAL_HTTP"
fi

if [ "$DRY" = 1 ]; then
  step "Dry run: plan"
  info "mode=$MODE first_install=$FIRST dns_ok=$DNS_OK local_http=${LOCAL_HTTP:-none} public_ip=$PUBLIC_IP"
  trap - EXIT
  exit 0
fi

# ---------------------------------------------------------------- 2. prerequisites
step "2/6 Preparing prerequisites"
if [ "$HAVE_DOCKER" = 0 ]; then
  info "Installing Docker (official script from get.docker.com)..."
  curl -fsSL https://get.docker.com | sh >/tmp/qcart-docker-install.log 2>&1 || die "Docker installation failed; see /tmp/qcart-docker-install.log"
  systemctl enable --now docker >/dev/null 2>&1 || true
  ok "Docker installed"
fi
systemctl is-active --quiet docker 2>/dev/null || systemctl start docker 2>/dev/null || true
if ! docker compose version >/dev/null 2>&1; then
  info "Installing the Docker Compose plugin..."
  (apt-get update -qq && { apt-get install -y -qq docker-compose-plugin || apt-get install -y -qq docker-compose-v2; }) >/tmp/qcart-compose-install.log 2>&1 || true
fi
docker compose version >/dev/null 2>&1 || die "Docker Compose v2 is not available ('docker compose'). Install the docker-compose-plugin package and run again."
ok "$(docker compose version | awk 'NR==1')"

if [ "$MEM_MB" -lt 3500 ] && [ "$SWAP_MB" -lt 1024 ]; then
  if [ ! -f /swapfile-qcart ]; then
    info "RAM is under 4 GB and there is no swap: adding a 2 GB swap file (/swapfile-qcart) for the build"
    fallocate -l 2G /swapfile-qcart 2>/dev/null || dd if=/dev/zero of=/swapfile-qcart bs=1M count=2048 status=none
    chmod 600 /swapfile-qcart && mkswap /swapfile-qcart >/dev/null && swapon /swapfile-qcart
    grep -q '^/swapfile-qcart ' /etc/fstab || echo '/swapfile-qcart none swap sw 0 0' >>/etc/fstab
    ok "2 GB swap added"
  fi
fi

if [ "$MODE" = direct ]; then
  if command -v ufw >/dev/null && ufw status 2>/dev/null | grep -q '^Status: active'; then
    ufw allow 80/tcp >/dev/null && ufw allow 443/tcp >/dev/null && ufw allow 443/udp >/dev/null
    ok "Firewall (ufw): allowed 80 and 443"
  elif command -v firewall-cmd >/dev/null && firewall-cmd --state >/dev/null 2>&1; then
    firewall-cmd --permanent --add-service=http --add-service=https >/dev/null && firewall-cmd --reload >/dev/null
    ok "Firewall (firewalld): allowed http and https"
  fi
fi

# ---------------------------------------------------------------- 3. code and settings
step "3/6 Placing the code in $APP"
rm -rf "$APP.new"
mkdir -p "$APP.new"
tar -xzf "$UPLOAD/qcart-app.tgz" -C "$APP.new" 2>/dev/null || true
[ -f "$APP.new/docker-compose.yml" ] && [ -f "$APP.new/Dockerfile" ] || die "The uploaded code package is incomplete."
touch "$APP.new/$MARKER"
if [ "$FIRST" = 1 ]; then
  tr -d '\r' <"$UPLOAD/qcart-server.env" | sed "s/CHANGE-ME\.example\.com/$DOMAIN/g" >"$APP.new/.env"
else
  cp -p "$APP/.env" "$APP.new/.env"
fi
chmod 600 "$APP.new/.env"
set_env() {
  if grep -q "^$1=" "$APP.new/.env"; then sed -i "s|^$1=.*|$1=$2|" "$APP.new/.env"; else printf '%s=%s\n' "$1" "$2" >>"$APP.new/.env"; fi
}
set_env DOMAIN "$DOMAIN"
set_env PUBLIC_API_URL "https://$DOMAIN/api"
set_env WEB_ORIGIN "https://$DOMAIN"
if [ "$MODE" = direct ]; then
  set_env HTTP_PORT 80; set_env HTTPS_PORT 443; set_env CADDYFILE Caddyfile
else
  set_env HTTP_PORT "127.0.0.1:$LOCAL_HTTP"; set_env HTTPS_PORT "127.0.0.1:$LOCAL_HTTPS"; set_env CADDYFILE Caddyfile.local
fi
for k in SETTLEMENT_ADDRESS RELAYER_PRIVATE_KEY DEMO_OWNER_PRIVATE_KEY MASTER_ENCRYPTION_KEY QUOTE_SIGNING_SECRET POSTGRES_PASSWORD DEMO_SEED_SECRET; do
  grep -q "^$k=..*" "$APP.new/.env" || die "Setting $k is empty in .env."
done
if [ -d "$APP" ]; then rm -rf "$APP.prev"; mv "$APP" "$APP.prev"; fi
mv "$APP.new" "$APP"
ok "Code and settings in place (.env is readable by root only)"

rollback() {
  if [ -d "$APP.prev" ]; then
    warn "Going back to the previous version (it keeps running)"
    rm -rf "$APP.failed"; mv "$APP" "$APP.failed"; mv "$APP.prev" "$APP"
  fi
}

# ---------------------------------------------------------------- 4. build and start
step "4/6 Building and starting QCart (first time: about 5 to 10 minutes)"
cd "$APP"
# Base images: Docker Hub (or this server's Docker mirror) first, then the reachable public mirrors by name.
NODE_IMAGE=node:22-bookworm-slim
fetch_image() {
  local img=$1 m
  docker image inspect "$img" >/dev/null 2>&1 && return 0
  if [ "$HUB_OK" = 1 ] || [ -n "$DAEMON_MIRRORS" ]; then
    timeout 900 docker pull -q "$img" >/dev/null 2>&1 && { ok "$img (Docker Hub)"; return 0; }
  fi
  for m in $IMG_MIRRORS; do
    if timeout 900 docker pull -q "$m/library/$img" >/dev/null 2>&1; then
      docker tag "$m/library/$img" "$img"
      [ "$img" = node:22-bookworm-slim ] && NODE_IMAGE="$m/library/$img"
      ok "$img (from mirror $m)"
      return 0
    fi
  done
  return 1
}
for i in "${IMAGES[@]}"; do
  fetch_image "$i" || { rollback; die "Could not download the base image $i from Docker Hub or any reachable mirror. Run again later, or set QCART_REGISTRY_MIRROR (see above)."; }
done
set_env_app() {
  if grep -q "^$1=" "$APP/.env"; then sed -i "s|^$1=.*|$1=$2|" "$APP/.env"; else printf '%s=%s\n' "$1" "$2" >>"$APP/.env"; fi
}
set_env_app QCART_NODE_IMAGE "$NODE_IMAGE"
set_env_app QCART_NPM_REGISTRY "$NPM_REGISTRY"
if ! docker compose -p "$PROJECT" build; then
  rollback
  die "The build failed. If the log above says 'Killed', the server ran out of memory: free some RAM or add swap, then run again."
fi
docker compose -p "$PROJECT" up -d --remove-orphans
info "Waiting for the API to report healthy..."
STATUS=none
for _ in $(seq 1 90); do
  STATUS=$(docker inspect -f '{{.State.Health.Status}}' "${PROJECT}-server-1" 2>/dev/null || echo none)
  [ "$STATUS" = healthy ] && break
  sleep 4
done
if [ "$STATUS" != healthy ]; then
  docker compose -p "$PROJECT" logs --tail 80 server || true
  die "The API did not become healthy (status: $STATUS). Its last log lines are above."
fi
ok "API healthy (PostgreSQL, demo providers and chain connected)"
for _ in $(seq 1 30); do
  if docker compose -p "$PROJECT" exec -T web node -e "fetch('http://127.0.0.1:3000/api/health').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))" 2>/dev/null; then WEB_OK=1; break; fi
  WEB_OK=0; sleep 3
done
if [ "${WEB_OK:-0}" != 1 ]; then
  docker compose -p "$PROJECT" logs --tail 40 web || true
  die "The web app does not answer (its last log lines are above)."
fi
ok "Web app up and connected to the API"
rm -rf "$APP.failed"

# ---------------------------------------------------------------- 5. public entry
step "5/6 Connecting $DOMAIN"
RESULT=0
if [ "$MODE" = direct ]; then
  CODE=$(curl -s -o /dev/null -w '%{http_code}' --max-time 10 -H "Host: $DOMAIN" http://127.0.0.1/ || true)
  case "$CODE" in 30[1278] | 200) ok "Caddy is serving $DOMAIN on ports 80/443" ;; *) warn "Caddy answered HTTP $CODE on port 80 (docker compose -p qcart logs caddy)" ;; esac
  if [ "$DNS_OK" = 1 ]; then
    info "Requesting the HTTPS certificate (up to 2 minutes)..."
    CERT=0
    for _ in $(seq 1 24); do
      if curl -fsS -o /dev/null --max-time 10 --resolve "$DOMAIN:443:127.0.0.1" "https://$DOMAIN/api/health" 2>/dev/null; then CERT=1; break; fi
      sleep 5
    done
    if [ "$CERT" = 1 ]; then ok "HTTPS certificate issued: https://$DOMAIN is live"; else warn "Certificate not ready yet; Caddy keeps retrying (docker compose -p qcart logs caddy)"; fi
  else
    warn "HTTPS starts by itself within minutes of $DOMAIN pointing to $PUBLIC_IP"
  fi
elif [ "$MODE" = nginx ]; then
  if grep -RslE "server_name[^;]*[[:space:]]$DOMAIN([[:space:];]|$)" /etc/nginx 2>/dev/null | grep -v "qcart-$DOMAIN" | grep -q .; then
    warn "An existing nginx site already uses $DOMAIN; not adding another one."
    warn "Make that site forward to http://127.0.0.1:$LOCAL_HTTP (proxy_pass), then reload nginx."
    RESULT=3
  else
    if [ -d /etc/nginx/sites-available ] && [ -d /etc/nginx/sites-enabled ]; then
      SITE=/etc/nginx/sites-available/qcart-$DOMAIN.conf; LINK=/etc/nginx/sites-enabled/qcart-$DOMAIN.conf
    else
      SITE=/etc/nginx/conf.d/qcart-$DOMAIN.conf; LINK=""
    fi
    if [ ! -f "$SITE" ]; then
      cat >"$SITE" <<NGINX
# QCart (added by deploy/server-deploy.sh). Delete this file and reload nginx to detach QCart.
server {
    listen 80;
    server_name $DOMAIN;
    client_max_body_size 10m;
    location / {
        proxy_pass http://127.0.0.1:$LOCAL_HTTP;
        proxy_http_version 1.1;
        proxy_set_header Host \$host;
        proxy_set_header X-Real-IP \$remote_addr;
        proxy_set_header X-Forwarded-For \$remote_addr;
        proxy_set_header X-Forwarded-Proto \$scheme;
        proxy_buffering off;
        proxy_read_timeout 120s;
    }
}
NGINX
      [ -n "$LINK" ] && ln -sf "$SITE" "$LINK"
    fi
    if nginx -t >/dev/null 2>&1; then
      systemctl reload nginx
      ok "nginx site added for $DOMAIN (other sites unchanged)"
      if [ "$DNS_OK" = 1 ]; then
        if ! command -v certbot >/dev/null; then
          (apt-get update -qq && apt-get install -y -qq certbot python3-certbot-nginx) >/tmp/qcart-certbot-install.log 2>&1 || true
        fi
        if command -v certbot >/dev/null && certbot --nginx -d "$DOMAIN" --non-interactive --agree-tos --register-unsafely-without-email --redirect >/tmp/qcart-certbot.log 2>&1; then
          ok "HTTPS certificate issued: https://$DOMAIN is live"
        else
          warn "Could not get the certificate yet (see /tmp/qcart-certbot.log). Run the deploy again in a few minutes."
          RESULT=3
        fi
      else
        warn "Point $DOMAIN to $PUBLIC_IP, then run the deploy again: it adds the HTTPS certificate."
        RESULT=3
      fi
    else
      rm -f "$SITE"; [ -n "$LINK" ] && rm -f "$LINK"
      warn "nginx rejected the new site file, so it was removed and nginx was left as it was."
      warn "Forward $DOMAIN to http://127.0.0.1:$LOCAL_HTTP in your nginx configuration."
      RESULT=3
    fi
  fi
else
  warn "Your existing web server on ports 80/443 needs one rule: send $DOMAIN to http://127.0.0.1:$LOCAL_HTTP"
  info "Caddy:  $DOMAIN { reverse_proxy 127.0.0.1:$LOCAL_HTTP }"
  info "Apache: ProxyPass / http://127.0.0.1:$LOCAL_HTTP/  and  ProxyPassReverse / http://127.0.0.1:$LOCAL_HTTP/"
  info "nginx:  location / { proxy_pass http://127.0.0.1:$LOCAL_HTTP; proxy_set_header Host \$host; proxy_set_header X-Forwarded-For \$remote_addr; }"
  RESULT=3
fi

# ---------------------------------------------------------------- 6. summary
step "6/6 Done"
ok "QCart runs as Docker project '$PROJECT' in $APP (mode: $MODE)"
[ "$DNS_OK" = 1 ] || info "DNS: add an A record  ${DOMAIN%%.*}  ->  $PUBLIC_IP  for $DOMAIN"
info "Logs:     cd $APP && docker compose -p $PROJECT logs -f server"
info "Restart:  cd $APP && docker compose -p $PROJECT restart"
info "Stop:     cd $APP && docker compose -p $PROJECT down     (data is kept)"
rm -rf "$UPLOAD/src" "$UPLOAD/qcart-app.tgz" "$UPLOAD/run.sh" 2>/dev/null || true
exit "$RESULT"
