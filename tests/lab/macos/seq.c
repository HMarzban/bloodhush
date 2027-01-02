// seq: exact sequences of made-up key events and sounds. d KC | u KC | h KC MS (holds it as a keyboard does: down,
// repeats after 400 ms every 33 ms, up) | p MS | play WAV (does not wait) | wait | t (prints the time)
#include <ApplicationServices/ApplicationServices.h>
#include <spawn.h>
#include <stdlib.h>
#include <string.h>
#include <sys/time.h>
#include <sys/wait.h>
#include <unistd.h>
extern char **environ;
static CGEventFlags fl(int k) {
  switch (k) {
  case 61:
    return kCGEventFlagMaskAlternate | 0x40;
  case 58:
    return kCGEventFlagMaskAlternate | 0x20;
  case 54:
    return kCGEventFlagMaskCommand | 0x10;
  case 55:
    return kCGEventFlagMaskCommand | 8;
  case 63:
    return kCGEventFlagMaskSecondaryFn;
  case 62:
    return kCGEventFlagMaskControl | 0x2000;
  case 59:
    return kCGEventFlagMaskControl | 1;
  case 60:
    return kCGEventFlagMaskShift | 4;
  case 56:
    return kCGEventFlagMaskShift | 2;
  }
  return 0;
}
static CGEventFlags held = 0;
static int rep = 0;
static void ev(int k, int dn) {
  CGEventSourceRef s = CGEventSourceCreate(kCGEventSourceStateHIDSystemState);
  CGEventRef e = CGEventCreateKeyboardEvent(s, k, dn);
  CGEventFlags f = fl(k);
  if (f) {
    held = dn ? held | f : held & ~f;
    CGEventSetType(e, kCGEventFlagsChanged);
    CGEventSetFlags(e, held | 0x100);
  } else
    CGEventSetFlags(e, held | (k >= 96 && k <= 126 ? kCGEventFlagMaskSecondaryFn : 0) | 0x100);
  if (rep)
    CGEventSetIntegerValueField(e, kCGKeyboardEventAutorepeat, 1);
  CGEventPost(kCGHIDEventTap, e);
  CFRelease(e);
  CFRelease(s);
}
int main(int c, char **v) {
  pid_t p[32];
  int n = 0;
  struct timeval t;
  for (int i = 1; i < c; i++) {
    char *o = v[i];
    if (!strcmp(o, "d"))
      ev(atoi(v[++i]), 1);
    else if (!strcmp(o, "u"))
      ev(atoi(v[++i]), 0);
    else if (!strcmp(o, "h")) {
      int k = atoi(v[++i]), ms = atoi(v[++i]), t = 400;
      ev(k, 1);
      usleep((ms < t ? ms : t) * 1000);
      for (rep = 1; t < ms; t += 33) {
        ev(k, 1);
        usleep(33000);
      }
      rep = 0;
      ev(k, 0);
    } else if (!strcmp(o, "p"))
      usleep(atoi(v[++i]) * 1000);
    else if (!strcmp(o, "play")) {
      char *a[] = {"afplay", v[++i], 0};
      posix_spawn(&p[n++], "/usr/bin/afplay", 0, 0, a, environ);
    } else if (!strcmp(o, "wait")) {
      while (n)
        waitpid(p[--n], 0, 0);
    } else if (!strcmp(o, "t")) {
      gettimeofday(&t, 0);
      printf("%ld.%03d ", t.tv_sec % 100000, (int)t.tv_usec / 1000);
    }
  }
  usleep(30000);
  puts("");
  return 0;
}
