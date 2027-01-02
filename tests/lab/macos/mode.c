// mode W H : lists modes, sets the HiDPI mode W x H points for good
#include <ApplicationServices/ApplicationServices.h>
int main(int c, char **v) {
  const void *k[] = {kCGDisplayShowDuplicateLowResolutionModes};
  const void *x[] = {kCFBooleanTrue};
  CFDictionaryRef o = CFDictionaryCreate(0, k, x, 1, &kCFTypeDictionaryKeyCallBacks, &kCFTypeDictionaryValueCallBacks);
  CGDirectDisplayID d = CGMainDisplayID();
  CFArrayRef a = CGDisplayCopyAllDisplayModes(d, o);
  CGDisplayModeRef b = 0;
  for (int i = 0; i < CFArrayGetCount(a); i++) {
    CGDisplayModeRef m = (void *)CFArrayGetValueAtIndex(a, i);
    printf("%zux%zu(%zu) ", CGDisplayModeGetWidth(m), CGDisplayModeGetHeight(m), CGDisplayModeGetPixelWidth(m));
    if (c > 2 && CGDisplayModeGetWidth(m) == atoi(v[1]) && CGDisplayModeGetHeight(m) == atoi(v[2]) &&
        (!b || CGDisplayModeGetPixelWidth(m) > CGDisplayModeGetPixelWidth(b)))
      b = m;
  }
  puts("");
  if (b) {
    CGDisplayConfigRef g;
    CGBeginDisplayConfiguration(&g);
    CGConfigureDisplayWithDisplayMode(g, d, b, 0);
    printf("set %d\n", CGCompleteDisplayConfiguration(g, kCGConfigurePermanently));
  }
}
