#!/usr/bin/env bash
# on.sh GUEST session x11|wayland      logs in again with that kind of session, sets up the microphone and starts the app; once, before the cases
# on.sh GUEST CASE [arguments]         one case: on.sh my-guest pairs 0.5 5 tap
# (on the Mac) Brings this folder into the guest first, so what runs is what stands here. One at a time: a guest has one keyboard.
set -euo pipefail
here=$(cd "$(dirname "$0")" && pwd); lab=${LAB:?the folder with the guests: env.sh, ssh.sh}; guest=$1 what=$2; shift 2
COPYFILE_DISABLE=1 tar --no-xattrs -cf - -C "$here" . | "$lab/ssh.sh" "$guest" 'mkdir -p ~/qa ~/fin && tar xmf - -C ~/qa && cp ~/qa/{deskrun,open,mic}.sh ~/qa/setres.py ~/'
if [ "$what" = session ]; then
  # "new line", said alone by three voices of the Mac: not among the clips of the guest
  said=$(mktemp -d); for v in Samantha Karen Daniel; do say -v $v --data-format=LEI16@48000 -o "$said/nl-$v.wav" "new line"; done
  COPYFILE_DISABLE=1 tar --no-xattrs -cf - -C "$said" . | "$lab/ssh.sh" "$guest" 'tar xmf - -C ~/clips'; rm -r "$said"
  exec "$lab/ssh.sh" "$guest" "bash ~/qa/session.sh $1 && bash ~/open.sh bh /usr/bin/bloodhush && sleep 4"
fi
exec "$lab/ssh.sh" "$guest" ". ~/deskrun.sh; cd ~/fin; PYTHONPATH=~/qa flock -w 90 /tmp/desk.lock timeout -k 2 ${LIM:-300} python3 -u ~/qa/case_$what.py $*"
