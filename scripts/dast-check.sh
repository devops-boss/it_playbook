#!/usr/bin/env bash
# ============================================================================
# BOS Playbook - Safe DAST & Security Verification Suite
#
# Usage:
#   ./scripts/dast-check.sh [--url https://127.0.0.1] [--zap] [--insecure]
#
# By default, targets the local nginx HTTPS listener (https://127.0.0.1 with -k)
# while preserving the configured DOMAIN Host header so reverse proxies /
# corporate webproxies do not intercept the scan.
#
# Runs non-destructive dynamic security checks:
#   1. Security response headers (HSTS, CSP, X-Frame-Options, nosniff, etc.)
#   2. Unauthenticated route & API gate checks (must return 307/401/403)
#   3. Anon PostgREST RPC & table lockout verification (using .env ANON_KEY)
#   4. Host header / signout redirect safety check
#   5. Optional OWASP ZAP baseline scan via Docker (--zap)
# ============================================================================
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PROJECT_ROOT="$(cd "$SCRIPT_DIR/.." && pwd)"
cd "$PROJECT_ROOT"

BASE_URL="${DAST_URL:-}"
HOST_HEADER=""
RUN_ZAP=false
INSECURE_FLAG=""

while [[ $# -gt 0 ]]; do
  case "$1" in
    --url)
      BASE_URL="${2:-}"
      shift 2
      ;;
    --zap)
      RUN_ZAP=true
      shift
      ;;
    --insecure)
      INSECURE_FLAG="-k"
      shift
      ;;
    -h|--help)
      sed -n '2,18p' "$0"
      exit 0
      ;;
    *)
      echo "Unknown option: $1" >&2
      exit 1
      ;;
  esac
done

DOMAIN=""
if [[ -f ".env" ]]; then
  DOMAIN="$(grep -E '^DOMAIN=' .env | head -n1 | cut -d= -f2- | tr -d '"\r' || true)"
fi

if [[ -z "$BASE_URL" ]]; then
  BASE_URL="https://127.0.0.1"
  INSECURE_FLAG="-k"
  if [[ -n "$DOMAIN" ]]; then
    HOST_HEADER="$DOMAIN"
  fi
fi

BASE_URL="${BASE_URL%/}"

CURL_HOST_ARGS=()
if [[ -n "$HOST_HEADER" ]]; then
  CURL_HOST_ARGS=(-H "Host: ${HOST_HEADER}")
fi

PASS=0
FAIL=0

ok() {
  echo "  [PASS] $1"
  PASS=$((PASS + 1))
}

fail() {
  echo "  [FAIL] $1" >&2
  FAIL=$((FAIL + 1))
}

check_status() {
  local label="$1"
  local method="$2"
  local path="$3"
  local expected_regex="$4"
  local body="${5:-}"
  local code

  if [[ -n "$body" ]]; then
    code="$(curl $INSECURE_FLAG "${CURL_HOST_ARGS[@]}" -sS -o /dev/null -w '%{http_code}' -X "$method" \
      -H 'Content-Type: application/json' -d "$body" "${BASE_URL}${path}" || echo "000")"
  else
    code="$(curl $INSECURE_FLAG "${CURL_HOST_ARGS[@]}" -sS -o /dev/null -w '%{http_code}' -X "$method" "${BASE_URL}${path}" || echo "000")"
  fi

  if [[ "$code" =~ ^($expected_regex)$ ]]; then
    ok "$label (HTTP $code)"
  else
    fail "$label (got HTTP $code, expected $expected_regex)"
  fi
}

echo "=========================================="
echo " BOS Playbook DAST Verification"
echo " Target: $BASE_URL ${HOST_HEADER:+(Host: $HOST_HEADER)}"
echo "=========================================="

echo ""
echo "[1/4] Security Headers Check (/login)"
HEADERS="$(curl $INSECURE_FLAG "${CURL_HOST_ARGS[@]}" -sSI "${BASE_URL}/login" | tr -d '\r' || true)"
if [[ -z "$HEADERS" ]]; then
  fail "Unable to fetch headers from ${BASE_URL}/login"
else
  for hdr in "strict-transport-security" "content-security-policy" "x-frame-options" "x-content-type-options" "referrer-policy" "permissions-policy"; do
    if echo "$HEADERS" | grep -qi "^${hdr}:"; then
      ok "Header present: $hdr"
    else
      fail "Missing header: $hdr"
    fi
  done
  if echo "$HEADERS" | grep -qiE "^server:\s*nginx/[0-9]"; then
    fail "Server header exposes nginx version"
  else
    ok "Server version hidden"
  fi
fi

