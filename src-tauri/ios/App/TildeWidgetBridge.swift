import Foundation
import WidgetKit

/// The app's half of the Home Screen widget. Rust calls `save:` through the
/// Objective-C runtime (WidgetKit is Swift only), so there is no link-time
/// symbol to keep in step. The widget reads the same key from the same group.
@objc(TildeWidgetBridge)
final class TildeWidgetBridge: NSObject {
    @objc static func save(_ json: String) {
        UserDefaults(suiteName: "group.in.kjrlabs.tilde")?.set(json, forKey: "widget")
        WidgetCenter.shared.reloadAllTimelines()
    }
}
