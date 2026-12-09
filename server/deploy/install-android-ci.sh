#!/usr/bin/env bash
set -euo pipefail
test "$(id -u)" -eq 0
test "$#" -eq 1

IFS=' ' read -r key_type key_body _ < "$1"
test "$key_type" = ssh-ed25519
[[ $key_body =~ ^[A-Za-z0-9+/=]+$ ]]
ssh-keygen -lf "$1" >/dev/null

deploy_dir=$(dirname "$(realpath "$0")")
account=wallet-android-ci
account_home=/var/lib/wallet-android-ci
if ! id "$account" >/dev/null 2>&1; then
    useradd --system --home-dir "$account_home" --shell /bin/sh "$account"
fi
install -d -o root -g root -m 0755 "$account_home" "$account_home/.ssh" /usr/local/libexec
install -o root -g root -m 0755 "$deploy_dir/publish-update.sh" /usr/local/libexec/wallet-publish-update
install -o root -g root -m 0755 "$deploy_dir/receive-android-ci.sh" /usr/local/sbin/wallet-ci-publish-android

rules=$(mktemp)
trap 'rm -f -- "$rules"' EXIT
cat > "$rules" <<'SUDOERS'
Defaults:wallet-android-ci env_keep += "SSH_ORIGINAL_COMMAND"
wallet-android-ci ALL=(root) NOPASSWD: /usr/local/sbin/wallet-ci-publish-android ""
SUDOERS
visudo -cf "$rules"
install -o root -g root -m 0440 "$rules" /etc/sudoers.d/wallet-android-ci
printf 'restrict,command="sudo -n /usr/local/sbin/wallet-ci-publish-android" %s %s\n' \
    "$key_type" "$key_body" > "$rules"
install -o root -g root -m 0644 "$rules" "$account_home/.ssh/authorized_keys"
