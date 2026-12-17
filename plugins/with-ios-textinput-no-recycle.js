/**
 * Disable Fabric view recycling on `RCTTextInputComponentView` on iOS (WH-596,
 * upstream `facebook/react-native#53050`).
 *
 * When Fabric recycles an `RCTTextInputComponentView`, UIKit AutoFill /
 * `oneTimeCode` sessions can cling to the reused `RCTUITextField` across
 * screens or sign-ins. Overriding `+[RCTTextInputComponentView shouldBeRecycled]`
 * to return `NO` via Objective-C runtime method replacement in `+load` prevents
 * TextInput view recycling without patching `node_modules`.
 *
 * Pure Objective-C (`Foundation` + `objc/runtime.h` only, zero `<React/...>` or
 * C++ headers) so prebuilt XCFrameworks in Expo SDK 58 / React Native 0.88.2
 * compile cleanly without header or module-map coupling.
 *
 * `ios/` is generated and never committed.
 */
const { IOSConfig } = require('@expo/config-plugins');

const SOURCE_FILE_NAME = 'RCTTextInputNoRecycle.m';

const OBJC_SOURCE = `#import <Foundation/Foundation.h>
#import <objc/runtime.h>

// WH-596 / facebook/react-native#53050: disable Fabric view recycling on
// RCTTextInputComponentView so UIKit AutoFill / oneTimeCode sessions never
// reuse a recycled RCTUITextField across screens or sign-ins.
static BOOL wh_textInputShouldNotRecycle(id self, SEL _cmd)
{
  return NO;
}

@interface WHTextInputNoRecycleLoader : NSObject
@end

@implementation WHTextInputNoRecycleLoader

+ (void)load
{
  Class cls = NSClassFromString(@"RCTTextInputComponentView");
  if (!cls) {
    return;
  }
  Class metaClass = object_getClass(cls);
  if (!metaClass) {
    return;
  }
  SEL sel = NSSelectorFromString(@"shouldBeRecycled");
  class_replaceMethod(metaClass, sel, (IMP)wh_textInputShouldNotRecycle, "B@:");
}

@end
`;

function withIosTextInputNoRecycle(config) {
  return IOSConfig.XcodeProjectFile.withBuildSourceFile(config, {
    filePath: SOURCE_FILE_NAME,
    contents: OBJC_SOURCE,
    overwrite: true,
  });
}

module.exports = withIosTextInputNoRecycle;
module.exports.SOURCE_FILE_NAME = SOURCE_FILE_NAME;
module.exports.OBJC_SOURCE = OBJC_SOURCE;
