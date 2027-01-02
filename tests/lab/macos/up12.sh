# up12.sh : VM=name ; tools, clips, models, BlackHole, app and permissions into a fresh clone, all at once
source "$(dirname "$0")/q.sh"
gx "mkdir -p ~/.ssh ~/t; chmod 700 ~/.ssh; echo '$(cat $VMROOT/lab_key.pub)' >> ~/.ssh/authorized_keys; chmod 600 ~/.ssh/authorized_keys"
G 'mkdir -p ~/t'
tar c -C $T $(cd $T; ls *.m *.c *.sh *.py) | GT=60 G 'tar x -C ~/t'
(GT=110 G 'cd ~/t; cp "/Volumes/My Shared Files/share/audio/"*.wav .; for f in seq key ax cl clip mon micwatch ptr mode bh win taps; do [ -f $f.m ] && s=$f.m || s=$f.c; clang -w -fobjc-arc -x objective-c $s -o $f -framework Cocoa -framework CoreAudio -framework AVFoundation -framework ApplicationServices & done; wait; ls seq ax bh mon ptr mode win taps | wc -l') &
(G 'cd ~/t; i=1; for t in "The boats are back in the harbor." "Please send the letter tomorrow morning." "We will meet at the station." "The train was late again." "New line."; do say -v Samantha -o f$i.wav --data-format=LEI16@16000 "$t" & i=$((i+1)); done; wait; ls f?.wav | wc -l') &
(GT=170 G 'export PATH=/opt/homebrew/bin:$PATH; HOMEBREW_NO_AUTO_UPDATE=1 brew install --cask blackhole-2ch 2>&1 | tail -1; sudo killall coreaudiod; sleep 2') &
(GT=60 G 'M="$HOME/Library/Application Support/app.bloodhush.desktop/models"; mkdir -p "$M"; cp "/Volumes/My Shared Files/share/models/"* "$M/"; ditto "/Volumes/My Shared Files/share/${APP:-app}/Bloodhush.app" /Applications/Bloodhush.app; /Applications/Bloodhush.app/Contents/MacOS/bloodhush --version; codesign -dvv /Applications/Bloodhush.app 2>&1 | grep CDHash=') &
wait
gx './mode 1440 900 | tail -1; ./bh; defaults write com.apple.TextEdit NSShowAppCentricOpenPanelInsteadOfUntitledFile -bool false; defaults write -g NSAutomaticPeriodSubstitutionEnabled -bool false; osascript -e "set volume output volume 100"'
