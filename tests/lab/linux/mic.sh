# mic.sh play CLIP: (in the guest) says it into the microphone that session.sh set up
. ~/deskrun.sh
[ "$1" = play ] && pw-play --target qa_sink "$2"
