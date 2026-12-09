#import <Foundation/Foundation.h>
#import <Capacitor/Capacitor.h>
#if __has_include("App-Swift.h")
#import "App-Swift.h"
#else
@interface NativeMidiPlugin : CAPPlugin
@end
#endif

CAP_PLUGIN(NativeMidiPlugin, "NativeMidi",
    CAP_PLUGIN_METHOD(getDevices, CAPPluginReturnPromise);
    CAP_PLUGIN_METHOD(listDevices, CAPPluginReturnPromise);
    CAP_PLUGIN_METHOD(sendRaw, CAPPluginReturnPromise);
    CAP_PLUGIN_METHOD(sendCommand, CAPPluginReturnPromise);
    CAP_PLUGIN_METHOD(sendMidi, CAPPluginReturnPromise);
    CAP_PLUGIN_METHOD(openBluetoothMidiDialog, CAPPluginReturnPromise);
)
