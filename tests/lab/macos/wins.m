// wins PID : the windows of a program on the screen: layer, x y w h, alpha
#import <Cocoa/Cocoa.h>
int main(int c, char **v) {
  @autoreleasepool {
    for (NSDictionary *d in CFBridgingRelease(CGWindowListCopyWindowInfo(kCGWindowListOptionOnScreenOnly, 0)))
      if ([d[@"kCGWindowOwnerPID"] intValue] == atoi(v[1])) {
        CGRect r;
        CGRectMakeWithDictionaryRepresentation((CFDictionaryRef)d[@"kCGWindowBounds"], &r);
        printf("layer %d  %.0f %.0f %.0f %.0f  alpha %.2f\n", [d[@"kCGWindowLayer"] intValue], r.origin.x, r.origin.y,
               r.size.width, r.size.height, [d[@"kCGWindowAlpha"] doubleValue]);
      }
  }
}
