#!/bin/sh
set -e

echo "Waiting for PostgreSQL..."
until pg_isready -d "$DATABASE_URL" -q; do
  sleep 1
done

# The server applies new database migrations itself when it starts.
exec "$@"
