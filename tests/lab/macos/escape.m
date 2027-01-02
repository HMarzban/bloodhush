// escape ROUNDS MS... : taps right Option to start a dictation and presses Escape MS after that, in turns, and writes one
// line for each: was the microphone on just before, how long until it was off, and did Escape reach the app in front.
// That last listener hears what the apps get, behind every one that may keep a key. Escape that cancels must never be there.
#import <ApplicationServices/ApplicationServices.h>
#import <CoreAudio/CoreAudio.h>
#import <Foundation/Foundation.h>
#include <pthread.h>
#include <stdatomic.h>
#include <unistd.h>
static atomic_int reached;
static CFMachPortRef tap;
static uint64_t us(void) {
  return clock_gettime_nsec_np(CLOCK_UPTIME_RAW) / 1000;
}
static CGEventRef hear(CGEventTapProxy p, CGEventType t, CGEventRef e, void *u) {
  if (t != kCGEventKeyDown && t != kCGEventKeyUp)
    CGEventTapEnable(tap, true);
  else if (t == kCGEventKeyDown && CGEventGetIntegerValueField(e, kCGKeyboardEventKeycode) == 53)
    atomic_fetch_add(&reached, 1);
  return e;
}
static void *taps(void *x) {
  tap = CGEventTapCreate(kCGAnnotatedSessionEventTap, kCGTailAppendEventTap, kCGEventTapOptionListenOnly,
                         CGEventMaskBit(kCGEventKeyDown) | CGEventMaskBit(kCGEventKeyUp), hear, 0);
  if (!tap) {
    puts("no permission to listen");
    exit(1);
  }
  CFRunLoopAddSource(CFRunLoopGetCurrent(), CFMachPortCreateRunLoopSource(0, tap, 0), kCFRunLoopCommonModes);
  CFRunLoopRun();
  return 0;
}
static UInt32 number(AudioObjectID o, AudioObjectPropertySelector s) {
  AudioObjectPropertyAddress a = {s, kAudioObjectPropertyScopeGlobal, 0};
  UInt32 v = 0, n = 4;
  return AudioObjectGetPropertyData(o, &a, 0, 0, &n, &v) ? 0 : v;
}
static bool mic(void) {
  @autoreleasepool {
    AudioObjectPropertyAddress a = {kAudioHardwarePropertyProcessObjectList, kAudioObjectPropertyScopeGlobal, 0};
    AudioObjectID ids[256];
    UInt32 n = sizeof ids;
    AudioObjectGetPropertyData(kAudioObjectSystemObject, &a, 0, 0, &n, ids);
    for (UInt32 k = 0; k < n / 4; k++) {
      if (!number(ids[k], kAudioProcessPropertyIsRunningInput))
        continue;
      CFStringRef b = 0;
      UInt32 m = sizeof b;
      AudioObjectPropertyAddress ba = {kAudioProcessPropertyBundleID, kAudioObjectPropertyScopeGlobal, 0};
      AudioObjectGetPropertyData(ids[k], &ba, 0, 0, &m, &b);
      if ([CFBridgingRelease(b) containsString:@"bloodhush"])
        return true;
    }
    return false;
  }
}
static void key(int k, bool down) {
  CGEventSourceRef s = CGEventSourceCreate(kCGEventSourceStateHIDSystemState);
  CGEventRef e = CGEventCreateKeyboardEvent(s, k, down);
  if (k == 61) {
    CGEventSetType(e, kCGEventFlagsChanged);
    CGEventSetFlags(e, down ? kCGEventFlagMaskAlternate | 0x140 : 0x100);
  } else
    CGEventSetFlags(e, 0x100);
  CGEventPost(kCGHIDEventTap, e);
  CFRelease(e);
  CFRelease(s);
}
static void until(uint64_t t) {
  while (us() + 3000 < t)
    usleep(500);
  while (us() < t)
    ;
}
int main(int c, char **v) {
  pthread_t t;
  pthread_set_qos_class_self_np(QOS_CLASS_USER_INTERACTIVE, 0);
  pthread_create(&t, 0, taps, 0);
  usleep(300000);
  setvbuf(stdout, 0, _IOLBF, 0);
  int sum[32][4] = {{0}};
  for (int r = 0; r < atoi(v[1]); r++) {
    for (int d = 2; d < c && d < 32; d++) {
      int ms = atoi(v[d]);
      for (int w = 0; mic() && w < 100; w++) { // left over: not a try
        key(53, true), key(53, false);
        usleep(100000);
      }
      usleep(700000); // and no double tap with the one before
      atomic_store(&reached, 0);
      uint64_t from = us();
      key(61, true);
      until(from + 60000);
      key(61, false);
      uint64_t held = us() - from;
      until(from + ms * 1000 - 3000);
      bool on = mic();
      until(from + ms * 1000);
      uint64_t pressed = us();
      key(53, true);
      usleep(60000);
      key(53, false);
      int off = -1;
      for (int w = 0; w < 200; w++) { // it may still be opening: off for 300 ms is off
        static int quiet;
        quiet = mic() ? 0 : quiet + 1;
        if (quiet >= 30) {
          off = (int)((us() - pressed) / 1000) - 300;
          quiet = 0;
          break;
        }
        usleep(9000);
      }
      int got = atomic_load(&reached);
      if (held > 150000) { // on a busy Mac this program is late itself, and a tap became a hold: says nothing
        printf("%llu after %d ms: not a try, the tap took %llu ms\n", pressed, ms, held / 1000);
        continue;
      }
      printf("%llu after %d ms: mic before %s, off after %d ms, app got %d, tap %llu ms\n", pressed, ms, on ? "on" : "off", off, got, held / 1000);
      sum[d][0]++, sum[d][1] += on, sum[d][2] += got != 0, sum[d][3] += off < 0;
    }
  }
  for (int d = 2; d < c && d < 32; d++)
    printf("SUM after %s ms: tries %d, mic was on %d, Escape reached the app %d, did not stop %d\n", v[d], sum[d][0], sum[d][1], sum[d][2],
           sum[d][3]);
  return 0;
}
