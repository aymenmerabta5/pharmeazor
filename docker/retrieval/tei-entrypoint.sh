#!/bin/sh
# Startup gate for the local TEI servers.
#
# `depends_on: service_healthy` orders the first `compose up`, but Docker's
# restart policy restarts containers independently after a daemon or WSL
# restart. Both CUDA backends then initialize at once, and on this WSL GPU the
# second one hangs before it ever listens. The gate lives in the container so
# every restart path is serialized, not only the compose one.
#
# Set TEI_WAIT_FOR_HEALTH to a host:port whose /health must answer before this
# server starts. Unset means start immediately.
set -eu

if [ -n "${TEI_WAIT_FOR_HEALTH:-}" ]; then
  url="http://${TEI_WAIT_FOR_HEALTH}/health"
  attempts="${TEI_WAIT_ATTEMPTS:-360}"
  count=0
  until curl -fsS --max-time 5 "$url" >/dev/null 2>&1; do
    count=$((count + 1))
    if [ "$count" -ge "$attempts" ]; then
      echo "startup gate: ${url} did not become healthy after ${count} attempts" >&2
      exit 1
    fi
    sleep 5
  done
  echo "startup gate: ${url} healthy after ${count} attempt(s)"
fi

exec /usr/local/bin/text-embeddings-router "$@"
