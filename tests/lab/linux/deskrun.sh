# in the guest: . ~/deskrun.sh  -> the environment of the running desktop session
export XDG_RUNTIME_DIR=/run/user/1000 DBUS_SESSION_BUS_ADDRESS=unix:path=/run/user/1000/bus
for v in $(tr '\0' '\n' < /proc/$(pgrep -n -u admin gnome-session-b || pgrep -n -u admin xfce4-session || pgrep -n -u admin gnome-shell)/environ | grep -E '^(DISPLAY|WAYLAND_DISPLAY|XAUTHORITY|XDG_SESSION_TYPE|XDG_CURRENT_DESKTOP)='); do export "$v"; done
eval "$(systemctl --user show-environment | grep -E '^(DISPLAY|WAYLAND_DISPLAY|XAUTHORITY|XDG_SESSION_TYPE|XDG_CURRENT_DESKTOP)=' | sed 's/^/export /')"
