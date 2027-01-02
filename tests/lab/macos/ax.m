// ax PID : value of the focused text element of an app (read only)
#import <Cocoa/Cocoa.h>
int main(int c, char **v) {
  @autoreleasepool {
    printf("front %s trusted %d\n", NSWorkspace.sharedWorkspace.frontmostApplication.bundleIdentifier.UTF8String,
           AXIsProcessTrusted());
    AXUIElementRef a = AXUIElementCreateApplication(atoi(v[1]));
    CFTypeRef f = 0, val = 0;
    AXUIElementCopyAttributeValue(a, kAXFocusedUIElementAttribute, &f);
    if (f) {
      AXUIElementCopyAttributeValue(f, kAXValueAttribute, &val);
      printf("%s\n", [(__bridge id)val description].UTF8String);
    } else
      puts("no focus");
  }
}
