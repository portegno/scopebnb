#!/usr/bin/env bash
# Set up the periodic Gmail sync for prospecting (Cloud Scheduler -> /api/prospecting/sync).
#
# Prerequisites (one time, by you):
#   1. gcloud is authenticated:   gcloud auth login
#   2. The prospecting code is deployed to prod (App Hosting builds on push to the
#      connected branch). Verify the endpoint is live (should be 401, not 404):
#        curl -s -o /dev/null -w "%{http_code}\n" -X POST \
#          https://scopebnb--scopebnb.us-central1.hosted.app/api/prospecting/sync -d '{}'
#
# This script then: generates a strong secret, stores it as the App Hosting secret
# PROSPECTING_SYNC_SECRET, and creates/updates a Cloud Scheduler job that calls the
# sync endpoint every 15 minutes with that secret. The secret value never leaves
# this run (not printed, not pasted).
#
# After running: redeploy the App Hosting backend once so the new secret is live
# at runtime (push an empty commit or trigger a rollout in the Firebase console).
set -euo pipefail

PROJECT="scopebnb"
REGION="us-central1"
JOB="prospecting-gmail-sync"
URI="https://scopebnb--scopebnb.us-central1.hosted.app/api/prospecting/sync"
SCHEDULE="*/15 * * * *"
TZ="America/Argentina/Buenos_Aires"

echo "1/4  Generating sync secret..."
SECRET="$(openssl rand -hex 32)"

echo "2/4  Storing it as App Hosting secret PROSPECTING_SYNC_SECRET..."
printf '%s' "$SECRET" | firebase apphosting:secrets:set PROSPECTING_SYNC_SECRET \
  --project "$PROJECT" --force --data-file -

echo "3/4  Enabling Cloud Scheduler API..."
gcloud services enable cloudscheduler.googleapis.com --project "$PROJECT"

echo "4/4  Creating/updating the scheduler job ($SCHEDULE $TZ)..."
if gcloud scheduler jobs describe "$JOB" --project "$PROJECT" --location "$REGION" >/dev/null 2>&1; then
  ACTION=update
else
  ACTION=create
fi
gcloud scheduler jobs "$ACTION" http "$JOB" \
  --project "$PROJECT" --location "$REGION" \
  --schedule "$SCHEDULE" --time-zone "$TZ" \
  --uri "$URI" --http-method POST \
  --headers "Content-Type=application/json,x-sync-secret=${SECRET}" \
  --message-body '{}'

echo
echo "Done. Job '$JOB' will POST $URI every 15 minutes."
echo "IMPORTANT: redeploy the App Hosting backend once so PROSPECTING_SYNC_SECRET is live at runtime,"
echo "then test:  gcloud scheduler jobs run $JOB --project $PROJECT --location $REGION"
