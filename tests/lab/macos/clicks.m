// clicks FILE : a grey window over the whole screen, below the floating display; writes every mouse press it gets into
// FILE ("x y" in points from the top left). Does not come to the front by itself
#import <Cocoa/Cocoa.h>
@interface V : NSView
@end
static FILE *f;
@implementation V
- (BOOL)acceptsFirstMouse:(NSEvent *)e {
  return YES;
}
- (void)mouseDown:(NSEvent *)e {
  NSPoint p = NSEvent.mouseLocation;
  fprintf(f, "%.0f %.0f\n", p.x, NSScreen.screens[0].frame.size.height - p.y);
  fflush(f);
}
- (void)drawRect:(NSRect)r {
  [[NSColor colorWithWhite:.55 alpha:1] setFill];
  NSRectFill(r);
}
@end
int main(int c, char **v) {
  @autoreleasepool {
    f = fopen(v[1], "w");
    [NSApplication sharedApplication];
    NSApp.activationPolicy = NSApplicationActivationPolicyAccessory;
    NSWindow *w = [[NSWindow alloc] initWithContentRect:NSScreen.screens[0].frame
                                              styleMask:NSWindowStyleMaskBorderless
                                                backing:NSBackingStoreBuffered
                                                  defer:NO];
    w.contentView = [V new];
    w.level = NSNormalWindowLevel;
    [w orderFrontRegardless];
    [NSApp run];
  }
}
