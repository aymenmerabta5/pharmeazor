# syntax=docker/dockerfile:1
#
# Sandbox image for the pharmeazor eve agent.
#
# The agent reads and analyses regulated documents, so it needs a real Python
# runtime instead of a simulated shell. The image carries CPython plus the
# pinned document libraries and nothing else: no Node.js, no package manager,
# and no numerical or scientific stack. The agent therefore cannot grow the
# application dependency graph from inside a session.
#
# The build context is `apps/harness/agent/sandbox/`.
#
# Base image pinning: the tag below must be replaced by a digest in a real
# deployment. Resolve the current digest with
#   docker buildx imagetools inspect python:3.12-slim-bookworm
# and write `python:3.12-slim-bookworm@sha256:<digest>` here. The bare tag is
# kept because a digest cannot be resolved offline, and a wrong digest would
# break the build instead of pinning it.
FROM python:3.12-slim-bookworm

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PIP_DISABLE_PIP_VERSION_CHECK=1 \
    PIP_NO_CACHE_DIR=1

# bash backs eve's sandbox runtime, ripgrep backs the grep and glob tools, and
# git backs repository work.
RUN apt-get update \
 && apt-get install --yes --no-install-recommends \
      bash \
      ca-certificates \
      git \
      ripgrep \
 && rm --recursive --force /var/lib/apt/lists/*

# Every sandbox command runs as an unprivileged account.
RUN groupadd --gid 1000 sandbox \
 && useradd --uid 1000 --gid 1000 --create-home --home-dir /home/sandbox --shell /bin/bash sandbox \
 && install --directory --owner sandbox --group sandbox /workspace

COPY workspace/requirements.txt workspace/requirements.lock.txt /tmp/pharmeazor-requirements/

# The hashed lock is enforced when it contains entries. Regenerate it with:
#   pip-compile --generate-hashes \
#     --output-file apps/harness/agent/sandbox/workspace/requirements.lock.txt \
#     apps/harness/agent/sandbox/workspace/requirements.txt
# Until then the pinned (unhashed) requirements file is installed.
RUN if grep --quiet --extended-regexp '^[A-Za-z0-9]' /tmp/pharmeazor-requirements/requirements.lock.txt; then \
      python3 -m pip install --no-cache-dir --require-hashes \
        --requirement /tmp/pharmeazor-requirements/requirements.lock.txt; \
    else \
      python3 -m pip install --no-cache-dir \
        --requirement /tmp/pharmeazor-requirements/requirements.txt; \
    fi \
 && rm --recursive --force /tmp/pharmeazor-requirements

# The document reader is installed root-owned and read-only. The workspace
# seed of the same file is writable by the agent, so the extract_document tool
# executes only this copy.
COPY workspace/extract_document.py /opt/pharmeazor/extract_document.py
RUN chmod 0555 /opt/pharmeazor/extract_document.py

ENV HOME=/home/sandbox
WORKDIR /workspace
USER sandbox
