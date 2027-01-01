Bloodhush @VERSION@ for Linux (@ARCH@)
Say it out loud. It stays here.

On Ubuntu and Debian take the .deb instead: it brings everything the app needs.

Install, without sudo
---------------------
  ./install.sh

Bloodhush is then in your app menu. The files go to ~/.local/share/bloodhush.
To update, run install.sh of the newer version. Settings, languages and history stay.

The app needs
-------------
glibc @GLIBC@ or newer, WebKitGTK 4.1, GTK 3 and ALSA:
  Ubuntu, Debian   sudo apt install libwebkit2gtk-4.1-0 libasound2
  Fedora           sudo dnf install webkit2gtk4.1 alsa-lib
  Arch             sudo pacman -S webkit2gtk-4.1 alsa-lib

Remove
------
  ~/.local/share/bloodhush/install.sh --uninstall

Your settings, languages and texts stay in ~/.local/share/app.bloodhush.desktop
until you delete that folder.
