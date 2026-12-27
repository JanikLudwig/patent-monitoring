#!/bin/sh
set -eu
: "${FLY_APP_NAME:?Choose a unique FLY_APP_NAME}"
: "${FLY_ORG:?Choose a Fly.io organisation using FLY_ORG}"
if ! fly status --app "$FLY_APP_NAME" >/dev/null 2>&1; then
  fly apps create "$FLY_APP_NAME" --org "$FLY_ORG"
fi
exec fly deploy --app "$FLY_APP_NAME" --ha=false --remote-only
