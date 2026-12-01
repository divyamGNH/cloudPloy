#!/bin/sh
set -eu

export GIT_URL="$GITHUB_REPOSITORY_URL"

PROJECT_DIR="/home/app/output/${PROJECT_ID}-${DEPLOYMENT_ID}"

mkdir -p "$PROJECT_DIR"

git clone "$GIT_URL" "$PROJECT_DIR"
if [ -n "${COMMIT_SHA:-}" ]; then
    git -C "$PROJECT_DIR" fetch origin "$COMMIT_SHA"
    git -C "$PROJECT_DIR" checkout --detach "$COMMIT_SHA"
fi

echo "Repository cloned successfully"

exec node /home/app/dist/script.js
