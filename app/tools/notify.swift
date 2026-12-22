// Shows one notification as mailo, with what the framework's own cannot carry: a line under the title, and the sender's picture.
// It lives inside mailo.app beside the main program, so the system takes it for mailo: the same permission, and a press opens mailo.
// Standard input: {"id","title","subtitle","body","avatar":{"initials","hue","picture"?,"badge"?}}. Ends with 0 when the system took it.
import AppKit
import UserNotifications

struct Avatar: Decodable { let initials: String; let hue: Double; let picture: String?; let badge: String? }
struct Note: Decodable { let id: String; let title: String; let subtitle: String; let body: String; let avatar: Avatar? }

func image(_ uri: String?) -> NSImage? {
  guard let uri, let comma = uri.firstIndex(of: ","), let data = Data(base64Encoded: String(uri[uri.index(after: comma)...])) else { return nil }
  guard let i = NSImage(data: data), i.isValid, i.size.width > 0, i.size.height > 0 else { return nil }
  return i
}
/** As the cards of the mail list draw it: a round picture, or initials on the sender's color, with the logo of their organisation. */
func draw(_ a: Avatar) -> Data? {
  let side = 256
  guard let rep = NSBitmapImageRep(bitmapDataPlanes: nil, pixelsWide: side, pixelsHigh: side, bitsPerSample: 8, samplesPerPixel: 4, hasAlpha: true, isPlanar: false, colorSpaceName: .deviceRGB, bytesPerRow: 0, bitsPerPixel: 0),
        let context = NSGraphicsContext(bitmapImageRep: rep) else { return nil }
  NSGraphicsContext.saveGraphicsState()
  defer { NSGraphicsContext.restoreGraphicsState() }
  NSGraphicsContext.current = context
  context.imageInterpolation = .high
  func round(_ rect: NSRect, _ fill: NSColor, _ picture: NSImage?) {
    NSGraphicsContext.saveGraphicsState()
    let path = NSBezierPath(ovalIn: rect)
    fill.setFill()
    path.fill()
    path.addClip()
    if let p = picture {
      let k = max(rect.width / p.size.width, rect.height / p.size.height), w = p.size.width * k, h = p.size.height * k
      p.draw(in: NSRect(x: rect.midX - w / 2, y: rect.midY - h / 2, width: w, height: h))
    }
    NSGraphicsContext.restoreGraphicsState()
  }
  let badge = image(a.badge), whole = CGFloat(side), body = badge == nil ? NSRect(x: 0, y: 0, width: whole, height: whole) : NSRect(x: 0, y: whole * 0.07, width: whole * 0.93, height: whole * 0.93)
  if let p = image(a.picture) { round(body, .white, p) } else {
    // hsl(hue, 48%, 58%), as in the window.
    let s = 0.48, l = 0.58, v = l + s * min(l, 1 - l)
    round(body, NSColor(hue: (a.hue.truncatingRemainder(dividingBy: 360) + 360).truncatingRemainder(dividingBy: 360) / 360, saturation: 2 * (1 - l / v), brightness: v, alpha: 1), nil)
    let words = NSAttributedString(string: a.initials, attributes: [.font: NSFont.systemFont(ofSize: body.width * 0.38, weight: .medium), .foregroundColor: NSColor.white]), size = words.size()
    words.draw(at: NSPoint(x: body.midX - size.width / 2, y: body.midY - size.height / 2))
  }
  if let badge {
    let d = whole * 0.42, spot = NSRect(x: whole - d, y: 0, width: d, height: d)
    round(spot, NSColor(white: 0.82, alpha: 1), nil)
    round(spot.insetBy(dx: 2, dy: 2), .white, nil)
    round(spot.insetBy(dx: 12, dy: 12), .white, badge)
  }
  return rep.representation(using: .png, properties: [:])
}
func end(_ code: Int32, _ why: String = "") -> Never {
  if !why.isEmpty { FileHandle.standardError.write(Data("\(why)\n".utf8)) }
  exit(code)
}

// Whether the person lets mailo show any: asks nothing and shows nothing.
if CommandLine.arguments.dropFirst().first == "--status" {
  let done = DispatchSemaphore(value: 0)
  UNUserNotificationCenter.current().getNotificationSettings { print($0.authorizationStatus.rawValue, $0.alertSetting.rawValue, $0.alertStyle.rawValue); done.signal() }
  end(done.wait(timeout: .now() + 5) == .success ? 0 : 3)
}
guard let note = try? JSONDecoder().decode(Note.self, from: FileHandle.standardInput.readDataToEndOfFile()), !note.id.isEmpty, !note.title.isEmpty else { end(64, "not a notification") }
let picture = note.avatar.flatMap(draw)
// For looking at the picture without showing anything.
if CommandLine.arguments.count == 3, CommandLine.arguments[1] == "--draw" { try? picture?.write(to: URL(fileURLWithPath: CommandLine.arguments[2])); end(0) }

let center = UNUserNotificationCenter.current(), done = DispatchSemaphore(value: 0)
var allowed = false, wrong: Error?
center.getNotificationSettings { allowed = $0.authorizationStatus == .authorized || $0.authorizationStatus == .provisional; done.signal() }
guard done.wait(timeout: .now() + 5) == .success, allowed else { end(2, "not allowed") }
let content = UNMutableNotificationContent()
content.title = note.title
content.subtitle = note.subtitle
content.body = note.body
content.sound = .default
if let picture {
  // The system takes the file into its own keeping.
  let file = FileManager.default.temporaryDirectory.appendingPathComponent("mailo-\(UUID().uuidString).png")
  if (try? picture.write(to: file)) != nil, let a = try? UNNotificationAttachment(identifier: "face", url: file) { content.attachments = [a] }
}
center.add(UNNotificationRequest(identifier: note.id, content: content, trigger: nil)) { wrong = $0; done.signal() }
guard done.wait(timeout: .now() + 5) == .success, wrong == nil else { end(3, wrong.map { "\($0)" } ?? "no answer") }
end(0)
