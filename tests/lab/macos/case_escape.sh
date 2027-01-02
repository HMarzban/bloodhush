# guest: case_escape.sh [ROUNDS] : right Option tapped, Escape 70 to 1200 ms later: how often it reached the page in front.
# Right: never. Its last lines count the tries; "not a try" means that this program was held up itself
. ~/t/lib.sh; sw_vers -productVersion; [ -x escape ] || clang -w -fobjc-arc escape.m -o escape -framework Foundation -framework CoreAudio -framework ApplicationServices || exit 1
pgrep -f srv.py >/dev/null || { nohup python3 srv.py >/dev/null 2>&1 </dev/null & sleep .5; }; (open -a Safari http://127.0.0.1:8123/ &); sleep 2.5; : > ~/t/send.log
(while :; do afplay f2.wav; sleep .3; done) & talk=$!; ./escape "${1:-10}" 70 100 150 200 300 500 800 1200 | tee escape.txt; kill $talk; killall afplay 2>/dev/null
echo "the page got Escape $(grep -c 'KEY Escape' ~/t/send.log) times, not a try: $(grep -c 'not a try' escape.txt)"
