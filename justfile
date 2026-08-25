# Oracle pipeline explorer — local dev
#
# App: http://localhost:5173
# Usage: just --list
# Stop:  just stop

explorer_pkg := "@oracle-pi/explorer"
web_port := "5173"
pid_dir := ".run"

default:
    @just --list

# Install workspace dependencies (Node 22+)
install:
    npm install

# Foreground Vite dev server
dev:
    npm run dev -w {{explorer_pkg}}

# Background Vite dev server
start:
    #!/usr/bin/env bash
    set -euo pipefail
    mkdir -p {{pid_dir}}
    if [ -f {{pid_dir}}/explorer.pid ] && kill -0 "$(cat {{pid_dir}}/explorer.pid)" 2>/dev/null; then
        echo "Explorer already running (pid $(cat {{pid_dir}}/explorer.pid)) — http://localhost:{{web_port}}"
        exit 0
    fi
    npm run dev -w {{explorer_pkg}} > {{pid_dir}}/explorer.log 2>&1 &
    echo $! > {{pid_dir}}/explorer.pid
    echo "Explorer starting — http://localhost:{{web_port}} (log: {{pid_dir}}/explorer.log)"

# Stop background explorer and anything on :5173
stop:
    #!/usr/bin/env bash
    set -euo pipefail
    if [ -f {{pid_dir}}/explorer.pid ]; then
        pid=$(cat {{pid_dir}}/explorer.pid)
        if kill -0 "$pid" 2>/dev/null; then
            kill "$pid" 2>/dev/null || true
            echo "Stopped explorer (pid $pid)"
        fi
        rm -f {{pid_dir}}/explorer.pid
    fi
    pids=$(lsof -ti :{{web_port}} 2>/dev/null || true)
    if [ -n "$pids" ]; then
        echo "Stopping process(es) on port {{web_port}}: $pids"
        kill $pids 2>/dev/null || true
    else
        echo "Nothing listening on port {{web_port}}"
    fi

# Build explorer and deploy to CloudFront (us-east-2)
deploy:
    npm run build -w {{explorer_pkg}}
    npm run deploy -w @oracle-pi/infra

# Show whether the explorer is running
status:
    #!/usr/bin/env bash
    set -euo pipefail
    if [ -f {{pid_dir}}/explorer.pid ] && kill -0 "$(cat {{pid_dir}}/explorer.pid)" 2>/dev/null; then
        echo "Explorer up pid $(cat {{pid_dir}}/explorer.pid) — http://localhost:{{web_port}}"
    elif lsof -ti :{{web_port}} >/dev/null 2>&1; then
        echo "Something listening on :{{web_port}} (no pid file)"
    else
        echo "Explorer down"
    fi
