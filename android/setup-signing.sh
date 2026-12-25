#!/usr/bin/env bash
# Make the key that signs the Android app, and tell the website about it.
#
#   setup-signing.sh                 make a key (once, ever: keep a copy of it)
#   setup-signing.sh --trust <SHA-256 fingerprint>
#                                    also trust another, such as Google Play's own
#
# The website lists the app's keys in /.well-known/assetlinks.json. Until the
# deployed site lists the right one, the app shows the browser's address bar.
set -euo pipefail
cd "$(dirname "$0")"

LINKS=../frontend/public/.well-known/assetlinks.json
KEY="$PWD/transit-live.jks"

trust() { # fingerprint
  python3 - "$LINKS" "$1" <<'PY'
import json, re, sys
path, fingerprint = sys.argv[1], sys.argv[2].strip().upper()
if not re.fullmatch(r"([0-9A-F]{2}:){31}[0-9A-F]{2}", fingerprint):
    sys.exit(f"Not a SHA-256 fingerprint: {fingerprint}")
links = json.load(open(path))
target = links[0]["target"]
if fingerprint not in target["sha256_cert_fingerprints"]:
    target["sha256_cert_fingerprints"].append(fingerprint)
    with open(path, "w") as f:
        f.write(json.dumps(links, indent=2) + "\n")
print(f"The website now trusts {fingerprint}")
PY
  echo "Commit and deploy $(basename "$LINKS") for it to take effect."
}

if [ "${1:-}" = --trust ]; then
  trust "${2:?usage: setup-signing.sh --trust <fingerprint>}"
  exit
fi

command -v keytool >/dev/null || { echo "keytool is missing: install Java or Android Studio first"; exit 1; }
if [ -e "$KEY" ]; then
  echo "There is already a key at $KEY. Android only accepts updates signed with the same one."
  exit 1
fi

read -rsp "Choose a password for the key (6 characters or more): " PASSWORD; echo
[ "${#PASSWORD}" -ge 6 ] || { echo "Too short"; exit 1; }
# Passed in the environment, so it never shows in the list of processes.
export PASSWORD
keytool -genkeypair -keystore "$KEY" -alias transit -keyalg RSA -keysize 4096 \
  -validity 10950 -dname "CN=Transit Live" -storepass:env PASSWORD -keypass:env PASSWORD
umask 077
cat > signing.properties <<EOF
storeFile=$KEY
storePassword=$(printf '%s' "$PASSWORD" | sed 's/\\/\\\\/g')
keyAlias=transit
EOF
trust "$(keytool -list -v -keystore "$KEY" -alias transit -storepass:env PASSWORD |
  sed -n 's/.*SHA256: \([0-9A-F:]*\).*/\1/p' | head -1)"
echo
echo "Back up transit-live.jks and its password somewhere safe. Neither is in git."
