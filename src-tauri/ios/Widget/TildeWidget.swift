import SwiftUI
import WidgetKit

/* Red Wire: the Home Screen widget. Full Tilde red, the newest unread headline
 * set large, the unread count beside it. The app writes a small snapshot of
 * its unread list to the shared App Group (see ios/App/TildeWidgetBridge.swift);
 * this side only reads it. Nothing here goes to the network. */

private let appGroup = "group.in.kjrlabs.tilde"
private let red = Color(red: 236 / 255, green: 48 / 255, blue: 19 / 255)
private let ink = Color(red: 32 / 255, green: 30 / 255, blue: 29 / 255)
/// Each headline holds the widget for this long before the next one takes over.
private let turn: TimeInterval = 20 * 60

struct Item: Codable, Hashable {
    let id: String
    let title: String
    let feed: String
    /// Published time, in milliseconds, as JavaScript keeps it.
    let at: Double
    var date: Date { Date(timeIntervalSince1970: at / 1000) }
    var link: URL {
        var c = URLComponents(string: "tilde://open")!
        c.queryItems = [URLQueryItem(name: "id", value: id)]
        return c.url!
    }
}

struct Snapshot: Codable {
    let count: Int
    let items: [Item]
}

struct Entry: TimelineEntry {
    let date: Date
    let count: Int
    let items: [Item]
    let index: Int

    var lead: Item? { items.isEmpty ? nil : items[index % items.count] }
    /// The stories after the lead, in order, wrapping round.
    func next(_ n: Int) -> [Item] {
        guard items.count > 1 else { return [] }
        return (1...min(n, items.count - 1)).map { items[(index + $0) % items.count] }
    }
    var countText: String { count > 999 ? "999+" : "\(count)" }
}

private let sample = Entry(date: .now, count: 23, items: [
    Item(id: "1", title: "What a comet's tail is really made of", feed: "Low Orbit", at: Date.now.timeIntervalSince1970 * 1000),
    Item(id: "2", title: "The boring stack is still winning", feed: "Plain Text", at: Date.now.addingTimeInterval(-3600).timeIntervalSince1970 * 1000),
    Item(id: "3", title: "The case for reading one thing at a time", feed: "Margin Notes", at: Date.now.addingTimeInterval(-7200).timeIntervalSince1970 * 1000),
], index: 0)

struct Provider: TimelineProvider {
    func placeholder(in context: Context) -> Entry { sample }

    func getSnapshot(in context: Context, completion: @escaping (Entry) -> Void) {
        let entry = load(at: .now, index: 0)
        completion(context.isPreview && entry.items.isEmpty ? sample : entry)
    }

    /// One entry per headline, so the widget turns through the newest few on
    /// its own without waking the app. Then it reads the snapshot again.
    func getTimeline(in context: Context, completion: @escaping (Timeline<Entry>) -> Void) {
        let now = Date.now
        let first = load(at: now, index: 0)
        let n = max(1, min(first.items.count, 4))
        let entries = (0..<n).map {
            Entry(date: now.addingTimeInterval(Double($0) * turn), count: first.count, items: first.items, index: $0)
        }
        completion(Timeline(entries: entries, policy: .after(now.addingTimeInterval(Double(n) * turn))))
    }

    private func load(at date: Date, index: Int) -> Entry {
        let json = UserDefaults(suiteName: appGroup)?.string(forKey: "widget")
        let snapshot = json.flatMap { try? JSONDecoder().decode(Snapshot.self, from: Data($0.utf8)) }
        return Entry(date: date, count: snapshot?.count ?? 0, items: snapshot?.items ?? [], index: index)
    }
}

/// The tilde from the app icon: two strokes, one rising, one falling.
struct Wave: Shape {
    func path(in r: CGRect) -> Path {
        let s = r.width / 32
        var p = Path()
        p.move(to: CGPoint(x: 3 * s, y: 21 * s))
        p.addCurve(to: CGPoint(x: 16 * s, y: 16 * s), control1: CGPoint(x: 6.5 * s, y: 11.5 * s), control2: CGPoint(x: 12.5 * s, y: 11.5 * s))
        p.addCurve(to: CGPoint(x: 29 * s, y: 11 * s), control1: CGPoint(x: 19.5 * s, y: 20.5 * s), control2: CGPoint(x: 25.5 * s, y: 20.5 * s))
        return p
    }
}

/* Archivo, the app's own face, in the three weights the widget uses. A glyph
 * Archivo lacks falls back to the system font on its own. */
extension Font {
    static func kicker(_ size: CGFloat = 10) -> Font { .custom("ArchivoSemiBold-SemiBold", size: size) }
    static func head(_ size: CGFloat) -> Font { .custom("ArchivoSemiBold-ExtraBold", size: size) }
    static func number(_ size: CGFloat) -> Font { .custom("ArchivoSemiBold-Black", size: size) }
}

private struct Kicker: View {
    let text: String
    var strong = false
    var body: some View {
        Text(text.uppercased())
            .font(strong ? .head(10) : .kicker(10))
            .tracking(1.5)
            .foregroundStyle(.white.opacity(strong ? 1 : 0.82))
            .lineLimit(1)
    }
}

