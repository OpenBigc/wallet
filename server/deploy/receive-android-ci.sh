#!/usr/bin/env bash
set -euo pipefail
umask 077

request='^wallet-android-release ([1-9][0-9]{0,9}) ([0-9]+\.[0-9]+\.[0-9]+-debug) ([a-f0-9]{64}) ([1-9][0-9]{0,8})$'
if [[ $(id -u) != 0 || ! ${SSH_ORIGINAL_COMMAND:-} =~ $request ]]; then
    echo '无效的 Android 发布请求' >&2
    exit 64
fi

version_code=${BASH_REMATCH[1]}
version_name=${BASH_REMATCH[2]}
sha256=${BASH_REMATCH[3]}
size=${BASH_REMATCH[4]}
if (( version_code > 2100000000 || size > 200 * 1024 * 1024 )); then
    echo 'Android 发布版本号或安装包大小超出范围' >&2
    exit 65
fi

apk=$(mktemp /var/tmp/wallet-android-ci.XXXXXXXX)
trap 'rm -f -- "$apk"' EXIT
timeout 180 head -c "$((size + 1))" > "$apk"
test "$(wc -c < "$apk")" -eq "$size"
printf '%s  %s\n' "$sha256" "$apk" | sha256sum --check --status
/usr/local/libexec/wallet-publish-update "$apk" "$version_code" "$version_name"
