#!/bin/sh
# Creates .env, config.toml and the data folder with random keys. Existing files are never overwritten.
set -eu
cd "$(dirname "$0")/.."
if [ -e .env ] || [ -e config.toml ]; then
  echo ".env or config.toml already exists, nothing was changed." >&2
  exit 1
fi
umask 077
access=$(openssl rand -hex 10)
secret=$(openssl rand -hex 32)
mkdir -p data
printf 'RUSTFS_ACCESS_KEY=%s\nRUSTFS_SECRET_KEY=%s\nMAILTO_UID=%s\nMAILTO_GID=%s\n' "$access" "$secret" "$(id -u)" "$(id -g)" > .env
sed -e "s/\"RUSTFS_ACCESS_KEY\"/\"$access\"/" \
    -e "s/\"RUSTFS_SECRET_KEY\"/\"$secret\"/" config.example.toml > config.toml
echo "Done: .env and config.toml were created. Once the server runs, the code to create the admin account is in data/setup-code.txt."
