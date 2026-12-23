#!/bin/bash
# Runs the Maestro suite against Expo Go (Metro on :8082, test API on :8788). Prints PASS/FAIL per flow.
export PATH="$HOME/.maestro/bin:$PATH"
cd "$(dirname "$0")"
API=http://localhost:8788/v1; KEY=${DASHBOARD_API_KEY:-dev-dashboard-key}
OUT=${OUT:-/tmp/maestro-out}
run() { out=$(maestro test "$1.yaml" --test-output-dir "$OUT/$1" 2>&1); if echo "$out" | grep -q "FAILED"; then echo "FAIL $1: $(echo "$out" | grep -m1 FAILED | sed 's/^ *//' | cut -c1-160)"; else echo "PASS $1"; fi; }
latest_case() { curl -s "$API/cases" -H "x-api-key: $KEY" | python3 -c 'import sys,json;c=[x for x in json.load(sys.stdin)["cases"] if x["status"]!="resolved"];print(c[0]["id"] if c else "")'; }
for f in ${FLOWS:-00_onboarding 01_home 02_compliance 03_credit 04_guardrails 05_market 06_handoff_request handoff 08_plan 09_settings 10_rohit offline 12_withdraw}; do
  case $f in
    handoff)
      id=$(latest_case)
      curl -s -XPATCH "$API/cases/$id" -H "x-api-key: $KEY" -H 'content-type: application/json' -d '{"action":"accept","counsellor":"Sunita Verma"}' >/dev/null
      curl -s -XPOST "$API/cases/$id/messages" -H "x-api-key: $KEY" -H 'content-type: application/json' -d '{"text":"नमस्ते मीना जी, मैं आपकी फ़ाइल देख रही हूँ।"}' >/dev/null
      run 07_handoff_reply
      curl -s -XPATCH "$API/cases/$id" -H "x-api-key: $KEY" -H 'content-type: application/json' -d '{"action":"close"}' >/dev/null ;;
    offline)
      pid=$(lsof -tiTCP:8788 -sTCP:LISTEN); kill $pid; sleep 2
      run 11_offline
      (cd ../../.. && PORT=8788 npm run api > /tmp/api8788.log 2>&1 &); sleep 8 ;;
    *) run $f ;;
  esac
done
