#!/usr/bin/env bash
# Morgenbriefing, nur lesend. Schreibt nach ~/reports/JJJJ-MM-TT-briefing.md
set -u
DIR="$HOME/reports"
DAY="$(date +%F)"
OUT="$DIR/$DAY-briefing.md"
TMP="$DIR/.$DAY-briefing.tmp"
mkdir -p "$DIR"

warn=()

{
  echo "# Briefing $(date '+%d.%m.%Y, %H:%M')"
  echo

  echo "## Container"
  while IFS='|' read -r name status; do
    [ -z "$name" ] && continue
    case "$name" in homeassistant-old) continue ;; esac
    case "$status" in
      Up*unhealthy*) icon="[!]"; warn+=("Container $name ist unhealthy") ;;
      Up*) icon="[ok]" ;;
      *) icon="[!]"; warn+=("Container $name läuft nicht: $status") ;;
    esac
    echo "- $icon $name: $status"
  done < <(docker ps -a --format '{{.Names}}|{{.Status}}' 2>/dev/null)
  echo

  echo "## Speicherplatz"
  while read -r target size used pcent; do
    p="${pcent%\%}"
    flag="[ok]"
    if [ "$p" -ge 90 ] 2>/dev/null; then flag="[!]"; warn+=("$target ist zu ${p}% voll")
    elif [ "$p" -ge 80 ] 2>/dev/null; then flag="[!]"; warn+=("$target ist zu ${p}% voll (Warnstufe)"); fi
    echo "- $flag $target: $used von $size belegt ($pcent)"
  done < <(df -h --output=target,size,used,pcent / /mnt/usb2 /mnt/local 2>/dev/null | tail -n +2)
  echo

  echo "## System"
  read -r l1 l5 l15 _ < /proc/loadavg
  cores="$(nproc)"
  echo "- Last (1/5/15 min): $l1 / $l5 / $l15 bei $cores Kernen"
  if awk -v l="$l15" -v c="$cores" 'BEGIN{exit !(l > 2*c)}'; then
    warn+=("Hohe Last (15 min: $l15 bei $cores Kernen); Immich-Warteschlangen prüfen")
  fi
  mem_avail="$(awk '/MemAvailable/{printf "%.1f", $2/1048576}' /proc/meminfo)"
  mem_total="$(awk '/MemTotal/{printf "%.1f", $2/1048576}' /proc/meminfo)"
  echo "- Arbeitsspeicher frei: $mem_avail GiB von $mem_total GiB"
  if awk -v m="$mem_avail" 'BEGIN{exit !(m < 0.5)}'; then warn+=("Wenig freier Arbeitsspeicher ($mem_avail GiB)"); fi
  echo "- Laufzeit: $(uptime -p)"
  echo

  echo "## Größte CPU-Verbraucher (Container)"
  docker stats --no-stream --format '{{.CPUPerc}}|{{.Name}}|{{.MemUsage}}' 2>/dev/null \
    | sort -t'|' -k1 -rn | head -3 \
    | awk -F'|' '{printf "- %s: %s CPU, %s\n", $2, $1, $3}'
  echo

  echo "## Zu beachten"
  if [ "${#warn[@]}" -eq 0 ]; then
    echo "- Nichts Auffälliges."
  else
    for w in "${warn[@]}"; do echo "- $w"; done
  fi
  echo
  echo "_Noch nicht enthalten: Energiewerte, Immich-Warteschlangen, E-Mail, Kalender._"
} > "$TMP"

if [ -n "${BRIEFING_STDOUT:-}" ]; then
  cat "$TMP"
  rm -f "$TMP"
  exit 0
fi

mv "$TMP" "$OUT"
echo "Bericht geschrieben: $OUT"
