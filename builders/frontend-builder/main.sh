#!/bin/bash
set -euo pipefail

export GIT_REPOSITORY_URL="$GIT_REPOSITORY_URL"
# export GIT_REPOSITORY_URL="https://github.com/divyamGNH/DivyamPF"

# Dockerfile has the workdir setup as home/app
git clone "$GIT_REPOSITORY_URL" /home/app/output
if [ -n "${COMMIT_SHA:-}" ]; then
    git -C /home/app/output fetch origin "$COMMIT_SHA"
    git -C /home/app/output checkout --detach "$COMMIT_SHA"
fi

exec node /home/app/dist/script.js
