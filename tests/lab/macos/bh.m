// bh : make BlackHole 2ch the default input and output
#import <CoreAudio/CoreAudio.h>
#import <Foundation/Foundation.h>
int main(void) {
  @autoreleasepool {
    AudioObjectPropertyAddress a = {kAudioHardwarePropertyTranslateUIDToDevice, kAudioObjectPropertyScopeGlobal, 0};
    CFStringRef c = CFSTR("BlackHole2ch_UID");
    AudioDeviceID d = 0;
    UInt32 s = 4;
    AudioObjectGetPropertyData(1, &a, sizeof c, &c, &s, &d);
    for (int i = 0; i < 3; i++) {
      AudioObjectPropertyAddress p = {(UInt32[]){kAudioHardwarePropertyDefaultInputDevice,
                                                 kAudioHardwarePropertyDefaultOutputDevice,
                                                 kAudioHardwarePropertyDefaultSystemOutputDevice}[i],
                                      kAudioObjectPropertyScopeGlobal, 0};
      printf("%d ", (int)AudioObjectSetPropertyData(1, &p, 0, 0, 4, &d));
    }
    printf("device %u\n", d);
  }
}
