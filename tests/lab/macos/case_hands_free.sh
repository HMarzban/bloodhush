# guest: hf.sh : the other default chords with TextEdit in front: what do they write into the text?
cd ~/t; te(){ ./ax $(pgrep -x TextEdit) | tail -n +2 | tr '\n' '|'; }; (open -a TextEdit &); sleep .7; python3 ui.py k cmd+a k delete
ch(){ ./seq d 58 p 30 d 56 p 30 d $1 p 60 u $1 p 30 u 56 p 30 u 58 p ${2:-500} >/dev/null; }
ch 2; ./seq play f2.wav wait p 300 >/dev/null; ch 2 1500; echo "Hands-Free (left Option+Shift+D) on and off: [$(te)]"
