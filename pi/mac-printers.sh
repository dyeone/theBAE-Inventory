#!/usr/bin/env bash
# mac-printers.sh — add the printer station's two label printers to this Mac,
# so a label bought on another website (UPS, USPS, Pirate Ship, …) prints
# straight from the Mac's print dialog:
#
#   Shipping label 4x6 (printer station)  → the Pi's Shipping_label printer
#   Small label 2x1 (printer station)     → the Pi's Box_labels printer
#
# The Mac turns the page into the printer's own language with the D530 Pro
# driver it already has (Phomemo "LabelPrinter" package) and sends the result
# over the network to the Pi, which passes it to the printer untouched. The Mac
# has to be on the same network as the Pi.
#
# Usage:  bash pi/mac-printers.sh              find the Pi by name
#         bash pi/mac-printers.sh 10.0.0.20    use this address for the Pi
#
# Run it again any time (e.g. the Pi got a new address) — it updates the two
# printers in place.

set -euo pipefail

PI_NAME=thebae-printer.local
PPD="/Library/Printers/PPDs/Contents/Resources/D530 Pro.ppd"

say()  { printf '%s\n' "$*"; }
fail() { printf '\n✗ %s\n' "$*" >&2; exit 1; }

[ "$(uname)" = Darwin ] || fail "This is for a Mac. (On the Pi, use: sudo thebae-printers)"
[ -f "$PPD" ] || fail "The D530 Pro driver isn't installed on this Mac. Install Phomemo's LabelPrinter driver for the D530 Pro, then run this again."

# The Pi's address: given, or looked up by name. The address goes into the
# printer settings because looking the name up over Wi-Fi can fail for minutes
# at a time, which would hold labels in the queue.
PI_ADDR="${1:-}"
if [ -z "$PI_ADDR" ]; then
  say "→ Looking for the printer station ($PI_NAME)"
  for _ in 1 2 3 4 5; do
    PI_ADDR=$(dscacheutil -q host -a name "$PI_NAME" 2>/dev/null | awk '/^ip_address:/ {print $2; exit}')
    [ -n "$PI_ADDR" ] && break
    sleep 2
  done
  if [ -z "$PI_ADDR" ]; then
    PI_ADDR=$(arp -a 2>/dev/null | awk -v n="${PI_NAME%.local}" '$1 == n || $1 == n".local" {gsub(/[()]/, "", $2); print $2; exit}')
  fi
  [ -n "$PI_ADDR" ] || fail "Couldn't find $PI_NAME on this network. Is the Mac on the same Wi-Fi as the Pi? You can also give the Pi's address:  bash pi/mac-printers.sh 10.x.x.x"
fi
say "  printer station at $PI_ADDR"

nc -z -G 4 "$PI_ADDR" 631 2>/dev/null \
  || fail "The printer station at $PI_ADDR doesn't accept print jobs from the network yet. On the Pi run:  sudo thebae-printers --share"

add_printer() { # name pi-queue description options…
  local name=$1 queue=$2 desc=$3; shift 3
  lpadmin -p "$name" -E -v "ipp://$PI_ADDR:631/printers/$queue" -P "$PPD" \
    -D "$desc" -L "theBAE printer station" -o printer-is-shared=false "$@" 2>&1 \
    | grep -v 'deprecated' || true
  lpstat -p "$name" >/dev/null 2>&1 || fail "Couldn't add \"$desc\" (lpadmin needs an admin account — try: sudo bash pi/mac-printers.sh $PI_ADDR)"
  say "  ✓ $desc"
}

say "→ Adding the printers"
# Darkness 2 matches the Pi's own SHIPPING_DENSITY: darker settings make dense
# carrier labels stall half way.
add_printer theBAE_Shipping_Label Shipping_label "Shipping label 4x6 (printer station)" -o PageSize=w288h432 -o Darkness=2
add_printer theBAE_Small_Label Box_labels "Small label 2x1 (printer station)" -o PageSize=w144h72

say ""
say "Done. To print a label you bought on another website: when you buy it, pick"
say "the 4x6 (thermal / label printer) format; open the label, press ⌘P, choose"
say "\"Shipping label 4x6 (printer station)\" and print."