echo ""
echo "[2/4] Unauthenticated Access Control Gates"
check_status "Home page redirects unauthenticated users" GET "/" "301|302|303|307|308"
check_status "Admin users page blocked when unauthenticated" GET "/admin/users" "301|302|303|307|308|401|403"
check_status "GET /api/presence blocked when unauthenticated" GET "/api/presence" "401|403"
check_status "POST /api/presence blocked when unauthenticated" POST "/api/presence" "401|403" '{"userId":"spoof","email":"spoof@example.com"}'
check_status "DELETE /api/presence blocked when unauthenticated" DELETE "/api/presence" "401|403" '{"userId":"spoof"}'
check_status "POST /api/scenarios/save blocked when unauthenticated" POST "/api/scenarios/save" "401|403" '{"payload":{"title":"DAST"}}'
check_status "POST /api/scenarios/delete blocked when unauthenticated" POST "/api/scenarios/delete" "401|403" '{"id":"00000000-0000-0000-0000-000000000000"}'
check_status "POST /api/admin/users/create blocked when unauthenticated" POST "/api/admin/users/create" "401|403" '{"email":"test@example.com"}'
check_status "POST /api/admin/users/update blocked when unauthenticated" POST "/api/admin/users/update" "401|403" '{"userId":"00000000-0000-0000-0000-000000000000"}'
check_status "POST /api/admin/users/delete blocked when unauthenticated" POST "/api/admin/users/delete" "401|403" '{"userId":"00000000-0000-0000-0000-000000000000"}'
check_status "POST /api/user/profile-picture blocked when unauthenticated" POST "/api/user/profile-picture" "401|403" '{"photoUrl":"/logo.png"}'

echo ""
echo "[3/4] PostgREST Anon RPC & Table Lockout Check"
ANON_KEY=""
if [[ -f ".env" ]]; then
  ANON_KEY="$(grep -E '^ANON_KEY=' .env | head -n1 | cut -d= -f2- | tr -d '"\r' || true)"
fi

if [[ -z "$ANON_KEY" ]]; then
  echo "  [SKIP] ANON_KEY not found in .env; skipping anon RPC probes."
else
  for rpc_path in \
    "/rest/v1/rpc/admin_create_user" \
    "/rest/v1/rpc/admin_update_user" \
    "/rest/v1/rpc/delete_user_account" \
    "/rest/v1/rpc/ensure_authenticated_user"; do
    code="$(curl $INSECURE_FLAG "${CURL_HOST_ARGS[@]}" -sS -o /dev/null -w '%{http_code}' -X POST \
      -H "apikey: $ANON_KEY" \
      -H "Authorization: Bearer $ANON_KEY" \
      -H "Content-Type: application/json" \
      -d '{}' \
      "${BASE_URL}${rpc_path}" || echo "000")"
    if [[ "$code" =~ ^(401|403|404)$ ]]; then
      ok "Anon blocked from $rpc_path (HTTP $code)"
    else
      fail "Anon NOT blocked from $rpc_path (HTTP $code)"
    fi
  done

  code="$(curl $INSECURE_FLAG "${CURL_HOST_ARGS[@]}" -sS -o /dev/null -w '%{http_code}' \
    -H "apikey: $ANON_KEY" \
    -H "Authorization: Bearer $ANON_KEY" \
    "${BASE_URL}/rest/v1/pb_user_presence?select=email" || echo "000")"
  if [[ "$code" =~ ^(401|403)$ ]]; then
    ok "Anon blocked from /rest/v1/pb_user_presence (HTTP $code)"
  else
    fail "Anon NOT blocked from /rest/v1/pb_user_presence (HTTP $code)"
  fi
fi

echo ""
echo "[4/4] Host Header Injection Check (/api/auth/signout)"
SIGNOUT_LOC="$(curl $INSECURE_FLAG -sSI -X POST -H 'X-Forwarded-Host: evil.example.com' "${BASE_URL}/api/auth/signout" | tr -d '\r' | grep -i '^location:' || true)"
if echo "$SIGNOUT_LOC" | grep -qi 'evil\.example\.com'; then
  fail "Signout trusts forged X-Forwarded-Host ($SIGNOUT_LOC)"
else
  ok "Signout redirect ignores forged X-Forwarded-Host (${SIGNOUT_LOC:-relative})"
fi

if [[ "$RUN_ZAP" == "true" ]]; then
  echo ""
  echo "[ZAP] Running OWASP ZAP Baseline Scan..."
  docker run --rm -t --network host -v "$PROJECT_ROOT:/zap/wrk/:rw" \
    ghcr.io/zaproxy/zaproxy:stable zap-baseline.py \
    -t "$BASE_URL" \
    -r zap-dast-report.html || true
  echo "  Report written to: $PROJECT_ROOT/zap-dast-report.html"
fi

echo ""
echo "=========================================="
echo " DAST Summary: $PASS passed, $FAIL failed"
echo "=========================================="
if [[ "$FAIL" -gt 0 ]]; then
  exit 1
fi
