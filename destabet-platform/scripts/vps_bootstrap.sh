#!/usr/bin/env bash
# One-time setup of a fresh Ubuntu 22.04 / 24.04 VPS (x86_64). Run from the repository root:  sudo scripts/vps_bootstrap.sh
# Installs: Docker Engine + compose plugin, Node.js 22, Python venv for CAD tools, headless Blender, (optional) ufw rules.
# Env: BLENDER_VERSION (default 5.0.1, the version the pipeline was tested with), ENABLE_UFW=1 to configure the firewall.
set -euo pipefail
[ "$(id -u)" = 0 ] || { echo "run with sudo"; exit 1; }
cd "$(dirname "$0")/.."
REPO="$(pwd)"
export DEBIAN_FRONTEND=noninteractive

echo "== base packages"
apt-get update -y
apt-get install -y ca-certificates curl git unzip xz-utils openssl python3 python3-venv python3-pip \
  libxi6 libxxf86vm1 libxfixes3 libxrender1 libgl1 libxkbcommon0 libsm6 libegl1   # Blender runtime libs (headless)

echo "== Docker Engine + compose plugin"
if ! command -v docker >/dev/null || ! docker compose version >/dev/null 2>&1; then
  install -m 0755 -d /etc/apt/keyrings
  curl -fsSL https://download.docker.com/linux/ubuntu/gpg -o /etc/apt/keyrings/docker.asc
  chmod a+r /etc/apt/keyrings/docker.asc
  echo "deb [arch=$(dpkg --print-architecture) signed-by=/etc/apt/keyrings/docker.asc] https://download.docker.com/linux/ubuntu $(. /etc/os-release && echo "$VERSION_CODENAME") stable" \
    > /etc/apt/sources.list.d/docker.list
  apt-get update -y
  apt-get install -y docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin
fi
systemctl enable --now docker
[ -n "${SUDO_USER:-}" ] && usermod -aG docker "$SUDO_USER" || true

echo "== Node.js 22"
if ! node -v 2>/dev/null | grep -qE '^v(2[2-9]|[3-9][0-9])'; then
  curl -fsSL https://deb.nodesource.com/setup_22.x | bash -
  apt-get install -y nodejs
fi

echo "== Blender (headless)"
BLENDER_VERSION="${BLENDER_VERSION:-5.0.1}"
if ! command -v blender >/dev/null; then
  SERIES="${BLENDER_VERSION%.*}"
  URL="https://download.blender.org/release/Blender${SERIES}/blender-${BLENDER_VERSION}-linux-x64.tar.xz"
  if curl -fsSL "$URL" -o /tmp/blender.tar.xz; then
    tar -xf /tmp/blender.tar.xz -C /opt
    ln -sf "/opt/blender-${BLENDER_VERSION}-linux-x64/blender" /usr/local/bin/blender
    rm -f /tmp/blender.tar.xz
  else
    echo "tarball download failed ($URL); trying snap"
    snap install blender --classic
  fi
fi
blender -b --factory-startup --python-expr "import bpy; print('Blender OK', bpy.app.version_string)" 2>/dev/null | grep "Blender OK"

echo "== CAD tools venv (ezdxf, shapely)"
sudo -u "${SUDO_USER:-root}" python3 -m venv "$REPO/.venv-cad"
sudo -u "${SUDO_USER:-root}" "$REPO/.venv-cad/bin/pip" install -q -r "$REPO/cad/requirements.txt"

echo "== 3D tools (glTF-Transform, meshoptimizer)"
(cd "$REPO/tools" && sudo -u "${SUDO_USER:-root}" npm ci --no-audit --no-fund)

if [ "${ENABLE_UFW:-0}" = 1 ]; then
  echo "== firewall"
  apt-get install -y ufw
  ufw allow OpenSSH            # keep SSH open BEFORE enabling (change if SSH runs on another port)
  ufw allow "${WEB_PORT:-8088}/tcp"
  ufw allow 8089/tcp           # Medhanialem Mall app (scripts/project.sh medhanialem)
  ufw allow 80/tcp
  ufw allow 443/tcp
  ufw --force enable
fi

echo
echo "Bootstrap done: $(docker --version) · node $(node -v) · $(blender --version 2>/dev/null | head -1)"
echo "Log out and back in (docker group), then: scripts/gen_env.sh && docker compose up -d --build"
