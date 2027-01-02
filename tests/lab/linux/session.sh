# session.sh x11|wayland: (in the guest) logs in again with that kind of session, screen 1680x1050, microphone on
w=true; [ "$1" = x11 ] && w=false
sudo sed -i "s/^WaylandEnable=.*/WaylandEnable=$w/" /etc/gdm3/custom.conf
sudo chmod 666 /dev/uinput; pkill -x bloodhush; sudo systemctl stop gdm3; for k in $(seq 50); do pgrep -u admin -x gnome-shell >/dev/null || break; sleep .1; done
sudo sed -i '/^SessionType=/d; /^Session=/d' /var/lib/AccountsService/users/admin; sudo sed -i "s/^\[User\]/[User]\nSession=$([ "$1" = x11 ] && echo ubuntu-xorg || echo ubuntu-wayland)/" /var/lib/AccountsService/users/admin; sudo systemctl restart accounts-daemon
sudo systemctl start gdm3; unset DISPLAY WAYLAND_DISPLAY XDG_SESSION_TYPE; export XDG_RUNTIME_DIR=/run/user/1000 DBUS_SESSION_BUS_ADDRESS=unix:path=/run/user/1000/bus
for k in $(seq 100); do sleep .2; gdbus call --session -d org.gnome.Shell -o /org/gnome/Shell -m org.freedesktop.DBus.Properties.Get org.gnome.Shell ShellVersion >/dev/null 2>&1 && break; done; sleep 1.5
. ~/deskrun.sh; echo "session $XDG_SESSION_TYPE"; python3 ~/setres.py 1680 1050 1; gsettings set org.gnome.desktop.session idle-delay 0; gsettings set org.gnome.desktop.screensaver lock-enabled false
# The microphone: a null sink has a clock of its own. (A pw-loopback stands still while nobody records, and a clip that is not over then goes on inside the next dictation.)
pkill -x pw-play; systemctl --user stop qamic micalive 2>/dev/null; if ! pactl list short sinks | grep -q qa_sink; then pactl load-module module-null-sink sink_name=qa_sink sink_properties=device.description=QA-Speaker >/dev/null; pactl load-module module-remap-source master=qa_sink.monitor source_name=qa_mic source_properties=device.description=QA-Microphone >/dev/null; fi
for k in $(seq 20); do pactl set-default-source qa_mic 2>/dev/null && break; sleep .2; done; pactl set-default-sink "$(pactl list short sinks | awk '!/qa_sink/{print $2;exit}')"; echo "microphone $(pactl get-default-source), loudspeaker $(pactl get-default-sink)"
