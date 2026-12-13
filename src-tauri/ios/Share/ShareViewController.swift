import UIKit
import UniformTypeIdentifiers

/// Safari's share sheet → Tilde. Hands the page's address to the app as
/// tilde://add?url=…, and the app finds the feed and follows it, the same as
/// pasting the address into Add a feed. Nothing is stored here.
final class ShareViewController: UIViewController {
    override func viewDidAppear(_ animated: Bool) {
        super.viewDidAppear(animated)
        let attachments = (extensionContext?.inputItems as? [NSExtensionItem] ?? []).flatMap { $0.attachments ?? [] }
        guard let page = attachments.first(where: { $0.hasItemConformingToTypeIdentifier(UTType.url.identifier) }) else {
            return finish()
        }
        page.loadItem(forTypeIdentifier: UTType.url.identifier) { item, _ in
            DispatchQueue.main.async {
                var link = URLComponents(string: "tilde://add")!
                if let url = item as? URL {
                    link.queryItems = [URLQueryItem(name: "url", value: url.absoluteString)]
                    self.openApp(link.url!)
                }
                self.finish()
            }
        }
    }

    /// An extension may not call UIApplication's open(_:) directly, but the
    /// app object is up the responder chain and still answers the message.
    private func openApp(_ url: URL) {
        typealias Open = @convention(c) (AnyObject, Selector, NSURL, NSDictionary, AnyObject?) -> Void
        let open = NSSelectorFromString("openURL:options:completionHandler:")
        var responder: UIResponder? = self
        while let current = responder {
            if current.responds(to: open), current.isKind(of: UIApplication.self) {
                unsafeBitCast(current.method(for: open), to: Open.self)(current, open, url as NSURL, [:] as NSDictionary, nil)
                return
            }
            responder = current.next
        }
    }

    private func finish() {
        extensionContext?.completeRequest(returningItems: nil)
    }
}
