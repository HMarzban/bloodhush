# guest: repeat2.sh : Option+Shift+D held 1.5 s with repeats, 3 times: the page gets nothing and the recording starts once (microphone on); pressed again, the text comes
. ~/t/lib.sh; L=~/t/send.log; pgrep -f srv.py >/dev/null || { nohup python3 srv.py >/dev/null 2>&1 </dev/null & sleep .5; }; sw_vers -productVersion; (open -a Safari &); sleep 1; python3 ui.py k cmd+r p 1.2
g(){ cut -d' ' -f2- $L | grep -vE '^KEY (Alt|v|Shift) ' | uniq -c | sed 's/^ *//' | tr '\n' ';'; }
[ "$(mic)" = MIC=ON ] && ./seq d 53 p 60 u 53 p 400 >/dev/null # a recording that still runs would turn the result round
for i in 1 2 3; do : > $L; ./seq d 58 p 30 d 56 p 30 h 2 1500 p 30 u 56 p 30 u 58 p 200 >/dev/null; a=$(mic); b=$(g); ./seq play f4.wav wait p 150 d 58 p 30 d 56 p 30 d 2 p 60 u 2 p 30 u 56 p 30 u 58 p 1200 >/dev/null; echo "Option+Shift+D held 1.5 s, try $i: $a, page got [$b]; after the second press: $(g) $(mic)"; python3 ui.py k cmd+a k delete; done
