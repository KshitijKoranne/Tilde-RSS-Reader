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

    /// An extension has no UIApplication.shared; the app object is further up
    /// the responder chain. Needs APPLICATION_EXTENSION_API_ONLY = NO.
    private func openApp(_ url: URL) {
        var responder: UIResponder? = self
        while let current = responder {
            if let app = current as? UIApplication {
                app.open(url, options: [:], completionHandler: nil)
                return
            }
            responder = current.next
        }
    }

    private func finish() {
        extensionContext?.completeRequest(returningItems: nil)
    }
}
