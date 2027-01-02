. ~/deskrun.sh
case $1 in
on) systemd-run --user --quiet --unit=qamic pw-loopback --capture-props='media.class=Audio/Sink node.name=qa_sink node.description=QA-Speaker' --playback-props='media.class=Audio/Source node.name=qa_mic node.description=QA-Microphone'; sleep 1
  ID=$(pw-dump | python3 -c "import json,sys;[print(o['id']) for o in json.load(sys.stdin) if (o.get('info') or {}).get('props',{}).get('node.name')=='qa_mic']"); wpctl set-default $ID; wpctl status | sed -n '/Sinks/,/Streams/p' | head -14;;
off) systemctl --user stop qamic;;
play) pw-play --target qa_sink "$2";;
esac
