// micwatch SEC : every 0.5 s one line: time, screen locked, display asleep, does the Bloodhush process take sound in
// (CoreAudio's own list), other processes that do
#import <CoreAudio/CoreAudio.h>
#import <CoreGraphics/CoreGraphics.h>
#import <Foundation/Foundation.h>
static UInt32 u32(AudioObjectID o, AudioObjectPropertySelector s) {
  AudioObjectPropertyAddress a = {s, kAudioObjectPropertyScopeGlobal, 0};
  UInt32 v = 0, n = 4;
  return AudioObjectGetPropertyData(o, &a, 0, 0, &n, &v) ? 0 : v;
}
int main(int c, char **v) {
  @autoreleasepool {
    NSDateFormatter *f = [NSDateFormatter new];
    f.dateFormat = @"HH:mm:ss.S";
    for (int i = 0; i < atoi(v[1]) * 2; i++) {
      @autoreleasepool {
        NSDictionary *d = CFBridgingRelease(CGSessionCopyCurrentDictionary());
        AudioObjectPropertyAddress a = {kAudioHardwarePropertyProcessObjectList, kAudioObjectPropertyScopeGlobal, 0};
        UInt32 n = 0;
        AudioObjectGetPropertyDataSize(kAudioObjectSystemObject, &a, 0, 0, &n);
        AudioObjectID ids[256];
        if (n > sizeof ids)
          n = sizeof ids;
        AudioObjectGetPropertyData(kAudioObjectSystemObject, &a, 0, 0, &n, ids);
        BOOL us = NO;
        NSMutableString *other = [NSMutableString string];
        for (UInt32 k = 0; k < n / 4; k++) {
          if (!u32(ids[k], kAudioProcessPropertyIsRunningInput))
            continue;
          CFStringRef b = 0;
          UInt32 m = sizeof b;
          AudioObjectPropertyAddress ba = {kAudioProcessPropertyBundleID, kAudioObjectPropertyScopeGlobal, 0};
          AudioObjectGetPropertyData(ids[k], &ba, 0, 0, &m, &b);
          NSString *s = CFBridgingRelease(b);
          if ([s containsString:@"bloodhush"])
            us = YES;
          else
            [other appendFormat:@" %@", s];
        }
        printf("%s locked=%d display_asleep=%d MIC=%s%s\n", [f stringFromDate:[NSDate date]].UTF8String,
               [d[@"CGSSessionScreenIsLocked"] intValue], CGDisplayIsAsleep(CGMainDisplayID()), us ? "ON" : "off",
               other.UTF8String);
        fflush(stdout);
      }
      usleep(500000);
    }
  }
  return 0;
}
