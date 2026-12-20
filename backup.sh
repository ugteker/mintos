#!/bin/bash
# Tägliche Sicherung (unverschlüsselt) der Bot-Konfiguration, Profile und Signal-Schlüssel
set -euo pipefail
umask 077
DEST=/mnt/local/backup-mintos
mkdir -p "$DEST"
chmod 700 "$DEST" 2>/dev/null || true
F="$DEST/mintos-$(date +%F_%H%M).tar.gz"
cd "$HOME"
tar czf "$F.tmp" \
  --exclude='bot/node_modules' --exclude='bot/index' --exclude='bot/__pycache__' --exclude='*.bak-*' \
  --exclude='profile/*/inbox' --exclude='profile/*/tmp' \
  .local/share/signal-cli bot profile reports AGENTS.md .config/systemd/user 2>/dev/null
mv "$F.tmp" "$F"
ls -1t "$DEST"/mintos-*.tar.gz | tail -n +15 | xargs -r rm -f
echo "ok $F $(du -h "$F" | cut -f1)"
