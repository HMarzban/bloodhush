. ~/deskrun.sh; u=$1; shift
systemd-run --user --quiet --collect --unit=app-$u-$RANDOM "$@"
