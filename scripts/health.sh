#!/usr/bin/env bash
echo "web     http://127.0.0.1:53000  $(curl -s -o /dev/null -w 'HTTP %{http_code}' --max-time 5 http://127.0.0.1:53000/)"
echo "api     http://127.0.0.1:54000/health  $(curl -s --max-time 5 http://127.0.0.1:54000/health)"
echo "mailpit http://127.0.0.1:58025  $(curl -s -o /dev/null -w 'HTTP %{http_code}' --max-time 5 http://127.0.0.1:58025/)"
bash "$(cd "$(dirname "$0")" && pwd)/services.sh" status