private func time(_ item: Item) -> String {
    item.date.formatted(.dateTime.hour().minute())
}

struct WireView: View {
    @Environment(\.widgetFamily) private var family
    let entry: Entry

    var body: some View {
        content
            .foregroundStyle(.white)
            .widgetURL(entry.lead?.link ?? URL(string: "tilde://open")!)
            .containerBackground(for: .widget) {
                ZStack(alignment: family == .systemSmall ? .topLeading : .topTrailing) {
                    red
                    Wave()
                        .stroke(.white.opacity(0.14), lineWidth: wave.size * 5 / 32)
                        .frame(width: wave.size, height: wave.size)
                        .offset(x: wave.x, y: wave.y)
                }
            }
    }

    private var wave: (size: CGFloat, x: CGFloat, y: CGFloat) {
        switch family {
        case .systemSmall: (230, -30, 30)
        case .systemLarge: (420, 120, -150)
        default: (300, 70, -40)
        }
    }

    @ViewBuilder private var content: some View {
        switch family {
        case .systemSmall: small
        case .systemLarge: large
        default: medium
        }
    }

    private var small: some View {
        VStack(alignment: .leading, spacing: 0) {
            HStack {
                Kicker(text: "Tilde", strong: true)
                Spacer()
                if let lead = entry.lead { Kicker(text: time(lead)) }
            }
            Spacer(minLength: 0)
            Text(entry.countText)
                .font(.number(84))
                .tracking(-4)
                .lineLimit(1)
                .minimumScaleFactor(0.4)
                .widgetAccentable()
            Kicker(text: entry.count == 0 ? "All caught up" : "New to read")
                .padding(.top, 6)
        }
        .padding(15)
    }

    private var medium: some View {
        VStack(alignment: .leading, spacing: 0) {
            HStack {
                Kicker(text: entry.lead.map { "\($0.feed) · \(time($0))" } ?? "Tilde")
                Spacer(minLength: 8)
                Kicker(text: "\(entry.countText) unread", strong: true)
            }
            Spacer(minLength: 6)
            headline(24, lines: 3)
            Spacer(minLength: 6)
            HStack {
                dots
                Spacer(minLength: 8)
                if let next = entry.next(1).first { Kicker(text: "Up next · \(next.feed)") }
            }
        }
        .padding(16)
    }

    private var large: some View {
        VStack(alignment: .leading, spacing: 0) {
            VStack(alignment: .leading, spacing: 0) {
                HStack {
                    Kicker(text: "Tilde", strong: true)
                    Spacer()
                    Kicker(text: "\(entry.countText) unread")
                }
                Spacer(minLength: 8)
                if let lead = entry.lead { Kicker(text: "\(lead.feed) · \(time(lead))").padding(.bottom, 6) }
                headline(32, lines: 4)
            }
            .padding(16)
            .frame(maxHeight: .infinity, alignment: .top)

            let rest = entry.next(2)
            if !rest.isEmpty {
                VStack(alignment: .leading, spacing: 0) {
                    ForEach(Array(rest.enumerated()), id: \.element) { i, item in
                        if i > 0 { Rectangle().fill(ink.opacity(0.15)).frame(height: 1) }
                        Link(destination: item.link) {
                            VStack(alignment: .leading, spacing: 2) {
                                Text("\(item.feed) · \(time(item))".uppercased())
                                    .font(.head(8.5)).tracking(1.3).foregroundStyle(red).lineLimit(1)
                                Text(item.title)
                                    .font(.head(13.5)).foregroundStyle(ink).lineLimit(1)
                            }
                            .frame(maxWidth: .infinity, alignment: .leading)
                            .padding(.vertical, 7)
                        }
                    }
                }
                .padding(.horizontal, 16)
                .padding(.vertical, 6)
                .background(.white)
            }
        }
    }

    @ViewBuilder private func headline(_ size: CGFloat, lines: Int) -> some View {
        Text(entry.lead?.title ?? "All caught up")
            .font(.head(size))
            .tracking(-size * 0.025)
            .lineLimit(lines)
            .minimumScaleFactor(0.75)
            .widgetAccentable()
    }

    private var dots: some View {
        HStack(spacing: 4) {
            ForEach(0..<min(entry.items.count, 4), id: \.self) { i in
                Rectangle()
                    .fill(.white.opacity(i == entry.index % max(entry.items.count, 1) ? 1 : 0.35))
                    .frame(width: 14, height: 3)
            }
        }
    }
}

@main
struct TildeHeadlines: Widget {
    var body: some WidgetConfiguration {
        StaticConfiguration(kind: "TildeHeadlines", provider: Provider()) { WireView(entry: $0) }
            .configurationDisplayName("Unread")
            .description("Your newest unread stories, one big headline at a time.")
            .supportedFamilies([.systemSmall, .systemMedium, .systemLarge])
            .contentMarginsDisabled()
    }
}
