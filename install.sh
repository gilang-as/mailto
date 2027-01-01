#!/usr/bin/env bash
# Installs or updates Mailto directly on an Ubuntu/Debian server, without Docker.
#   curl -fsSL https://github.com/gilang-as/mailto/releases/latest/download/install.sh | sudo bash
# Running it again updates Mailto. Mail and settings are not touched. So does "sudo mailto update", or the button in the inbox.
#
# Without questions: set MAILTO_DB=sqlite|postgres|external, MAILTO_STORAGE=rustfs|s3, MAILTO_LISTEN, MAILTO_LANG, and for
# anything outside this server MAILTO_DATABASE_URL or MAILTO_S3_ENDPOINT/_BUCKET/_REGION/_ACCESS_KEY/_SECRET_KEY, then add --yes.
set -euo pipefail

REPO=https://github.com/gilang-as/mailto
BIN=/opt/mailto/bin ETC=/etc/mailto DATA=/var/lib/mailto FILES=/var/lib/mailto-rustfs UPDATE=/var/lib/mailto-update
FROM="" VERSION=latest YES=""

usage() {
  cat <<'TXT'
sudo ./install.sh [--yes] [--version v1.2.3] [--from FOLDER]
  --yes       no questions, choices come from the MAILTO_* variables (see the top of this file)
  --version   a specific version, the latest by default
  --from      use the .tar.gz packages already in that folder, without downloading
TXT
}
while [ $# -gt 0 ]; do
  case $1 in
    --yes) YES=1 ;;
    --version) VERSION=${2:?}; shift ;;
    --from) FROM=$(cd "${2:?}" && pwd); shift ;;
    -h | --help) usage; exit ;;
    *) usage >&2; exit 2 ;;
  esac
  shift
done

ID=${MAILTO_LANG:-}
[ -n "$ID" ] || case ${LC_ALL:-${LANG:-}} in id*) ID=id ;; *) ID=en ;; esac
# t "Indonesian" "English"
t() { if [ "$ID" = id ]; then printf '%s' "$1"; else printf '%s' "$2"; fi; }
say() { printf '\033[1m==>\033[0m %s\n' "$(t "$1" "$2")"; }
die() { printf '\n%s\n' "$(t "$1" "$2")" >&2; exit 1; }

[ "$(id -u)" = 0 ] || die "Jalankan dengan sudo." "Run this with sudo."
[ -d /run/systemd/system ] && command -v apt-get >/dev/null || die "Perlu Ubuntu atau Debian dengan systemd. Di sistem lain, pakai versi Docker." "This needs Ubuntu or Debian with systemd. On other systems, use the Docker version."
case $(uname -m) in
  x86_64) ARCH=amd64 ;;
  aarch64 | arm64) ARCH=arm64 ;;
  *) die "Prosesor ini belum didukung." "This processor is not supported." ;;
esac

WORK=$(mktemp -d)
STOPPED=""
# If an update fails while Mailto is stopped, whatever is installed starts again.
trap 'rm -rf "$WORK"; [ -z "$STOPPED" ] || systemctl start mailto' EXIT
trap 'printf "\n%s (%s)\n" "$(t "Berhenti di tengah jalan. Jalankan lagi, yang sudah beres akan dilewati." "Stopped halfway. Run it again, finished steps are skipped.")" "$LINENO" >&2' ERR

# ---- Questions: boxes if whiptail is there, plain text otherwise. Read from the terminal, because stdin can hold this script.
TITLE=Mailto
if [ -z "$YES" ]; then
  { : </dev/tty; } 2>/dev/null || die "Tidak ada terminal untuk bertanya. Pakai --yes." "There is no terminal to ask questions. Use --yes."
fi
boxes() { command -v whiptail >/dev/null && [ "${TERM:-dumb}" != dumb ]; }
cancel() { die "Dibatalkan. Tidak ada yang diubah." "Cancelled. Nothing was changed."; }

