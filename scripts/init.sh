#!/bin/sh
# Membuat .env, config.toml, dan folder data dengan kunci acak. File yang sudah ada tidak ditimpa.
set -eu
cd "$(dirname "$0")/.."
if [ -e .env ] || [ -e config.toml ]; then
  echo ".env atau config.toml sudah ada, tidak ada yang diubah." >&2
  exit 1
fi
umask 077
access=$(openssl rand -hex 10)
secret=$(openssl rand -hex 32)
source=$(openssl rand -hex 32)
password=$(openssl rand -hex 12)
mkdir -p data
printf 'RUSTFS_ACCESS_KEY=%s\nRUSTFS_SECRET_KEY=%s\nMAILTO_UID=%s\nMAILTO_GID=%s\n' "$access" "$secret" "$(id -u)" "$(id -g)" > .env
sed -e "s/\"RUSTFS_ACCESS_KEY\"/\"$access\"/" \
    -e "s/\"RUSTFS_SECRET_KEY\"/\"$secret\"/" \
    -e "s/\"UI_PASSWORD\"/\"$password\"/" \
    -e "s/\"SOURCE_SECRET\"/\"$source\"/" config.example.toml > config.toml
echo "Selesai: .env dan config.toml dibuat. Password inbox ada di config.toml, bagian [ui]."
