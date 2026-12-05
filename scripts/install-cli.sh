#!/usr/bin/env bash
set -euo pipefail

# Install `tracelens` CLI launcher into ~/.local/bin/tracelens
BIN_DIR="${HOME}/.local/bin"
mkdir -p "${BIN_DIR}"

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "${SCRIPT_DIR}/.." && pwd)"
DEFAULT_APP="${REPO_ROOT}/src-tauri/target/release/bundle/macos/TraceLens.app"

cat > "${BIN_DIR}/tracelens" <<EOF
#!/usr/bin/env bash
set -euo pipefail

APP_PATH="/Applications/TraceLens.app"
if [ ! -d "\$APP_PATH" ]; then
  APP_PATH="${DEFAULT_APP}"
fi

if [ ! -d "\$APP_PATH" ]; then
  echo "TraceLens.app not found at /Applications/TraceLens.app or ${DEFAULT_APP}" >&2
  exit 1
fi

if [ "\$#" -eq 0 ]; then
  open -a "\$APP_PATH"
  exit 0
fi

ABS_PATHS=()
for arg in "\$@"; do
  if [ -e "\$arg" ]; then
    ABS_PATHS+=("\$(cd "\$(dirname "\$arg")" && pwd)/\$(basename "\$arg")")
  else
    echo "Warning: file not found: \$arg" >&2
  fi
done

if [ "\${#ABS_PATHS[@]}" -gt 0 ]; then
  open -a "\$APP_PATH" -- "\${ABS_PATHS[@]}"
else
  open -a "\$APP_PATH"
fi
EOF

chmod +x "${BIN_DIR}/tracelens"
echo "Installed CLI launcher at ${BIN_DIR}/tracelens"