# choose "question" key "label" ... -> key. The first one is the default.
choose() {
  local ask=$1; shift
  if boxes; then
    whiptail --title "$TITLE" --notags --ok-button "$(t Lanjut Next)" --cancel-button "$(t Batal Cancel)" \
      --menu "$ask" 20 78 $(($# / 2)) "$@" 3>&1 1>/dev/tty 2>&3 </dev/tty || return 1
    return
  fi
  local keys=() n answer
  printf '\n%s\n' "$ask" >/dev/tty
  while [ $# -gt 0 ]; do keys+=("$1"); printf '  %s) %s\n' "${#keys[@]}" "$2" >/dev/tty; shift 2; done
  while :; do
    printf '%s [1]: ' "$(t Pilih Choose)" >/dev/tty
    read -r answer </dev/tty || return 1
    n=${answer:-1}
    [[ $n =~ ^[0-9]+$ ]] && [ "$n" -ge 1 ] && [ "$n" -le "${#keys[@]}" ] && { printf '%s' "${keys[$((n - 1))]}"; return; }
  done
}

# enter "question" "default" [secret] -> an answer that is not empty
enter() {
  local answer="" flag=--inputbox
  [ "${3:-}" ] && flag=--passwordbox
  while [ -z "$answer" ]; do
    if boxes; then
      answer=$(whiptail --title "$TITLE" --ok-button "$(t Lanjut Next)" --cancel-button "$(t Batal Cancel)" \
        $flag "$1" 12 78 "$2" 3>&1 1>/dev/tty 2>&3 </dev/tty) || return 1
    else
      printf '\n%s%s: ' "$1" "${2:+ [$2]}" >/dev/tty
      if [ "${3:-}" ]; then read -rs answer </dev/tty || return 1; else read -r answer </dev/tty || return 1; fi
      answer=${answer:-$2}
    fi
    answer=$(printf '%s' "$answer" | tr -d '\r\n' | sed 's/^ *//;s/ *$//')
  done
  printf '%s' "$answer"
}

random() { od -An -N"$1" -tx1 /dev/urandom | tr -d ' \n'; }
# A line for a systemd EnvironmentFile.
env_line() { local v=${2//\\/\\\\}; printf '%s="%s"\n' "$1" "${v//\"/\\\"}"; }
current() { [ -f "$1" ] || return 0; sed -n "s/^$2=\"\(.*\)\"\$/\1/p" "$1" 2>/dev/null | sed 's/\\\(.\)/\1/g' | head -1; }
private_host() { [[ $1 =~ ^(127\.|10\.|192\.168\.|172\.(1[6-9]|2[0-9]|3[01])\.|100\.(6[4-9]|[7-9][0-9]|1[01][0-9]|12[0-7])\.|169\.254\.) ]]; }

check_listen() {
  [[ $1 =~ ^(([0-9]{1,3}\.){3}[0-9]{1,3}|\[[0-9a-fA-F:]+\]):[0-9]{1,5}$ ]] || die "Alamat harus berbentuk IP:port, misalnya 0.0.0.0:8788." "The address must look like IP:port, for example 0.0.0.0:8788."
  case ${1##*:} in 8787 | 9000) die "Port ${1##*:} dipakai bagian lain Mailto." "Port ${1##*:} is used by another part of Mailto." ;; esac
}
check_database() {
  [[ $1 =~ ^postgres(ql)?://[^/]+/.+ ]] || die "Alamat Postgres harus berbentuk postgres://user:password@host:5432/nama." "The Postgres address must look like postgres://user:password@host:5432/name."
}
check_s3() { [[ $1 =~ ^https?://[^/]+ ]] || die "Alamat S3 harus diawali https://." "The S3 address must start with https://."; }

ask() {
  local ip public="" listen
  [ "${MAILTO_LANG:-}" ] || ID=$(choose "Bahasa / Language" en English id "Bahasa Indonesia") || cancel
  DB=$(choose "$(t "1/3  Simpan daftar email dan akun di mana?" "1/3  Where should the mail index and accounts be stored?")" \
    sqlite "$(t "SQLite - paling sederhana, cocok untuk kebanyakan orang" "SQLite - simplest, right for most people")" \
    postgres "$(t "PostgreSQL - dipasang di server ini" "PostgreSQL - installed on this server")" \
    external "$(t "PostgreSQL yang sudah ada - isi alamatnya" "An existing PostgreSQL - enter its address")") || cancel
  if [ "$DB" = external ]; then
    DB_URL=$(enter "$(t "Alamat Postgres:
postgres://user:password@host:5432/nama?sslmode=require
Databasenya harus kosong dan memakai UTF-8." "Postgres address:
postgres://user:password@host:5432/name?sslmode=require
The database must be empty and use UTF-8.")" "" secret) || cancel
    check_database "$DB_URL"
  fi
  STORAGE=$(choose "$(t "2/3  Simpan isi email dan lampiran di mana?" "2/3  Where should messages and attachments be stored?")" \
    rustfs "$(t "RustFS - dipasang di server ini" "RustFS - installed on this server")" \
    s3 "$(t "S3 yang sudah ada - AWS, R2, MinIO, dan lainnya" "An existing S3 - AWS, R2, MinIO and others")") || cancel
  if [ "$STORAGE" = s3 ]; then
    S3_ENDPOINT=$(enter "$(t "Alamat S3 (endpoint)" "S3 address (endpoint)")" "https://s3.us-east-1.amazonaws.com") || cancel
    check_s3 "$S3_ENDPOINT"
    S3_REGION=$(enter "Region" "us-east-1") || cancel
    S3_BUCKET=$(enter "$(t "Nama bucket, khusus untuk Mailto" "Bucket name, used only by Mailto")" "mailto") || cancel
    S3_ACCESS=$(enter "Access key" "") || cancel
    S3_SECRET=$(enter "Secret key" "" secret) || cancel
  fi
  for ip in $(hostname -I 2>/dev/null); do
    [[ $ip == *:* ]] || private_host "$ip" || public=1
  done
  local here net
  here=$(t "Hanya dari server ini - aman untuk VPS, dibuka lewat SSH atau Cloudflare" "Only from this server - safe for a VPS, opened through SSH or Cloudflare")
  net=$(t "Dari jaringan - untuk server di rumah atau kantor (tanpa enkripsi)" "From the network - for a home or office server (not encrypted)")
  if [ "$public" ]; then set -- local "$here" network "$net"; else set -- network "$net" local "$here"; fi
  listen=$(choose "$(t "3/3  Dari mana inbox dibuka?" "3/3  Where will you open the inbox from?")" "$@") || cancel
  [ "$listen" = local ] && LISTEN=127.0.0.1:8788 || LISTEN=0.0.0.0:8788

  local db_name storage_name
  case $DB in sqlite) db_name=SQLite ;; postgres) db_name="PostgreSQL" ;; *) db_name=$(t "PostgreSQL yang sudah ada" "your PostgreSQL") ;; esac
  [ "$STORAGE" = rustfs ] && storage_name=RustFS || storage_name="S3 ($S3_BUCKET)"
  [ "$(choose "$(t "Siap dipasang:" "Ready to install:")

  Database   $db_name
  Storage    $storage_name
  Inbox      http://$LISTEN" yes "$(t "Pasang sekarang" "Install now")" no "$(t Batal Cancel)")" = yes ] || cancel
}

answers() {
  DB=${MAILTO_DB:-sqlite} STORAGE=${MAILTO_STORAGE:-rustfs} LISTEN=${MAILTO_LISTEN:-127.0.0.1:8788}
  case $DB in
    sqlite | postgres) ;;
    external) DB_URL=${MAILTO_DATABASE_URL:-}; check_database "$DB_URL" ;;
    *) die "MAILTO_DB tidak dikenal." "Unknown MAILTO_DB." ;;
  esac
  case $STORAGE in
    rustfs) ;;
    s3)
      S3_ENDPOINT=${MAILTO_S3_ENDPOINT:-} S3_REGION=${MAILTO_S3_REGION:-us-east-1} S3_BUCKET=${MAILTO_S3_BUCKET:-mailto}
      S3_ACCESS=${MAILTO_S3_ACCESS_KEY:-} S3_SECRET=${MAILTO_S3_SECRET_KEY:-}
      check_s3 "$S3_ENDPOINT"
      [ "$S3_ACCESS" ] && [ "$S3_SECRET" ] || die "Kunci S3 belum diisi." "The S3 keys are missing."
      ;;
    *) die "MAILTO_STORAGE tidak dikenal." "Unknown MAILTO_STORAGE." ;;
  esac
}

packages() {
  local need=() p
  for p in "$@"; do dpkg-query -W -f='${Status}' "$p" 2>/dev/null | grep -q "ok installed" || need+=("$p"); done
  [ ${#need[@]} -eq 0 ] && return
  say "Memasang ${need[*]}" "Installing ${need[*]}"
  { apt-get update -qq -o DPkg::Lock::Timeout=180 && DEBIAN_FRONTEND=noninteractive apt-get install -y -qq -o DPkg::Lock::Timeout=180 "${need[@]}"; } >"$WORK/apt.log" 2>&1 </dev/null || { tail -20 "$WORK/apt.log" >&2; die "apt-get gagal." "apt-get failed."; }
}

# A short network problem must not stop an install or an update, whatever curl calls it.
fetch() { # fetch <url> <file>
  local try
  for try in 1 2 3 4 5; do
    curl -fL --proto '=https' --connect-timeout 20 -sS -o "$2" "$1" && return
    [ "$try" = 5 ] || sleep $((try * 2))
  done
  return 1
}
# unpack <package>: download it, check its checksum, then extract it to $WORK/<package>.
unpack() {
  local file=$1-linux-$ARCH.tar.gz dir=${FROM:-$WORK} f url=$REPO/releases/latest/download
  [ "$VERSION" = latest ] || url=$REPO/releases/download/$VERSION
  if [ -z "$FROM" ]; then
    say "Mengunduh $file" "Downloading $file"
    for f in "$file" "$file.sha256"; do
      fetch "$url/$f" "$WORK/$f" || die "Gagal mengunduh $f." "Could not download $f."
    done
  fi
  (cd "$dir" && sha256sum --status -c "$file.sha256") || die "$file rusak atau tidak lengkap." "$file is damaged or incomplete."
  mkdir -p "$WORK/$1" && tar -xzf "$dir/$file" -C "$WORK/$1" --no-same-owner
}
# Replaced in one step, so the running program is not disturbed until it restarts.
put() { install -D -m 0755 "$1" "$2.new" && mv -f "$2.new" "$2"; }
account() { id "$1" >/dev/null 2>&1 || useradd --system --user-group --home-dir "$2" --shell /usr/sbin/nologin "$1"; }

local_postgres() {
  packages postgresql
  systemctl enable -q --now postgresql
  local i password
  for i in $(seq 30); do runuser -u postgres -- pg_isready -q && break; sleep 1; done
  password=$(random 24)
  say "Menyiapkan database" "Preparing the database"
  # Through stdin, so the password does not show in the process list.
  (cd / && runuser -u postgres -- psql -qX -v ON_ERROR_STOP=1) <<SQL >/dev/null
SELECT 'CREATE ROLE mailto LOGIN' WHERE NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'mailto') \gexec
ALTER ROLE mailto PASSWORD '$password';
SELECT 'CREATE DATABASE mailto OWNER mailto ENCODING ''UTF8'' LC_COLLATE ''C.UTF-8'' LC_CTYPE ''C.UTF-8'' TEMPLATE template0' WHERE NOT EXISTS (SELECT 1 FROM pg_database WHERE datname = 'mailto') \gexec
SQL
  local port
  port=$(cd / && runuser -u postgres -- psql -qXAt -c 'SHOW port')
  DB_URL=postgres://mailto:$password@127.0.0.1:$port/mailto?sslmode=disable
}

configure() {
  DB_URL=${DB_URL:-}
  if [ "$DB" = postgres ]; then local_postgres; fi
  # The folder is visible, but only root (systemd) can read its files.
  install -d -m 0755 "$ETC"
  install -m 0600 /dev/null "$ETC/mailto.env"
  if [ "$STORAGE" = rustfs ]; then
    S3_ENDPOINT=http://127.0.0.1:9000 S3_REGION=us-east-1 S3_BUCKET=mailto
    # Keys from an earlier attempt are used again, because RustFS has already stored them.
    S3_ACCESS=$(current "$ETC/rustfs.env" RUSTFS_ACCESS_KEY) S3_SECRET=$(current "$ETC/rustfs.env" RUSTFS_SECRET_KEY)
    S3_ACCESS=${S3_ACCESS:-$(random 10)} S3_SECRET=${S3_SECRET:-$(random 32)}
    install -m 0600 /dev/null "$ETC/rustfs.env"
    {
      env_line RUSTFS_VOLUMES "$FILES"
      env_line RUSTFS_ADDRESS 127.0.0.1:9000
      env_line RUSTFS_CONSOLE_ENABLE false
      env_line RUSTFS_OBS_LOGGER_LEVEL warn
      env_line RUSTFS_ACCESS_KEY "$S3_ACCESS"
      env_line RUSTFS_SECRET_KEY "$S3_SECRET"
    } >"$ETC/rustfs.env"
  else
    rm -f "$ETC/rustfs.env"
  fi
  {
    echo "# After a change: sudo systemctl restart mailto"
    echo "# Do not replace MAILTO_S3_SECRET_KEY without a reason: tunnel tokens are locked with it."
    env_line MAILTO_DATA_DIR "$DATA"
    env_line MAILTO_CLOUDFLARED "$BIN/cloudflared"
    env_line MAILTO_UI_LISTEN "$LISTEN"
    [ -z "$DB_URL" ] || env_line MAILTO_DATABASE_URL "$DB_URL"
    env_line MAILTO_S3_ENDPOINT "$S3_ENDPOINT"
    env_line MAILTO_S3_REGION "$S3_REGION"
    env_line MAILTO_S3_BUCKET "$S3_BUCKET"
    env_line MAILTO_S3_ACCESS_KEY "$S3_ACCESS"
    env_line MAILTO_S3_SECRET_KEY "$S3_SECRET"
  } >"$ETC/mailto.env"
}

HARDEN="NoNewPrivileges=yes
ProtectSystem=strict
ProtectHome=yes
PrivateTmp=yes
PrivateDevices=yes
ProtectKernelTunables=yes
ProtectKernelModules=yes
ProtectControlGroups=yes
RestrictAddressFamilies=AF_INET AF_INET6 AF_UNIX AF_NETLINK
RestrictSUIDSGID=yes
LockPersonality=yes
CapabilityBoundingSet=
UMask=0077
Restart=always
RestartSec=5"

services() {
  account mailto "$DATA"
  local after="network-online.target"
  if [ -f "$ETC/rustfs.env" ]; then
    account mailto-rustfs "$FILES"
    after="$after mailto-rustfs.service"
    cat >/etc/systemd/system/mailto-rustfs.service <<UNIT
[Unit]
Description=RustFS, mail storage for Mailto
After=network.target

[Service]
User=mailto-rustfs
EnvironmentFile=$ETC/rustfs.env
ExecStart=$BIN/rustfs $FILES
StateDirectory=mailto-rustfs
StateDirectoryMode=0700
LimitNOFILE=65536
$HARDEN

[Install]
WantedBy=multi-user.target
UNIT
  fi
  cat >/etc/systemd/system/mailto.service <<UNIT
[Unit]
Description=Mailto, one inbox for all your domains
Wants=network-online.target
After=$after postgresql.service

[Service]
User=mailto
Environment=MAILTO_INSTALL=systemd
EnvironmentFile=$ETC/mailto.env
ExecStart=$BIN/mailto-server $ETC/config.toml
StateDirectory=mailto
StateDirectoryMode=0700
$HARDEN

[Install]
WantedBy=multi-user.target
UNIT
  # The button in the inbox creates $DATA/update-request. Its content is never read: it only starts the latest official release.
  cat >/etc/systemd/system/mailto-update.path <<UNIT
[Unit]
Description=Waits for the update button of Mailto

[Path]
PathExists=$DATA/update-request

[Install]
WantedBy=multi-user.target
UNIT
  cat >/etc/systemd/system/mailto-update.service <<UNIT
[Unit]
Description=Updates Mailto to the latest release
Wants=network-online.target
After=network-online.target

[Service]
Type=oneshot
# MAILTO_UPDATE_FROM=/folder uses packages in that folder, for a server without internet.
EnvironmentFile=-$ETC/update.env
ExecStart=$BIN/mailto-update
StateDirectory=mailto-update
StateDirectoryMode=0755
UNIT
  # Replaced in one step, because an update runs this very script.
  cat >"$BIN/mailto-update.new" <<CMD
#!/usr/bin/env bash
# Run by mailto-update.service. The inbox shows the word in $UPDATE/status.
set -uo pipefail
status() { printf '%s\\n' "\$1" >$UPDATE/status.new && chmod 0644 $UPDATE/status.new && mv -f $UPDATE/status.new $UPDATE/status; }
$(declare -f fetch)
rm -f $DATA/update-request
status running
work=\$(mktemp -d)
trap 'rm -rf "\$work"' EXIT
from=\${MAILTO_UPDATE_FROM:-}
if [ "\$from" ]; then
  cp "\$from/install.sh" "\$work/" && bash "\$work/install.sh" --yes --from "\$from"
else
  fetch $REPO/releases/latest/download/install.sh "\$work/install.sh" && bash -n "\$work/install.sh" && bash "\$work/install.sh" --yes
fi && status done || { status failed; exit 1; }
CMD
  chmod 0755 "$BIN/mailto-update.new" && mv -f "$BIN/mailto-update.new" "$BIN/mailto-update"
  # sudo mailto reset-2fa name@domainku.com
  cat >/usr/local/bin/mailto <<CMD
#!/bin/sh
# Mailto commands, with the same settings and user as the service.
[ \$# -gt 0 ] || { echo "sudo mailto update | sudo mailto reset-2fa EMAIL | sudo mailto import-sqlite | sudo systemctl status mailto" >&2; exit 2; }
if [ "\$1" = update ]; then
  systemctl start mailto-update && exec cat $UPDATE/status
  journalctl -u mailto-update -n 20 -o cat >&2; exit 1
fi
exec systemd-run --quiet --pipe --wait --collect -p User=mailto -p EnvironmentFile=$ETC/mailto.env $BIN/mailto-server $ETC/config.toml "\$@"
CMD
  chmod 0755 /usr/local/bin/mailto
  systemctl daemon-reload
  systemctl enable -q --now mailto-update.path
}

# start <start time for journalctl>
start() {
  local url i since=$1
  say "Menyalakan Mailto" "Starting Mailto"
  if [ -f "$ETC/rustfs.env" ]; then systemctl enable -q mailto-rustfs; systemctl restart mailto-rustfs; fi
  systemctl enable -q mailto
  systemctl restart mailto
  url=$(current "$ETC/mailto.env" MAILTO_UI_LISTEN)
  url=http://${url/0.0.0.0/127.0.0.1}
  for i in $(seq 45); do
    if curl -fsS -o /dev/null "$url/api/session" 2>/dev/null && journalctl -u mailto --since "$since" -o cat | grep -q "S3 storage is ready"; then return 0; fi
    sleep 1
  done
  journalctl -u mailto --since "$since" -o cat -n 8 >&2
  return 1
}

backup() {
  local to url
  url=$(current "$ETC/mailto.env" MAILTO_DATABASE_URL)
  # Only the databases on this server. An existing Postgres elsewhere has its own backups.
  [[ $url =~ ^postgres://mailto:[^@]*@127\.0\.0\.1:[0-9]+/mailto\? ]] || { [ -z "$url" ] && [ -f "$DATA/mail.db" ]; } || return 0
  to=$DATA/backup/$(date +%Y%m%d-%H%M%S)
  say "Mencadangkan database ke $to" "Backing up the database to $to"
  install -d -m 0700 -o mailto -g mailto "$DATA/backup" "$to"
  if [ "$url" ]; then (cd / && runuser -u postgres -- pg_dump -Fc mailto) >"$to/mailto.dump"; else cp -a "$DATA"/mail.db* "$to/"; fi
}

finish() {
  local listen port ip code=""
  listen=$(current "$ETC/mailto.env" MAILTO_UI_LISTEN) port=${listen##*:}
  [ -f "$DATA/setup-code.txt" ] && code=$(cat "$DATA/setup-code.txt")
  ip=$(hostname -I 2>/dev/null | awk '{print $1}')
  echo
  say "Selesai. Mailto sudah jalan." "Done. Mailto is running."
  case $listen in
    127.*) printf '\n  %s\n    ssh -N -L 8788:127.0.0.1:%s USER@%s\n  %s\n' "$(t "Di komputermu, jalankan:" "On your computer, run:")" "$port" "${ip:-SERVER}" "$(t "lalu buka http://localhost:8788" "then open http://localhost:8788")" ;;
    *) printf '\n  %s http://%s:%s\n' "$(t Buka Open)" "${ip:-SERVER}" "$port" ;;
  esac
  [ -z "$code" ] || printf '  %s %s\n' "$(t "Kode untuk membuat admin:" "Code to create the admin:")" "$code"
  printf '\n  %s\n    sudo systemctl status mailto\n    sudo journalctl -u mailto\n  %s %s\n' "$(t "Keadaan dan catatannya:" "Status and log:")" "$(t "Pengaturan:" "Settings:")" "$ETC/mailto.env"
}

packages ca-certificates curl
if [ -f "$ETC/installed" ]; then
  # Already installed: only update the programs.
  unpack mailto
  [ ! -f "$ETC/rustfs.env" ] || unpack rustfs
  STOPPED=1
  systemctl stop mailto
  backup
  # Kept in case the new version does not start.
  cp -a "$BIN" "$WORK/old"
else
  if [ "$YES" ]; then answers; else ask; fi
  unpack mailto
  [ "$STORAGE" != rustfs ] || unpack rustfs
  configure
fi
put "$WORK/mailto/bin/mailto-server" "$BIN/mailto-server"
put "$WORK/mailto/bin/cloudflared" "$BIN/cloudflared"
[ ! -f "$ETC/rustfs.env" ] || put "$WORK/rustfs/bin/rustfs" "$BIN/rustfs"
services
since=$(date '+%Y-%m-%d %H:%M:%S')
if ! start "$since"; then
  if [ "$STOPPED" ]; then
    # Only the programs go back. The database stays, because mail may have arrived in the meantime.
    say "Mengembalikan versi sebelumnya" "Going back to the previous version"
    for f in "$WORK"/old/*; do put "$f" "$BIN/${f##*/}"; done
    start "$(date '+%Y-%m-%d %H:%M:%S')" || die "Versi sebelumnya juga tidak jalan. Alasannya ada di atas." "The previous version does not start either. The reason is above."
    die "Pembaruan gagal, versi sebelumnya jalan lagi. Alasannya ada di atas." "The update failed, and the previous version is running again. The reason is above."
  fi
  [ -f "$ETC/installed" ] || systemctl disable -q --now mailto || true
  die "Mailto belum jalan. Alasannya ada di atas. Setelah dibetulkan, jalankan skrip ini lagi." "Mailto did not start. The reason is above. Fix it, then run this script again."
fi
STOPPED=""
touch "$ETC/installed"
finish
