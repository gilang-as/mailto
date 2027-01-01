#!/bin/sh
# Membuat .env dari .env.example dengan kunci acak. .env yang sudah ada tidak ditimpa.
set -eu
cd "$(dirname "$0")"
[ ! -e .env ] || { echo ".env sudah ada, tidak ada yang diubah." >&2; exit 1; }
umask 077
random() { od -An -N"$1" -tx1 /dev/urandom | tr -d ' \n'; }
sed -e "s/^POSTGRES_PASSWORD=\$/POSTGRES_PASSWORD=$(random 24)/" \
    -e "s/^MAILTO_S3_ACCESS_KEY=\$/MAILTO_S3_ACCESS_KEY=$(random 10)/" \
    -e "s/^MAILTO_S3_SECRET_KEY=\$/MAILTO_S3_SECRET_KEY=$(random 32)/" .env.example > .env
echo "Selesai. Jalankan: docker compose up -d"
echo "Kode untuk membuat admin: docker compose exec mailto cat /data/setup-code.txt"
