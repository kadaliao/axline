// axline-mac: macOS driver for axline. Line-delimited JSON over stdio.
// Requests: {"id":1,"cmd":"observe"} | {"id":2,"cmd":"act","action":"press","ref":"e3"} | ...
// Also draws an overlay: a virtual cursor that flies along a curve to the target,
// a click ripple, and a glow around the target window / element. Disable with AXLINE_OVERLAY=0.
import AppKit
import ApplicationServices
import ImageIO
import ScreenCaptureKit

// MARK: - Accessibility

let interactiveRoles: Set<String> = ["AXButton", "AXTextField", "AXTextArea", "AXCheckBox", "AXRadioButton",
  "AXPopUpButton", "AXMenuItem", "AXMenuButton", "AXLink", "AXComboBox", "AXSlider", "AXTab", "AXCell", "AXRow",
  "AXSearchField", "AXStaticText", "AXSecureTextField"]

/// A password field. AppKit's report the role AXTextField with this subrole (the fixture's NSSecureTextField, macOS
/// 26.7), so the role alone doesn't tell. Its value is never shown, searched or compared: with text in it, the
/// fixture's field answers one U+F79A per character, so even that value tells the password's length.
func isSecure(_ role: String?, _ subrole: String?) -> Bool { role == "AXSecureTextField" || subrole == "AXSecureTextField" }
var currentWindow: AXUIElement?
var currentApp: NSRunningApplication?  // the app we observed; keyboard input is sent to it
let systemWide = AXUIElementCreateSystemWide()

func attr(_ e: AXUIElement, _ name: String) -> AnyObject? {
  var v: AnyObject?
  return AXUIElementCopyAttributeValue(e, name as CFString, &v) == .success ? v : nil
}

/// Several attributes in one round trip to the app (each attribute read is an IPC call; trees have hundreds
/// of nodes). Missing attributes come back as nil.
func attrs(_ e: AXUIElement, _ names: [String]) -> [AnyObject?] {
  var out: CFArray?
  let err = AXUIElementCopyMultipleAttributeValues(e, names as CFArray, [], &out)
  // An element that is gone or an app that doesn't answer gets nothing; reading the attributes one by one
  // would only wait out the timeout once per attribute. Any other refusal: read them one by one.
  if err == .invalidUIElement || err == .cannotComplete { return names.map { _ in nil } }
  guard err == .success, let vals = out as [AnyObject]?, vals.count == names.count else { return names.map { attr(e, $0) } }
  return vals.map { v in
    if v is NSNull { return nil }
    if CFGetTypeID(v) == AXValueGetTypeID(), AXValueGetType(v as! AXValue) == .axError { return nil }
    return v
  }
}

func rect(_ p: AnyObject?, _ s: AnyObject?) -> CGRect? {
  guard let p, let s, CFGetTypeID(p) == AXValueGetTypeID(), CFGetTypeID(s) == AXValueGetTypeID() else { return nil }
  var pt = CGPoint.zero, sz = CGSize.zero
  AXValueGetValue(p as! AXValue, .cgPoint, &pt)
  AXValueGetValue(s as! AXValue, .cgSize, &sz)
  return CGRect(origin: pt, size: sz)
}

/// Frame in AX (top-left origin) global coordinates.
func frame(_ e: AXUIElement) -> CGRect? {
  let v = attrs(e, [kAXPositionAttribute, kAXSizeAttribute])
  return rect(v[0], v[1])
}

/// What one tree walk needs to know about a node, read in a single call.
struct Node {
  static let names = [kAXRoleAttribute, kAXTitleAttribute, kAXDescriptionAttribute, kAXValueAttribute, kAXHelpAttribute,
    kAXPlaceholderValueAttribute, kAXPositionAttribute, kAXSizeAttribute, kAXChildrenAttribute, kAXEnabledAttribute,
    kAXSelectedAttribute, kAXMenuItemMarkCharAttribute, kAXSubroleAttribute]
  let role, title, desc, help, placeholder, mark, subrole: String
  let value: AnyObject?
  let frame: CGRect?
  let children: [AXUIElement]
  let enabled, selected: Bool?
  let secure: Bool
  /// A password field that holds text: all that is kept of its value.
  let filled: Bool
  init(_ e: AXUIElement) {
    let v = attrs(e, Node.names)
    let s = { (i: Int) in v[i] as? String ?? "" }
    role = s(0); title = s(1); desc = s(2); help = s(4); placeholder = s(5)
    frame = rect(v[6], v[7]); children = v[8] as? [AXUIElement] ?? []
    enabled = v[9] as? Bool; selected = v[10] as? Bool; mark = s(11); subrole = s(12)
    // The value comes in the same round trip as the role (reading it only for other fields would cost a second call
    // per node), so a password field's is dropped here, before anything can use it.
    secure = isSecure(role, subrole)
    filled = secure && !s(3).isEmpty
    value = secure ? nil : v[3]
  }
  var label: String { [title, desc, value as? String ?? "", help, placeholder].first { !$0.isEmpty } ?? "" }
}

/// Match the localized name ("计算器"), the bundle file name ("Calculator") or the bundle id.
func runningApp(_ name: String) -> NSRunningApplication? {
  let n = name.lowercased()
  let apps = NSWorkspace.shared.runningApplications.filter { $0.activationPolicy == .regular }
  return apps.first { appNames($0).contains(n) } ?? apps.first { appNames($0).contains { $0.contains(n) } }
    ?? apps.first { $0.bundleURL.map { translatedNames($0).contains(n) } ?? false }
}
/// The names an app's bundle gives itself in any language, lowercased. macOS knows an app only by its name in the
/// system's language: on an English system `open -a 微信` finds nothing and the running app is "WeChat", but people
/// (and the models reading their goals) use either name. Read from disk, so callers ask only when the plain names
/// found nothing; kept, as an unknown name may be asked for again while waiting.
private var translations: [URL: Set<String>] = [:]
func translatedNames(_ app: URL) -> Set<String> {
  if let known = translations[app] { return known }
  var out = Set<String>()
  let add = { (d: [String: Any]?) in
    for k in ["CFBundleDisplayName", "CFBundleName"] { if let s = d?[k] as? String, !s.isEmpty { out.insert(s.lowercased()) } }
  }
  let res = app.appendingPathComponent("Contents/Resources")
  // Apple's own apps hold all languages in one file, the others one file per language.
  for d in (NSDictionary(contentsOf: res.appendingPathComponent("InfoPlist.loctable")) as? [String: Any] ?? [:]).values { add(d as? [String: Any]) }
  for l in (try? FileManager.default.contentsOfDirectory(at: res, includingPropertiesForKeys: nil)) ?? [] where l.pathExtension == "lproj" {
    add(NSDictionary(contentsOf: l.appendingPathComponent("InfoPlist.strings")) as? [String: Any])
  }
  translations[app] = out
  return out
}
let appFolders = ["/Applications", "/Applications/Utilities", "/System/Applications", "/System/Applications/Utilities",
                  NSHomeDirectory() + "/Applications"]
/// The app whose name in some language is exactly `name`: a running one, wherever it is, else one in the usual folders.
/// 0.3 s for 123 apps, so only after `open -a` failed.
func appBundle(translated name: String) -> URL? {
  let n = name.trimmingCharacters(in: .whitespaces).lowercased()
  let running = NSWorkspace.shared.runningApplications.filter { $0.activationPolicy == .regular }.compactMap(\.bundleURL)
  if let hit = running.first(where: { translatedNames($0).contains(n) }) { return hit }
  for dir in appFolders {
    let apps = (try? FileManager.default.contentsOfDirectory(at: URL(fileURLWithPath: dir), includingPropertiesForKeys: nil)) ?? []
    if let hit = apps.first(where: { $0.pathExtension == "app" && translatedNames($0).contains(n) }) { return hit }
  }
  return nil
}
/// The names an app answers to, lowercased: localized name, bundle file name, bundle id.
func appNames(_ a: NSRunningApplication) -> [String] {
  [a.localizedName, a.bundleURL?.deletingPathExtension().lastPathComponent, a.bundleIdentifier].compactMap { $0?.lowercased() }
}

// MARK: - Apps axline refuses

// System processes, never driven. runningApp and frontmostApp only see apps with a Dock icon, which already leaves
// them out (on macOS 26.7 loginwindow reports .accessory, and WindowServer isn't a running application at all); this
// keeps a later change to that filter from letting them in, and gives the caller the real reason.
let systemProcesses: Set<String> = ["loginwindow", "com.apple.loginwindow", "windowserver", "com.apple.windowserver"]
// The user's list (AXLINE_DENY_APPS: names or bundle ids, comma-separated, matched whole and ignoring case), for
// password managers, banking apps and the like. Read once: the environment doesn't change while the helper runs.
let deniedApps: Set<String> = Set((setting("DENY_APPS") ?? "").split(separator: ",")
  .map { $0.trimmingCharacters(in: .whitespacesAndNewlines).lowercased() }.filter { !$0.isEmpty })

/// Why axline won't read or use an app known by these names (lowercased), or nil. `shown` names it in the message.
func refusal(names: [String], shown: String) -> String? {
  if names.contains(where: systemProcesses.contains) {
    return "refused: \(shown) is a system process, not an app with windows to use, and axline doesn't drive it. Nothing was read or sent. Name the app you mean, as it appears in the Dock."
  }
  if names.contains(where: deniedApps.contains) {
    return "refused: \(shown) is on the user's list of apps axline must not use (AXLINE_DENY_APPS). Nothing was read or sent. Don't try another way into it; if the task needs this app, tell the user."
  }
  return nil
}
func refusedApp(_ a: NSRunningApplication) -> String? {
  refusal(names: appNames(a), shown: a.localizedName ?? a.bundleIdentifier ?? "this app")
}
/// For an app given by name, before anything is launched: the name itself, and the bundle it names (a running app, a
/// bundle id, or an app in the usual folders), so a list of bundle ids also catches a name. Costs nothing without a
/// user list.
func refusedName(_ name: String) -> String? {
  let n = name.trimmingCharacters(in: .whitespaces).lowercased()
  if let why = refusal(names: [n, n.hasSuffix(".app") ? String(n.dropLast(4)) : n], shown: name) { return why }
  if deniedApps.isEmpty { return nil }
  if let a = runningApp(name), let why = refusedApp(a) { return why }
  let fm = FileManager.default
  let file = name.hasSuffix(".app") ? name : name + ".app"
  let url = NSWorkspace.shared.urlForApplication(withBundleIdentifier: name)
    ?? appFolders.map { URL(fileURLWithPath: $0).appendingPathComponent(file) }.first { fm.fileExists(atPath: $0.path) }
  return url.flatMap { refusedBundle($0, shown: name) }
}
func refusedBundle(_ url: URL, shown: String) -> String? {
  let b = Bundle(url: url)
  let names = [b?.bundleIdentifier, b?.object(forInfoDictionaryKey: "CFBundleName") as? String, url.deletingPathExtension().lastPathComponent]
  return refusal(names: names.compactMap { $0?.lowercased() }, shown: shown)
}
/// The app whose window is at a global point: what the system's hit test says, else the frontmost window there that
/// takes part in normal window ordering (as in clickBlocked).
func appAt(_ p: CGPoint) -> (app: NSRunningApplication?, hit: AXUIElement?) {
  var hit: AXUIElement?
  if AXUIElementCopyElementAtPosition(systemWide, Float(p.x), Float(p.y), &hit) == .success, let hit {
    var pid: pid_t = 0
    AXUIElementGetPid(hit, &pid)
    return (NSRunningApplication(processIdentifier: pid), hit)
  }
  let list = CGWindowListCopyWindowInfo([.optionOnScreenOnly, .excludeDesktopElements], kCGNullWindowID) as? [[String: Any]] ?? []
  for info in list {
    let layer = info[kCGWindowLayer as String] as? Int ?? 0
    guard layer >= 0, layer < Int(CGWindowLevelForKey(.dockWindow)), (info[kCGWindowAlpha as String] as? Double ?? 1) > 0,
          let owner = info[kCGWindowOwnerPID as String] as? pid_t, owner != getpid(),
          let b = info[kCGWindowBounds as String] as? [String: CGFloat],
          CGRect(x: b["X"] ?? 0, y: b["Y"] ?? 0, width: b["Width"] ?? 0, height: b["Height"] ?? 0).contains(p) else { continue }
    return (NSRunningApplication(processIdentifier: owner), nil)
  }
  return (nil, nil)
}

/// Texts inside an element (e.g. a table row's cells), for labelling rows that have no title of their own.
func innerText(_ kids: [AXUIElement], depth: Int = 1, into acc: inout [String]) {
  for c in kids {
    if depth > 4 || acc.count >= 3 { return }
    let v = attrs(c, [kAXRoleAttribute, kAXValueAttribute, kAXChildrenAttribute, kAXSubroleAttribute])
    if isSecure(v[0] as? String, v[3] as? String) { continue }  // a password in a row must not become its label
    if ["AXStaticText", "AXTextField"].contains(v[0] as? String ?? ""), let s = v[1] as? String, !s.isEmpty { acc.append(s); continue }
    innerText(v[2] as? [AXUIElement] ?? [], depth: depth + 1, into: &acc)
  }
}

// MARK: - Refs

/// An element the caller can act on, with what we learned about it while walking down to it,
/// so acting needs no climbing back up the tree.
struct Target {
  let el: AXUIElement
  let role: String
  let info: String          // "Button 7", echoed back as the act's target
  let web: Bool             // inside a web area: pages ignore AXPress, so it gets a real click
  let row: AXUIElement?     // what selects it: the table row it sits in (itself, or up to 3 levels up), a
                            // file item's group in Finder's column, icon and gallery views, or the item itself
                            // when it sits right in a list (NSBrowser)
  var secure = false        // a password field (isSecure)
}
// Refs are stable: an element keeps its number across observes for the helper's whole life, a new element
// gets a fresh one, and a number is never handed to a different element. This only works for apps that keep
// their element objects between reads (CFEqual/CFHash); for one that makes new ones each time, every read
// brings new numbers. Only refs listed by the latest observe can be acted on; others answer "unknown ref".
var live: [String: Target] = [:]
var refNumbers: [AXUIElement: Int] = [:]
var nextRef = 0
func number(_ e: AXUIElement) -> Int {
  if let n = refNumbers[e] { return n }
  nextRef += 1; refNumbers[e] = nextRef; return nextRef
}

/// Element state the tree knows, so callers needn't take a screenshot to see whether a box is ticked.
func state(_ n: Node) -> [String] {
  var s: [String] = []
  let v = (n.value as? NSNumber)?.intValue
  switch n.role {
  case "AXCheckBox": if v == 1 { s.append("checked") } else if v == 2 { s.append("mixed") }
  case "AXRadioButton": if v == 1 || n.selected == true { s.append("selected") }  // also tabs
  case "AXMenuItem": if !n.mark.isEmpty { s.append("checked") }
  default: if n.selected == true { s.append("selected") }
  }
  if n.enabled == false && n.role != "AXStaticText" { s.append("disabled") }
  return s
}
// Roles whose value says something the label doesn't when the label came from the title or description
// ("字体" = "Helvetica", a titled text field's contents, a slider's position).
let valueRoles: Set<String> = ["AXTextField", "AXTextArea", "AXSearchField", "AXComboBox", "AXPopUpButton", "AXMenuButton", "AXSlider"]

/// One element per line in the caller's view: a text area's line breaks would split its entry.
func oneLine(_ s: String) -> String { s.contains(where: \.isNewline) ? s.split(whereSeparator: \.isNewline).joined(separator: " ") : s }

/// `shown`: the role the caller sees when it differs from the real one (a file's name field is listed as a Cell).
func item(_ e: AXUIElement, _ n: Node, role: String, label raw: String, web: Bool, row: AXUIElement?, shown: String? = nil) -> [String: Any]? {
  let ref = "e\(number(e))"
  if live[ref] != nil { return nil }  // reached twice in one walk
  let label = oneLine(raw)
  let r = n.secure ? "SecureTextField" : shown ?? String(role.dropFirst(2)).replacingOccurrences(of: "StaticText", with: "Text")
  live[ref] = Target(el: e, role: role, info: "\(r) \(label)", web: web, row: row, secure: n.secure)
  var it: [String: Any] = ["ref": ref, "role": r, "label": label]
  // An element mid-animation can report a frame with NaN or infinite numbers, which Int() traps on.
  if let f = n.frame, [f.minX, f.minY, f.width, f.height].allSatisfy({ $0.isFinite && abs($0) < 1e9 }) {
    it["f"] = [Int(f.minX), Int(f.minY), Int(f.width), Int(f.height)]
  }
  if valueRoles.contains(role), !n.secure, !(n.title.isEmpty && n.desc.isEmpty) {
    let v = (n.value as? String) ?? (n.value as? NSNumber)?.stringValue ?? ""
    if !v.isEmpty && v != raw { it["value"] = oneLine(String(v.prefix(60))) }
  }
  var st = state(n)
  // Without it, typing into a password field would change nothing on the list, and the caller would be told the
  // action had no effect (and type the password again).
  if n.filled { st.append("filled") }
  if !st.isEmpty { it["state"] = st }
  return it
}

// inList: the parent is an AXList. group: the parent, when it is a group right under a list, which is how Finder
// (and open/save panels) hold a file in column view (AXList > AXGroup > AXImage + AXTextField "name") and in icon
// and gallery view (AXList > AXList > AXGroup > AXImage "name"). List view uses AXOutline > AXRow like any table.
struct Walk { var depth = 0, inRow = false, web = false, row: AXUIElement? = nil, rowDepth = 0, inSheet = false,
  inList = false, group: AXUIElement? = nil }

// A sheet or dialog in the observed window ("Replace?" after cmd+s slides down inside the same window):
// its title, else its first text, else "". Callers must not take the screen for done while one is up.
var sheet: String?
var sheetWantsText = false
let sheetRoles: Set<String> = ["AXSheet", "AXDialog"]

var collectDeadline = Date.distantFuture  // observe gives up after a few seconds on huge or slow apps
func collect(_ e: AXUIElement, _ w: Walk, node: Node? = nil, out: inout [[String: Any]]) {
  if w.depth > 40 || out.count > 400 || Date() > collectDeadline { return }
  let n = node ?? Node(e)
  let role = n.role
  var next = w; next.depth += 1
  if role == "AXWebArea" { next.web = true }
  if role == "AXRow" { next.row = e; next.rowDepth = w.depth }
  next.inList = role == "AXList"
  next.group = role == "AXGroup" && w.inList ? e : nil
  // A file in such a group: the element that carries AXFilename (the name field in column view, the icon in
  // icon view). It is listed as a Cell: models don't press text fields, and an image isn't listed at all
  // otherwise. A name being edited (it has focus) stays a text field. One extra read per file shown. Its group
  // is what the list's selection takes.
  if let group = w.group, ["AXTextField", "AXImage"].contains(role) {
    let v = attrs(e, ["AXFilename", kAXFocusedAttribute])
    if v[0] is String && (v[1] as? Bool) != true {
      let l = String(n.label.prefix(80))
      if !l.isEmpty, let it = item(e, n, role: role, label: l, web: w.web, row: group, shown: "Cell") { out.append(it) }
      return
    }
  }
  // An alert can also be the observed window itself (a window of subrole dialog).
  if sheetRoles.contains(role) || (w.depth == 0 && ["AXDialog", "AXSystemDialog"].contains(n.subrole)) {
    next.inSheet = true
    if sheet == nil { sheet = oneLine(String(n.title.prefix(80))); sheetWantsText = n.title.isEmpty }
  }
  if w.inSheet && sheetWantsText && role == "AXStaticText" && !n.label.isEmpty { sheet = oneLine(String(n.label.prefix(80))); sheetWantsText = false }
  // A row already carries its cells' text in its label, so the cells themselves would only repeat it
  // (Finder lists 5 lines per file otherwise). Buttons and checkboxes inside rows are still listed.
  let cellish = ["AXCell", "AXStaticText", "AXTextField", "AXImage"].contains(role)
  if interactiveRoles.contains(role) && !(w.inRow && cellish) {
    var l = String(n.label.prefix(80))
    if role == "AXRow" && l.isEmpty { var t: [String] = []; innerText(n.children, into: &t); l = String(t.joined(separator: " | ").prefix(80)) }
    if role == "AXRow" && !l.isEmpty { next.inRow = true }
    // Static text is only useful as context when it says something.
    if !(["AXStaticText", "AXCell"].contains(role) && l.isEmpty) {
      // An item right inside a list, with no row or group around it, is selected by itself: NSBrowser (column
      // view outside Finder) holds its items as AXList > AXTextField, the list's AXSelectedChildren settable.
      // AXPress on such an item does nothing (the fixture's browser answered -25205), so without this it got a
      // real click.
      let row = next.row.flatMap { next.depth - 1 - next.rowDepth <= 3 ? $0 : nil }
        ?? (w.inList && ["AXTextField", "AXStaticText", "AXCell", "AXImage"].contains(role) ? e : nil)
      if let it = item(e, n, role: role, label: l, web: w.web, row: row) { out.append(it) }
    }
  }
  // Long lists (hundreds of notes, files, messages) would use up the element budget and hide the rest of
  // the window, so only their visible rows (or the first 30) are listed.
  var kids = n.children
  if ["AXTable", "AXOutline", "AXList"].contains(role) {
    var count: CFIndex = 0
    let total = AXUIElementGetAttributeValueCount(e, kAXRowsAttribute as CFString, &count) == .success ? count : kids.count
    let v = attrs(e, [kAXVisibleRowsAttribute, kAXVisibleChildrenAttribute])
    if let vis = v[0] as? [AXUIElement], !vis.isEmpty { kids = vis }
    else if let vis = v[1] as? [AXUIElement], !vis.isEmpty { kids = vis }
    kids = Array(kids.prefix(30))
    // Say so when rows are hidden, so the caller scrolls instead of assuming the list is complete.
    if total > kids.count {
      let ref = "e\(number(e))"
      let l = "showing \(kids.count) of \(total) rows: scroll{ref:\"\(ref)\"} for more, or find_text"
      if live[ref] == nil {
        live[ref] = Target(el: e, role: role, info: "List \(l)", web: w.web, row: nil)
        out.append(["ref": ref, "role": "List", "label": l])
      }
    }
  }
  // The window's own children: walk an attached sheet first, so the element cap can't hide it (its controls
  // are what has to be dealt with next). Reads each child once, as the walk would anyway.
  if w.depth == 0 && isWindow(role) {
    let read = kids.map { ($0, Node($0)) }
    for (c, cn) in read.filter({ sheetRoles.contains($0.1.role) }) + read.filter({ !sheetRoles.contains($0.1.role) }) {
      collect(c, next, node: cn, out: &out)
    }
    return
  }
  for c in kids { collect(c, next, out: &out) }
}

// NSWorkspace.frontmostApplication goes stale without a run loop; the window list is reliable.
func frontmostApp() -> NSRunningApplication? {
  let list = CGWindowListCopyWindowInfo([.optionOnScreenOnly, .excludeDesktopElements], kCGNullWindowID) as? [[String: Any]] ?? []
  for w in list where (w[kCGWindowLayer as String] as? Int) == 0 {
    if let pid = w[kCGWindowOwnerPID as String] as? pid_t, pid != getpid(),
       let app = NSRunningApplication(processIdentifier: pid), app.activationPolicy == .regular { return app }
  }
  return NSWorkspace.shared.frontmostApplication
}

/// Whether the app is the active one (receives keystrokes), as the app itself reports it: ~0.05 ms, and right
/// after activation, unlike NSRunningApplication.isActive. (The system-wide focused-application attribute fails
/// while some apps, e.g. System Settings, are in front.)
func isFrontmost(_ a: NSRunningApplication) -> Bool {
  (attr(AXUIElementCreateApplication(a.processIdentifier), kAXFrontmostAttribute) as? Bool) == true
}

/// Poll until `ok()` holds, at most `timeout` seconds. Returns whether it held.
@discardableResult func waitFor(_ timeout: TimeInterval, _ ok: () -> Bool) -> Bool {
  let end = Date().addingTimeInterval(timeout)
  while !ok() { if Date() >= end { return false }; usleep(10_000) }
  return true
}

let isWindow = { (role: String) in ["AXWindow", "AXSheet", "AXDialog"].contains(role) }

func screenLocked() -> Bool {
  let locked = (CGSessionCopyCurrentDictionary() as? [String: Any])?["CGSSessionScreenIsLocked"] as? Bool == true
  lockLock.lock(); lockedNow = locked; lockLock.unlock()
  return locked
}
// For act, which runs far more often: asking the window server costs ~4 ms when it is busy (a remote desktop
// session), more than a whole press, so the lock / unlock notifications keep this up to date instead.
private var lockedNow = false
private let lockLock = NSLock()
func screenLockedCached() -> Bool { lockLock.lock(); defer { lockLock.unlock() }; return lockedNow }
func followScreenLock() {
  _ = screenLocked()
  for (name, locked) in [("com.apple.screenIsLocked", true), ("com.apple.screenIsUnlocked", false)] {
    DistributedNotificationCenter.default().addObserver(forName: .init(name), object: nil, queue: nil) { _ in
      lockLock.lock(); lockedNow = locked; lockLock.unlock()
    }
  }
}
let lockedError = "the screen is locked, so no app windows can be read or used. Ask the user to unlock the Mac; retrying won't help."

func observe(_ appName: String? = nil, quiet: Bool = false) -> [String: Any] {
  live = [:]
  if !AXIsProcessTrusted() { return ["error": noPermission] }
  // A locked screen hides every window from accessibility (only menu bars remain), which looks like a broken app.
  if screenLocked() { return ["error": lockedError] }
  var target: NSRunningApplication? = nil
  if let n = appName, !n.isEmpty {
    target = runningApp(n)
    if target == nil {
      // Denied or a system process, and not running as an app with a Dock icon: refused all the same, so the caller
      // doesn't go on to open it.
      if let why = refusal(names: [n.lowercased()], shown: n) { return ["error": why] }
      // Running, but without a Dock icon (menu bar extras, agents, the Dock itself): "not running" would be wrong.
      if let bg = NSWorkspace.shared.runningApplications.first(where: { appNames($0).contains(n.lowercased()) }) {
        if let why = refusedApp(bg) { return ["error": why] }
        return ["error": "\(bg.localizedName ?? n) runs only in the background (no Dock icon), and axline reads only apps with a Dock icon. Nothing was read. Name an app that has one."]
      }
      return ["error": "app not running: \(n)"]
    }
  }
  guard let app = target ?? frontmostApp() else { return ["error": "no frontmost app"] }
  if let why = refusedApp(app) { return ["error": why] }
  currentApp = app
  let root = AXUIElementCreateApplication(app.processIdentifier)
  var els: [[String: Any]] = []
  let r = attrs(root, [kAXFocusedWindowAttribute, kAXMainWindowAttribute, kAXWindowsAttribute, kAXMenuBarAttribute])
  let windows = r[2] as? [AXUIElement] ?? []
  // Background apps often report no focused window; fall back to the main or first window so we never
  // walk the whole app (its closed menus alone would use up the element budget).
  // Some apps answer with the application element itself when no window is open: only accept real windows.
  let candidates = [r[0], r[1]].compactMap { $0.map { $0 as! AXUIElement } } + windows
  var info: [AXUIElement: [AnyObject?]] = [:]  // role, title, position, size
  let winInfo = { (w: AXUIElement) -> [AnyObject?] in
    if let i = info[w] { return i }
    let i = attrs(w, [kAXRoleAttribute, kAXTitleAttribute, kAXPositionAttribute, kAXSizeAttribute]); info[w] = i; return i }
  let win = candidates.first { isWindow(winInfo($0)[0] as? String ?? "") }
  currentWindow = win
  // Bring the chosen window to the front so the user sees what the agent is working on. Repeated reads
  // while waiting for the screen to settle pass quiet, so they don't re-raise or redraw anything.
  if !quiet { bringForward() }
  collectDeadline = Date().addingTimeInterval(3)
  sheet = nil; sheetWantsText = false
  if let w = win { collect(w, Walk(), out: &els) }
  let shown = sheet  // from the window walk only, not from an open menu
  // Menu bar items are reachable even when the window has little to offer. Only an open menu's items are
  // listed: closed menus would add hundreds of lines nobody asked for (menu{path} reaches them anyway).
  if let bar = r[3] {
    for mi in (attr(bar as! AXUIElement, kAXChildrenAttribute) as? [AXUIElement] ?? []).dropFirst() {
      let n = Node(mi)
      if let it = item(mi, n, role: "AXMenuBarItem", label: n.label, web: false, row: nil) { els.append(it) }
      if n.selected == true { collect(mi, Walk(), out: &els) }
    }
  }
  if !quiet, let w = win, let f = rect(winInfo(w)[2], winInfo(w)[3]) { Overlay.shared.glowWindow(f) }
  let title = win.map { winInfo($0)[1] as? String ?? "" } ?? "(no open window: open one with key cmd+n or a menu)"
  // Other windows of the app, so the caller knows what's behind the focused one (e.g. a pile of info windows).
  let others = windows.filter { w in isWindow(winInfo(w)[0] as? String ?? "") && !(win.map { CFEqual($0, w) } ?? false) }
    .map { winInfo($0)[1] as? String ?? "" }
  // The registry only has to outlive the screens a caller still remembers; forget the rest when it gets big.
  if refNumbers.count > 20000 { let keep = Set(live.values.map(\.el)); refNumbers = refNumbers.filter { keep.contains($0.key) } }
  var res: [String: Any] = ["app": app.localizedName ?? "", "window": title, "elements": els, "others": others]
  if let w = win { res["window_id"] = number(w) }  // same number = same window (titles repeat: "Untitled")
  if let s = shown { res["sheet"] = s }
  return res
}

// MARK: - Text search

/// Search the whole front window (no element cap) for text containing `query`.
/// Each hit returns the text of its parent group, so "Born" also brings "23 June 1912".
func findText(_ query: String) -> [String: Any] {
  guard let app = currentApp ?? frontmostApp() else { return ["error": "no app"] }
  let root = AXUIElementCreateApplication(app.processIdentifier)
  guard let win = attr(root, kAXFocusedWindowAttribute) else { return ["error": "no window"] }
  let q = query.lowercased()
  var hits: [String] = []
  var visited = 0
  let names = [kAXTitleAttribute, kAXDescriptionAttribute, kAXValueAttribute, kAXHelpAttribute, kAXPlaceholderValueAttribute,
    kAXChildrenAttribute, kAXRoleAttribute, kAXSubroleAttribute]
  let read = { (e: AXUIElement) -> (String, [AXUIElement]) in
    let v = attrs(e, names)
    let texts = isSecure(v[6] as? String, v[7] as? String) ? [v[0], v[1], v[3], v[4]] : Array(v[0..<5])
    return (texts.compactMap { $0 as? String }.first { !$0.isEmpty } ?? "", v[5] as? [AXUIElement] ?? [])
  }
  func texts(_ e: AXUIElement, _ depth: Int, _ acc: inout [String]) {
    if depth > 6 || acc.count > 30 { return }
    let (l, kids) = read(e); if !l.isEmpty { acc.append(l) }
    for c in kids { texts(c, depth + 1, &acc) }
  }
  // Climb up to 3 ancestors until the context says more than the hit itself (e.g. table header -> row).
  func walk(_ e: AXUIElement, _ depth: Int, _ ancestors: [AXUIElement]) {
    visited += 1
    if depth > 80 || visited > 20000 || hits.count >= 40 { return }
    let (l, kids) = read(e)
    if !l.isEmpty && l.lowercased().contains(q) {
      var joined = l
      for a in ancestors.suffix(3).reversed() {
        var ctx: [String] = []
        texts(a, 0, &ctx)
        // A big ancestor's texts are cut at 30 before the hit itself is reached (the fixture's table gave Rows
        // 1 to 30 for "Row 150"): keep the closer context then.
        if !ctx.contains(l) { break }
        var seen = Set<String>()
        joined = ctx.filter { seen.insert($0).inserted }.joined(separator: " | ")
        if joined.count >= l.count + 30 { break }
      }
      if !hits.contains(where: { $0.hasPrefix(String(joined.prefix(300))) }) { hits.append(String(joined.prefix(300))) }
    }
    let next = ancestors.count > 3 ? Array(ancestors.suffix(3)) + [e] : ancestors + [e]
    for c in kids { walk(c, depth + 1, next) }
  }
  walk(win as! AXUIElement, 0, [])
  return ["hits": hits, "truncated": hits.count >= 40]
}

// MARK: - Screenshot

func writePNG(_ img: CGImage, _ path: String) -> Bool {
  guard let d = CGImageDestinationCreateWithURL(URL(fileURLWithPath: path) as CFURL, "public.png" as CFString, 1, nil) else { return false }
  CGImageDestinationAddImage(d, img, nil)
  return CGImageDestinationFinalize(d)
}

// Window list for ScreenCaptureKit, kept between screenshots and fetched again when a window is missing.
// Locked: a capture that timed out keeps running and may still store a list while the next one reads it.
private var shareableCache: SCShareableContent?
private let shareableLock = NSLock()
func cachedShareable() -> SCShareableContent? { shareableLock.lock(); defer { shareableLock.unlock() }; return shareableCache }
func cacheShareable(_ c: SCShareableContent) { shareableLock.lock(); shareableCache = c; shareableLock.unlock() }

/// Capture one window in process with ScreenCaptureKit, at most `maxSide` pixels on its longer side.
/// The result is only read after the task signals, so a task that outlives the timeout touches nothing else.
@available(macOS 14.0, *)
func captureWindow(_ wid: CGWindowID, size: CGSize, maxSide: Int?) -> CGImage? {
  let done = DispatchSemaphore(value: 0)
  var img: CGImage?
  Task {
    defer { done.signal() }
    for fresh in [false, true] {
      var content = fresh ? nil : cachedShareable()
      if content == nil, let c = try? await SCShareableContent.excludingDesktopWindows(false, onScreenWindowsOnly: true) {
        content = c; cacheShareable(c)
      }
      guard let w = content?.windows.first(where: { $0.windowID == wid }) else { continue }
      let filter = SCContentFilter(desktopIndependentWindow: w)
      let cfg = SCStreamConfiguration()
      let scale = CGFloat(filter.pointPixelScale)
      var px = CGSize(width: size.width * scale, height: size.height * scale)
      if let m = maxSide, m > 0, max(px.width, px.height) > CGFloat(m) {
        let k = CGFloat(m) / max(px.width, px.height); px = CGSize(width: px.width * k, height: px.height * k)
      }
      cfg.width = max(1, Int(px.width.rounded())); cfg.height = max(1, Int(px.height.rounded()))
      cfg.showsCursor = false
      cfg.ignoreShadowsSingleWindow = true  // like screencapture -o
      img = try? await SCScreenshotManager.captureImage(contentFilter: filter, configuration: cfg)
      if img != nil { return }  // else the cached window list may be stale: fetch it again once
    }
  }
  return done.wait(timeout: .now() + 3) == .success ? img : nil
}

/// One window's image, at most `maxSide` pixels on its longer side, and how it was taken.
func windowImage(_ wid: CGWindowID, size: CGSize, maxSide: Int?) -> (img: CGImage, via: String)? {
  // In process first: no screencapture process to spawn, and the scaling is done during capture.
  if #available(macOS 14.0, *), let img = captureWindow(wid, size: size, maxSide: maxSide) { return (img, "sck") }
  let path = NSTemporaryDirectory() + "axline-window-\(getpid()).png"
  defer { try? FileManager.default.removeItem(atPath: path) }
  let p = Process()
  p.executableURL = URL(fileURLWithPath: "/usr/sbin/screencapture")
  p.arguments = ["-x", "-o", "-l", "\(wid)", path]
  do { try p.run(); p.waitUntilExit() } catch { return nil }
  // Decoded right away: the file is gone when this returns.
  let now = [kCGImageSourceShouldCacheImmediately: true] as CFDictionary
  guard let src = CGImageSourceCreateWithURL(URL(fileURLWithPath: path) as CFURL, nil),
        let img = CGImageSourceCreateImageAtIndex(src, 0, now) else { return nil }
  if let m = maxSide, m > 0, max(img.width, img.height) > m,
     let small = CGImageSourceCreateThumbnailAtIndex(src, 0, [kCGImageSourceCreateThumbnailFromImageAlways: true,
       kCGImageSourceThumbnailMaxPixelSize: m, kCGImageSourceCreateThumbnailWithTransform: true] as CFDictionary) { return (small, "screencapture") }
  return (img, "screencapture")
}

/// Capture the observed app's front window, with the app's panels and menus that float over it. Returns the file
/// path, the frame the image shows (global, top-left origin, in points) and the image size in pixels, so callers can
/// map image coordinates back to the screen. `maxSide` shrinks the image (never enlarges it) so its longer side is at
/// most that many pixels.
func screenshot(maxSide: Int? = nil) -> [String: Any] {
  guard let app = currentApp ?? frontmostApp() else { return ["error": "no app"] }
  if let why = refusedApp(app) { return ["error": why] }
  struct Win { let id: CGWindowID; let layer: Int; let f: CGRect; var area: CGFloat { f.width * f.height } }
  // Front to back. Floating panels are above layer 0 and below the Dock's, pop-up menus have a layer of their own;
  // the menu bar and status items lie between the two.
  let dock = Int(CGWindowLevelForKey(.dockWindow)), popup = Int(CGWindowLevelForKey(.popUpMenuWindow))
  let list = CGWindowListCopyWindowInfo([.optionOnScreenOnly, .excludeDesktopElements], kCGNullWindowID) as? [[String: Any]] ?? []
  let mine = list.compactMap { i -> Win? in
    guard (i[kCGWindowOwnerPID as String] as? pid_t) == app.processIdentifier, let id = i[kCGWindowNumber as String] as? Int,
          let layer = i[kCGWindowLayer as String] as? Int, (0..<dock).contains(layer) || layer == popup,
          layer == 0 || (i[kCGWindowAlpha as String] as? Double ?? 1) > 0,
          let b = i[kCGWindowBounds as String] as? [String: CGFloat] else { return nil }
    return Win(id: CGWindowID(id), layer: layer, f: CGRect(x: b["X"] ?? 0, y: b["Y"] ?? 0, width: b["Width"] ?? 0, height: b["Height"] ?? 0))
  }
  // Prefer the window we observed (matched by frame); otherwise the biggest one, not some tiny helper window.
  let observed = currentWindow.flatMap(frame).flatMap { t in mine.first {
    abs($0.f.minX - t.minX) < 2 && abs($0.f.minY - t.minY) < 2 && abs($0.f.width - t.width) < 2 } }
  let biggest = mine.filter { $0.layer == 0 }.max { $0.area < $1.area }
  // An observed panel over a bigger window is shown with that window, so the caller sees what it belongs to.
  let panelOf = observed.flatMap { o in o.layer > 0 ? biggest.flatMap { $0.area >= o.area && $0.f.intersects(o.f) ? $0 : nil } : nil }
  guard let base = panelOf ?? observed ?? biggest ?? mine.max(by: { $0.area < $1.area }) else { return ["error": "no window"] }
  // What floats over it: WeChat's emoji panel is a window of its own on layer 3. Captured without it, the picture
  // showed the chat underneath, the vision model was asked for an emoji that wasn't there, and the click it led to
  // landed on the user's avatar (2026-12-15).
  let over = mine.prefix { $0.id != base.id }.filter { $0.layer > 0 && $0.f.intersects(base.f) }
  // A panel may stick out: the image grows to hold it, but not for a window bigger than the base (an app's own
  // see-through overlay across the screen would shrink everything else).
  let area = over.filter { $0.area <= base.area }.reduce(base.f) { $0.union($1.f) }
  let share = max(base.f.width, base.f.height) / max(area.width, area.height, 1)
  guard let shot = windowImage(base.id, size: base.f.size, maxSide: maxSide.map { $0 > 0 ? max(1, Int((CGFloat($0) * share).rounded())) : $0 })
  else { return ["error": "capture failed (Screen Recording permission?)"] }
  var img = shot.img
  if !over.isEmpty {
    let k = CGFloat(img.width) / max(base.f.width, 1)  // pixels per point
    guard let ctx = CGContext(data: nil, width: max(1, Int((area.width * k).rounded())), height: max(1, Int((area.height * k).rounded())),
                              bitsPerComponent: 8, bytesPerRow: 0, space: CGColorSpace(name: CGColorSpace.sRGB)!,
                              bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue) else { return ["error": "capture failed (no image buffer)"] }
    let draw = { (i: CGImage, f: CGRect) in  // the context's origin is at the bottom left
      ctx.draw(i, in: CGRect(x: (f.minX - area.minX) * k, y: (area.maxY - f.maxY) * k, width: f.width * k, height: f.height * k)) }
    ctx.interpolationQuality = .high
    draw(img, base.f)
    // One that closed since the list was read has no image and is left out.
    for w in over.reversed() {
      if let i = windowImage(w.id, size: w.f.size, maxSide: max(1, Int((max(w.f.width, w.f.height) * k).rounded()))) { draw(i.img, w.f) }
    }
    guard let all = ctx.makeImage() else { return ["error": "capture failed (no image)"] }
    img = all
  }
  let path = NSTemporaryDirectory() + "axline-shot-\(getpid()).png"
  guard writePNG(img, path) else { return ["error": "could not write \(path)"] }
  return ["path": path, "x": area.minX, "y": area.minY, "w": area.width, "h": area.height, "px_w": img.width, "px_h": img.height, "via": shot.via]
}

// MARK: - Input

let keyCodes: [String: CGKeyCode] = [
  "a": 0, "s": 1, "d": 2, "f": 3, "h": 4, "g": 5, "z": 6, "x": 7, "c": 8, "v": 9, "b": 11, "q": 12, "w": 13, "e": 14,
  "r": 15, "y": 16, "t": 17, "1": 18, "2": 19, "3": 20, "4": 21, "6": 22, "5": 23, "=": 24, "9": 25, "7": 26, "-": 27,
  "8": 28, "0": 29, "]": 30, "o": 31, "u": 32, "[": 33, "i": 34, "p": 35, "l": 37, "j": 38, "'": 39, "k": 40, ";": 41,
  "\\": 42, ",": 43, "/": 44, "n": 45, "m": 46, ".": 47, "`": 50,
  "return": 36, "enter": 36, "tab": 48, "space": 49, "delete": 51, "backspace": 51, "escape": 53, "esc": 53,
  "forwarddelete": 117, "home": 115, "end": 119, "pageup": 116, "pagedown": 121,
  "left": 123, "right": 124, "down": 125, "up": 126]

// MARK: - Shortcuts axline refuses

/// A key and its modifiers.
struct Combo { let key: CGKeyCode; let flags: CGEventFlags }

/// "cmd+shift+left" as a key and modifiers, or why it can't be sent. Control and format characters and spaces are
/// dropped first, so invisible padding can't hide a modifier or the key from the check below. An unknown modifier is
/// an error: it used to be skipped, so fn+cmd+ctrl+q went out as cmd+ctrl+q.
func parseCombo(_ raw: String) -> (combo: Combo?, error: String?) {
  let kept = raw.unicodeScalars.filter { !CharacterSet.controlCharacters.contains($0) && !CharacterSet.whitespacesAndNewlines.contains($0) }
  let clean = String(String.UnicodeScalarView(kept)).lowercased()
  let parts = clean.split(separator: "+").map(String.init)
  var flags: CGEventFlags = []
  for m in parts.dropLast() {
    switch m {
    case "cmd", "command": flags.insert(.maskCommand)
    case "shift": flags.insert(.maskShift)
    case "alt", "option": flags.insert(.maskAlternate)
    case "ctrl", "control": flags.insert(.maskControl)
    default: return (nil, "unknown modifier \"\(m)\" in \"\(clean)\": use cmd, shift, option or ctrl. Nothing was sent.")
    }
  }
  guard let k = parts.last.flatMap({ keyCodes[$0] }) else { return (nil, "unknown key") }
  return (Combo(key: k, flags: flags), nil)
}

/// As the caller would write it: ctrl+option+shift+cmd+q.
func comboName(_ c: Combo) -> String {
  let mods = [(CGEventFlags.maskControl, "ctrl"), (.maskAlternate, "option"), (.maskShift, "shift"), (.maskCommand, "cmd")]
    .filter { c.flags.contains($0.0) }.map(\.1)
  let key = [53: "escape", 51: "delete", 36: "return"][Int(c.key)] ?? keyCodes.first { $0.value == c.key }?.key ?? "key \(c.key)"
  return (mods + [key]).joined(separator: "+")
}

// For the end-to-end suite only: shortcuts added to the list below (AXLINE_TEST_BLOCK_KEYS, comma-separated), so it can
// run a refused shortcut through the override with one the fixture handles, instead of locking the Mac. It can only
// refuse more.
let testShortcuts: [(combo: Combo, does: String)] = (setting("TEST_BLOCK_KEYS") ?? "").split(separator: ",")
  .compactMap { parseCombo(String($0)).combo }.map { ($0, "is on AXLINE_TEST_BLOCK_KEYS") }

/// Shortcuts that lock or end the session, or can't be undone, and what they do. A combination is refused when it holds
/// one of these, extra modifiers included: option+shift+cmd+q logs out without asking, shift+option+cmd+escape force
/// quits the front app at once (both read from the Apple menu, macOS 26.7). cmd+q stays allowed: agents quit apps,
/// axline has no quit action, and an app with unsaved work asks first.
let systemShortcuts: [(combo: Combo, does: String)] = [
  (Combo(key: 12, flags: [.maskControl, .maskCommand]), "locks the screen, which ends this session until the user unlocks the Mac"),
  (Combo(key: 12, flags: [.maskShift, .maskCommand]), "logs out of macOS and closes every app (with option, without asking)"),
  (Combo(key: 53, flags: [.maskAlternate, .maskCommand]), "opens the Force Quit window (with shift, force quits the front app at once)"),
  (Combo(key: 51, flags: [.maskShift, .maskCommand]), "empties the Trash in Finder, which can't be undone (with option, without asking)"),
] + testShortcuts

/// The user's override. A setting, not a field of act: under MCP nobody asks the user before a call, so a field the
/// model can set would be no consent.
let allowSystemKeys = setting("ALLOW_SYSTEM_KEYS") == "1"
let otherWay = "Reach the goal another way (a window's close button, a menu item that affects only this app). If the user asked for exactly this, tell them: axline refuses it unless they set AXLINE_ALLOW_SYSTEM_KEYS=1 themselves."

/// What a shortcut would do, when axline refuses to send it; nil when it may be sent.
func blocked(_ c: Combo) -> String? {
  allowSystemKeys ? nil : systemShortcuts.first { c.key == $0.combo.key && c.flags.isSuperset(of: $0.combo.flags) }?.does
}
func keyRefusal(_ c: Combo) -> String? { blocked(c).map { "refused: \(comboName(c)) \($0). Nothing was sent. \(otherWay)" } }

// Menu glyphs (Carbon's kMenu…Glyph) for keys that have no character: escape, delete left, delete right.
let glyphKeys: [Int: CGKeyCode] = [27: 53, 23: 51, 10: 117]
// The same keys as a menu item's character: the symbol AX shows (Force Quit's "⎋"), or the control character an app
// set as its key equivalent (backspace 0x08 or delete 0x7F for delete, 0x1B for escape).
let charKeys: [String: CGKeyCode] = ["⎋": 53, "\u{1b}": 53, "⌫": 51, "\u{8}": 51, "\u{7f}": 51, "⌦": 117, "\u{f728}": 117]

/// A menu item's shortcut, nil when it has none, read from the item instead of its title, which is localized. Modifier
/// bits: shift 1, option 2, control 4, 8 = no command key. Force Quit reports char "⎋", virtual key 53, glyph 27.
func menuShortcut(_ item: AXUIElement) -> Combo? {
  let v = attrs(item, [kAXMenuItemCmdCharAttribute, kAXMenuItemCmdVirtualKeyAttribute, kAXMenuItemCmdGlyphAttribute, kAXMenuItemCmdModifiersAttribute])
  let key = (v[0] as? String).flatMap { charKeys[$0] ?? keyCodes[$0.lowercased()] }
    ?? (v[1] as? NSNumber).map { CGKeyCode($0.intValue) }
    ?? (v[2] as? NSNumber).flatMap { glyphKeys[$0.intValue] }
  guard let key else { return nil }
  let m = (v[3] as? NSNumber)?.intValue ?? 0
  var f: CGEventFlags = m & 8 == 0 ? .maskCommand : []
  if m & 1 != 0 { f.insert(.maskShift) }
  if m & 2 != 0 { f.insert(.maskAlternate) }
  if m & 4 != 0 { f.insert(.maskControl) }
  return Combo(key: key, flags: f)
}

func parentOf(_ e: AXUIElement) -> AXUIElement? {
  guard let p = attr(e, kAXParentAttribute), CFGetTypeID(p) == AXUIElementGetTypeID() else { return nil }
  return (p as! AXUIElement)
}

/// Whether a menu item is in the Apple menu after Force Quit: Sleep, Restart, Shut Down, Lock Screen, Log Out. Restart
/// and Shut Down have hidden alternates (option held) that act without asking and have no shortcut to compare, so these
/// go by position, which holds in any language. The Apple menu is the menu bar's first item.
func sessionItem(_ item: AXUIElement) -> Bool {
  guard let menu = parentOf(item), let top = parentOf(menu), let bar = parentOf(top),
        (attr(bar, kAXRoleAttribute) as? String) == "AXMenuBar",
        let first = (attr(bar, kAXChildrenAttribute) as? [AXUIElement])?.first, CFEqual(first, top) else { return false }
  let items = attr(menu, kAXChildrenAttribute) as? [AXUIElement] ?? []
  let forceQuit = { (e: AXUIElement) in menuShortcut(e).map { $0.key == 53 && $0.flags.isSuperset(of: [.maskAlternate, .maskCommand]) } ?? false }
  guard let at = items.firstIndex(where: { CFEqual($0, item) }) else { return false }
  // Force Quit is found by its shortcut. If that can't be read, this can't tell which items follow it, so every item of
  // the Apple menu counts: refusing About This Mac by mistake costs less than restarting the Mac by mistake.
  guard let fq = items.firstIndex(where: forceQuit) else { return true }
  return at > fq
}

/// Why pressing this menu item is refused, or nil.
func menuRefusal(_ item: AXUIElement, title: String? = nil) -> String? {
  if allowSystemKeys { return nil }
  let name = { title ?? (attr(item, kAXTitleAttribute) as? String ?? "") }
  if let c = menuShortcut(item), let does = blocked(c) {
    return "refused: the menu item \"\(name())\" has the shortcut \(comboName(c)), which \(does). Nothing was pressed. \(otherWay)"
  }
  if sessionItem(item) {
    return "refused: \"\(name())\" is one of the Apple menu's sleep, restart, shut down, lock screen and log out items, which interrupt or end the user's session. Nothing was pressed. \(otherWay)"
  }
  return nil
}
/// The menu item a click at this element would press: itself or its parent.
func menuItemAt(_ hit: AXUIElement) -> AXUIElement? {
  var node: AXUIElement? = hit
  for _ in 0..<2 {
    guard let n = node else { return nil }
    if (attr(n, kAXRoleAttribute) as? String) == "AXMenuItem" { return n }
    node = parentOf(n)
  }
  return nil
}

/// Whether key{key} or menu{path} would be refused, without sending or pressing anything. The end-to-end suite checks
/// the decision on shortcuts that must never be sent for real (lock screen, log out) here first.
func checkShortcut(_ r: [String: Any]) -> [String: Any] {
  if let path = r["path"] as? [String] {
    let (item, err) = menuItem(path)
    guard let item else { return ["error": err ?? "menu item not found"] }
    if let why = menuRefusal(item, title: path.last) { return ["refused": why] }
    return ["ok": true]
  }
  let (c, err) = parseCombo(r["key"] as? String ?? "")
  guard let c else { return ["error": err ?? "unknown key"] }
  if let why = keyRefusal(c) { return ["refused": why] }
  return ["ok": true, "key": comboName(c)]
}

/// Whether the observed window is its app's focused window. Compared by identity, or by title and frame
/// for apps that hand out new element objects on every read. An app without a real focused window counts
/// as fine: there is nothing to compare, and raising wouldn't change that.
func windowInFront() -> Bool {
  guard let w = currentWindow, let app = currentApp,
        let f = attr(AXUIElementCreateApplication(app.processIdentifier), kAXFocusedWindowAttribute) else { return true }
  let fw = f as! AXUIElement
  if CFEqual(fw, w) { return true }
  let names = [kAXRoleAttribute, kAXTitleAttribute, kAXPositionAttribute, kAXSizeAttribute]
  let a = attrs(fw, names), b = attrs(w, names)
  if !isWindow(a[0] as? String ?? "") { return true }
  return (a[1] as? String) == (b[1] as? String) && rect(a[2], a[3]) != nil && rect(a[2], a[3]) == rect(b[2], b[3])
}

/// Bring the observed app and window to the front, so input lands there and the user sees what the agent
/// works on. Free when they already are in front (no re-ordering, no waiting); otherwise raises, activates
/// and waits until the app holds keyboard focus. Returns true when it had to bring something forward.
@discardableResult func bringForward() -> Bool {
  guard let app = currentApp else { return false }
  let appFront = isFrontmost(app)
  if appFront && windowInFront() { return false }
  let raise = {
    guard let w = currentWindow else { return }
    AXUIElementSetAttributeValue(w, kAXMainAttribute as CFString, kCFBooleanTrue)
    AXUIElementPerformAction(w, kAXRaiseAction as CFString)
  }
  raise()
  if !appFront {
    app.activate()
    waitFor(0.5) { isFrontmost(app) }
    if !windowInFront() { raise() }
  }
  // Short: a window that never reports as focused (odd apps) must not cost every action much.
  waitFor(0.15) { windowInFront() }
  return true
}

/// Make sure keystrokes land in the app we observed, not whatever holds system focus.
@discardableResult func focusTarget() -> Bool {
  guard bringForward() else { return false }
  // Focus is reported a little before the window takes key events.
  usleep(50_000)
  return true
}

// Input goes through the normal system path; focusTarget() has already put the observed app in front.
// (Posting straight to the app's pid drops typed text in apps like Notes.)
func send(_ ev: CGEvent?) { ev?.post(tap: .cghidEventTap) }

/// Press modifiers down for real and release them afterwards: flags on the key event alone can leave
/// the system thinking a modifier is still held (selection kept extending, later clicks shift-clicked).
func postKey(_ code: CGKeyCode, flags: CGEventFlags = []) {
  let mods: [(CGEventFlags, CGKeyCode)] = [(.maskCommand, 55), (.maskShift, 56), (.maskAlternate, 58), (.maskControl, 59)].filter { flags.contains($0.0) }
  var held: CGEventFlags = []
  func post(_ k: CGKeyCode, _ down: Bool) {
    let ev = CGEvent(keyboardEventSource: nil, virtualKey: k, keyDown: down); ev?.flags = held; send(ev)
  }
  for (f, k) in mods { held.insert(f); post(k, true) }
  post(code, true); post(code, false)
  for (f, k) in mods.reversed() { held.remove(f); post(k, false) }
}

/// The menu item at a title path, e.g. ["前往", "下载"], or why there is none. Matches titles exactly first, then by prefix.
func menuItem(_ path: [String]) -> (item: AXUIElement?, error: String?) {
  guard let app = currentApp, !path.isEmpty else { return (nil, "no app or empty path") }
  let root = AXUIElementCreateApplication(app.processIdentifier)
  guard let bar = attr(root, kAXMenuBarAttribute) else { return (nil, "no menu bar") }
  var node = bar as! AXUIElement
  for (i, name) in path.enumerated() {
    var kids = attr(node, kAXChildrenAttribute) as? [AXUIElement] ?? []
    // A menu bar item / submenu item holds its items inside an AXMenu child.
    if i > 0, let menu = kids.first(where: { (attr($0, kAXRoleAttribute) as? String) == "AXMenu" }) {
      kids = attr(menu, kAXChildrenAttribute) as? [AXUIElement] ?? []
    }
    let titled = kids.map { ($0, (attr($0, kAXTitleAttribute) as? String ?? "").trimmingCharacters(in: .whitespaces)) }
    guard let hit = titled.first(where: { $0.1 == name }) ?? titled.first(where: { !$0.1.isEmpty && $0.1.hasPrefix(name) }) else {
      let options = titled.map(\.1).filter { !$0.isEmpty }.prefix(30).joined(separator: ", ")
      return (nil, "menu item '\(name)' not found; options: \(options)")
    }
    node = hit.0
  }
  return (node, nil)
}

/// Click a menu item by its title path, unless it is refused (menuRefusal).
func pressMenu(_ path: [String]) -> String? {
  let (item, err) = menuItem(path)
  guard let node = item else { return err }
  if let why = menuRefusal(node, title: path.last) { return why }
  if let f = frame(node) { Overlay.shared.point(at: f, click: true) }
  return AXUIElementPerformAction(node, kAXPressAction as CFString) == .success ? nil : "press failed"
}

func clickAt(_ p: CGPoint, count: Int = 1) {
  CGEvent(mouseEventSource: nil, mouseType: .mouseMoved, mouseCursorPosition: p, mouseButton: .left)?.post(tap: .cghidEventTap)
  usleep(20_000)
  for n in 1...count {
    for t in [CGEventType.leftMouseDown, .leftMouseUp] {
      let ev = CGEvent(mouseEventSource: nil, mouseType: t, mouseCursorPosition: p, mouseButton: .left)
      ev?.setIntegerValueField(.mouseEventClickState, value: Int64(n))  // 2 = the second click of a double click
      ev?.post(tap: .cghidEventTap)
    }
  }
}

/// The window-like element that holds `e`, `e` itself included: a window, or a sheet, popover, menu or drawer,
/// which the window server shows as windows of their own above it. AXWindow alone won't do: a sheet's and a
/// popover's controls answer it with the window underneath (seen on the fixture, macOS 26). Nil when there is none
/// (the menu bar). One call per level.
func ownWindow(_ e: AXUIElement) -> AXUIElement? {
  var node = e
  for _ in 0..<60 {
    let v = attrs(node, [kAXRoleAttribute, kAXParentAttribute])
    if ["AXWindow", "AXSheet", "AXPopover", "AXMenu", "AXDrawer"].contains(v[0] as? String ?? "") { return node }
    guard let p = v[1], CFGetTypeID(p) == AXUIElementGetTypeID() else { return nil }
    node = p as! AXUIElement
  }
  return nil
}

func sameWindow(_ a: AXUIElement?, _ b: AXUIElement?) -> Bool {
  guard let a, let b else { return a == nil && b == nil }
  if CFEqual(a, b) { return true }
  let names = [kAXRoleAttribute, kAXPositionAttribute, kAXSizeAttribute]
  let x = attrs(a, names), y = attrs(b, names)
  return (x[0] as? String) == (y[0] as? String) && rect(x[1], x[2]) != nil && rect(x[1], x[2]) == rect(y[1], y[2])
}

/// Why a click at `p` would not reach `el`, or nil when it would: what is at that point must be in `el`'s own
/// window (`ownWindow`). Asked of the system's hit test, which goes by what takes the click: it skips windows that
/// let clicks through, such as the helper's overlay and other apps' full-screen overlays (one at layer 1000 covered
/// the whole screen on the test Mac and the fixture was still found under it). About 1 ms once warm, 30-60 ms the
/// first time (fixture). When it can't answer, the on-screen window list decides instead.
func clickBlocked(_ el: AXUIElement, at p: CGPoint) -> String? {
  var pid: pid_t = 0
  AXUIElementGetPid(el, &pid)
  let mine = ownWindow(el)
  let at = "at its position (\(Int(p.x)),\(Int(p.y)))"
  let app = { (q: pid_t) in NSRunningApplication(processIdentifier: q)?.localizedName ?? "another app" }
  var hit: AXUIElement?
  let err = AXUIElementCopyElementAtPosition(systemWide, Float(p.x), Float(p.y), &hit)
  if err == .success, let hit {
    var hp: pid_t = 0
    AXUIElementGetPid(hit, &hp)
    if hp != pid { return "a window of \(app(hp)) is \(at)" }
    let theirs = ownWindow(hit)
    if sameWindow(mine, theirs) { return nil }
    let what = theirs.map { attr($0, kAXRoleAttribute) as? String ?? "" }.map {
      ["AXSheet": "a sheet", "AXPopover": "a popover", "AXMenu": "an open menu", "AXDrawer": "a drawer"][$0] ?? "another window of the app" } ?? "something else"
    return "\(what) is \(at)"
  }
  // No hit test (the app there doesn't answer it): the frontmost window at the point that takes part in normal
  // window ordering (below the Dock's level: menus, the menu bar and overlays are above it) must be el's window.
  guard let w = mine, let wf = frame(w) else { return "can't tell what is \(at) (accessibility error \(err.rawValue))" }
  let list = CGWindowListCopyWindowInfo([.optionOnScreenOnly, .excludeDesktopElements], kCGNullWindowID) as? [[String: Any]] ?? []
  for info in list {
    let layer = info[kCGWindowLayer as String] as? Int ?? 0
    guard layer >= 0, layer < Int(CGWindowLevelForKey(.dockWindow)), (info[kCGWindowAlpha as String] as? Double ?? 1) > 0,
          let owner = info[kCGWindowOwnerPID as String] as? pid_t, owner != getpid(),
          let b = info[kCGWindowBounds as String] as? [String: CGFloat] else { continue }
    let r = CGRect(x: b["X"] ?? 0, y: b["Y"] ?? 0, width: b["Width"] ?? 0, height: b["Height"] ?? 0)
    guard r.contains(p) else { continue }
    if owner != pid { return "a window of \(app(owner)) is \(at)" }
    let close = abs(r.minX - wf.minX) < 2 && abs(r.minY - wf.minY) < 2 && abs(r.width - wf.width) < 2 && abs(r.height - wf.height) < 2
    return close ? nil : "another window of the app is \(at)"
  }
  return "no window of the app is \(at)"
}

/// A real click (or double click) at the middle of `el`'s frame `f`; the user's cursor is put back afterwards.
/// Sent only when the point shows `el`'s own window: else it would land in whatever is on top there (once, the
/// window the user was typing in). Returns the refusal, for the caller's error, when it doesn't send.
func realClick(_ el: AXUIElement, _ f: CGRect, count: Int = 1) -> String? {
  // A click that lands while the app is still coming forward gets lost, so give activation time.
  // focusTarget already waited until the app and window report focus (Safari takes clicks right then,
  // 5 of 5); the margin is for Electron apps, where this was first seen. Free when already in front.
  if focusTarget() { usleep(150_000) }
  let p = CGPoint(x: f.midX, y: f.midY)
  if let why = clickBlocked(el, at: p) {
    return "not clicked: \(why), so the click would land there instead. Nothing was sent. Close or answer what covers it, or scroll the element into view, then observe and try again."
  }
  let saved = CGEvent(source: nil)?.location
  clickAt(p, count: count)
  if let saved { usleep(30_000); CGWarpMouseCursorPosition(saved) }
  return nil
}

/// Select a row or file item through the container that holds the selection: AXSelectedRows on a row's table,
/// else AXSelectedChildren on the nearest of 3 ancestors that lets it be set (the list of a Finder column; in
/// icon view the list above the item's section). `extend` keeps what is selected. Returns how many are selected
/// then, or nil when nothing took it or the item doesn't show as selected afterwards (a set that "succeeds"
/// without effect must not pass for a click). `shown` is the listed element, which may be the one that reports it.
func select(_ item: AXUIElement, shownBy shown: AXUIElement, extend: Bool) -> Int? {
  var node = item
  for level in 0..<3 {
    guard let p = attr(node, kAXParentAttribute), CFGetTypeID(p) == AXUIElementGetTypeID() else { return nil }
    node = p as! AXUIElement
    for name in level == 0 ? [kAXSelectedRowsAttribute, kAXSelectedChildrenAttribute] : [kAXSelectedChildrenAttribute] {
      var can: DarwinBoolean = false
      guard AXUIElementIsAttributeSettable(node, name as CFString, &can) == .success, can.boolValue else { continue }
      var items = extend ? (attr(node, name) as? [AXUIElement]) ?? [] : []
      if !items.contains(where: { CFEqual($0, item) }) { items.append(item) }
      guard AXUIElementSetAttributeValue(node, name as CFString, items as CFArray) == .success else { continue }
      // Finder shows the selection a moment after the set returns. An item that doesn't say whether it is
      // selected is taken at its word.
      let says = { [item, shown].compactMap { attr($0, kAXSelectedAttribute) as? Bool } }
      if says().isEmpty || waitFor(0.3, { says().contains(true) }) { return items.count }
      return nil
    }
  }
  return nil
}

/// The element that takes AXOpen: the listed one, or one inside its row or group (in list view the name field
/// in the row's first cell; in the sidebar the row's cell).
func actionNames(_ e: AXUIElement) -> [String] {
  var names: CFArray?
  return AXUIElementCopyActionNames(e, &names) == .success ? (names as? [String]) ?? [] : []
}

func opener(_ el: AXUIElement, in row: AXUIElement?) -> AXUIElement? {
  let opens = { (e: AXUIElement) -> Bool in actionNames(e).contains("AXOpen") }
  if opens(el) { return el }
  func search(_ e: AXUIElement, _ depth: Int) -> AXUIElement? {
    for c in attr(e, kAXChildrenAttribute) as? [AXUIElement] ?? [] {
      if opens(c) { return c }
      if depth < 3, let hit = search(c, depth + 1) { return hit }
    }
    return nil
  }
  return row.flatMap { search($0, 1) }
}

/// Insert text at an element's caret (replacing its selection) through accessibility. True only when the
/// value really changed: some apps answer "success" and ignore it.
func insertText(_ el: AXUIElement, _ text: String) -> Bool {
  let before = attr(el, kAXValueAttribute) as? String
  return AXUIElementSetAttributeValue(el, kAXSelectedTextAttribute as CFString, text as CFString) == .success
    && (attr(el, kAXValueAttribute) as? String) != before
}

/// The element that has keyboard focus in the observed app, if any.
func focusedElement() -> AXUIElement? {
  guard let app = currentApp, let f = attr(AXUIElementCreateApplication(app.processIdentifier), kAXFocusedUIElementAttribute),
        CFGetTypeID(f) == AXUIElementGetTypeID() else { return nil }
  return (f as! AXUIElement)
}

/// The text field or area that has keyboard focus in the observed app (e.g. Finder's rename field), if any. Never a
/// password field: text goes into one only by its ref.
func focusedText() -> (el: AXUIElement, role: String)? {
  guard let e = focusedElement() else { return nil }
  let v = attrs(e, [kAXRoleAttribute, kAXSubroleAttribute])
  let role = v[0] as? String ?? ""
  return ["AXTextField", "AXTextArea", "AXSearchField", "AXComboBox"].contains(role) && !isSecure(role, v[1] as? String) ? (e, role) : nil
}

/// Whether keyboard focus is on `e`. Compared by identity, or by frame for apps that hand out new element objects.
func hasFocus(_ e: AXUIElement) -> Bool {
  guard let f = focusedElement() else { return false }
  return CFEqual(f, e) || (frame(e).map { $0 == frame(f) } ?? false)
}

/// The refusal for keys that would go into a password field the caller didn't name by its ref (`named`), or nil.
func secureFocus(except named: AXUIElement?) -> String? {
  guard let e = focusedElement() else { return nil }
  let v = attrs(e, [kAXRoleAttribute, kAXSubroleAttribute])
  guard isSecure(v[0] as? String, v[1] as? String), !(named.map(hasFocus) ?? false) else { return nil }
  return "refused: keyboard focus is in a password field (SecureTextField), and axline types into one only when given its ref. Nothing was typed. To fill it in, pass its ref: type{text, ref}; to type somewhere else, press that field first."
}

/// Whether an element sits in a web page. A listed element says so from the walk that found it; any other
/// is climbed up to 40 parents (one call each).
func inWebArea(_ e: AXUIElement) -> Bool {
  if let n = refNumbers[e], let t = live["e\(n)"], CFEqual(t.el, e) { return t.web }
  var node = e
  for _ in 0..<40 {
    let v = attrs(node, [kAXRoleAttribute, kAXParentAttribute])
    if (v[0] as? String) == "AXWebArea" { return true }
    guard let p = v[1], CFGetTypeID(p) == AXUIElementGetTypeID() else { return false }
    node = p as! AXUIElement
  }
  return false
}

/// Focused or main window of an app we just brought up, so later input in the same batch goes there.
func frontWindow(_ a: NSRunningApplication) -> AXUIElement? {
  let v = attrs(AXUIElementCreateApplication(a.processIdentifier), [kAXFocusedWindowAttribute, kAXMainWindowAttribute])
  return v.lazy.compactMap { $0.map { $0 as! AXUIElement } }.first
}

func act(_ r: [String: Any]) -> [String: Any] {
  let action = r["action"] as? String ?? ""
  if !AXIsProcessTrusted() && !["open_app", "open_url"].contains(action) { return ["error": noPermission] }
  // Keys and clicks would land on the lock screen (typed text in its password field).
  if screenLockedCached() { return ["error": lockedError] }
  // Input with no app observed goes to the frontmost app, which may be one the user denied. (An observed app was
  // checked when it was observed; open_app and open_url check the app they bring up.)
  if !["open_app", "open_url"].contains(action), let a = currentApp ?? frontmostApp(), let why = refusedApp(a) { return ["error": why] }
  let ref = r["ref"] as? String
  let t = ref.flatMap { live[$0] }
  let el = t?.el
  // An open menu's items are listed, so a press can reach Lock Screen without menu{path}. Before the overlay, which
  // would show a click.
  if let t, t.role == "AXMenuItem", ["press", "open"].contains(action), let why = menuRefusal(t.el) { return ["error": why] }
  var res: [String: Any] = [:]
  if let t { res["target"] = t.info }
  lazy var f = el.flatMap(frame)
  // The cursor flies there while the action already runs; it never holds the action up.
  if Overlay.shared.enabled, let f { Overlay.shared.point(at: f, click: action == "press" || action == "open") }

  switch action {
  case "press":
    guard let t, let el else { return ["error": "unknown ref"] }
    // A file name or cell in a table or file view: AXPress on it does nothing, so select it instead, like a
    // single click (in column view that shows a folder's contents). extend:true adds it to the current
    // selection (like cmd-click).
    let itemish = ["AXRow", "AXCell", "AXStaticText", "AXTextField", "AXImage"].contains(t.role)
    if itemish, let row = t.row, let n = select(row, shownBy: el, extend: (r["extend"] as? Bool) == true) {
      res["via"] = "select"; res["selected"] = n
      break
    }
    // Web content (Electron apps, browsers) often answers AXPress with "success" and ignores it: pages listen
    // for mouse events. So do plain text and a file's name or icon that could not be selected (Finder's column
    // view answered AXPress on a name with success and did nothing). Click those for real.
    let silent = ["AXStaticText", "AXTextField", "AXImage"].contains(t.role) && (t.role == "AXStaticText" || t.row != nil)
    if !silent && !(t.web && (f?.width ?? 0) > 0) {
      let err = AXUIElementPerformAction(el, kAXPressAction as CFString)
      if err == .success { break }
      // A click in its place is sent only when the press cannot have happened: otherwise it may be pressed twice.
      // Timeout (-25204): the app got the press and hasn't answered within the 1 s messaging timeout, which is
      // what a button whose action runs a modal alert does (the fixture's Show Alert: -25204 after 1.003 s, the
      // alert up). So it was delivered; the next read shows what it did.
      if err == .cannotComplete { break }
      if err == .invalidUIElement { return ["error": "press failed: the element is gone. Observe again and use a fresh ref."] }
      // -25206 says there is no such action (the fixture's label "Right-click me"). Other codes can't be taken at
      // their word: Finder answers AXOpen with -25205 even when it opens the item (plan 03). They mean "not
      // pressed" only when the element doesn't list AXPress at all (the fixture's NSBrowser items answer -25205
      // and list only AXShowMenu and AXConfirm).
      if err != .actionUnsupported && actionNames(el).contains(kAXPressAction) {
        return ["error": "press failed (accessibility error \(err.rawValue)), but it may still have reached the app, so no click was sent in its place. Observe to see whether it worked before trying again."]
      }
    }
    // Web content, text, an item that couldn't be selected, or an element without a press action (cells, rows):
    // a real click at its center.
    guard let f, f.width > 0 else { return ["error": "press failed: it has no press action and no place on screen to click"] }
    if let refused = realClick(el, f) { return ["error": refused] }
    res["via"] = "click"
  case "open":
    // What a double click does to a file, folder or sidebar place. Select it first: Finder's AXOpen in list
    // view opened an item that wasn't selected in only 2 of 4 tries, a selected one every time; and cmd+down
    // (Finder's Open) needs the selection.
    guard let t, let el else { return ["error": "unknown ref"] }
    let selected = t.row.flatMap { select($0, shownBy: el, extend: false) } != nil
    if let o = opener(el, in: t.row) {
      // Finder answers AXOpen with an error (-25205) even when it opens the item, so the result says nothing;
      // the caller sees on the next screen whether it worked.
      AXUIElementPerformAction(o, "AXOpen" as CFString)
      res["via"] = "open"
    } else if let f = frame(el), f.width > 0 {  // read again: selecting can scroll a column view sideways
      // No AXOpen (a table that isn't a file list): double-click it. cmd+down, Finder's Open, means nothing
      // in most apps: on an Activity Monitor process row it did nothing, a double click opened its window.
      if let refused = realClick(el, f, count: 2) { return ["error": refused] }
      res["via"] = "double-click"
    } else if selected {
      focusTarget()
      postKey(125, flags: .maskCommand)  // cmd+down: opens the selection in file lists
      res["via"] = "key"
    } else {
      return ["error": "open failed: nothing to open here; use press"]
    }
  case "set_value":
    guard let el, let t = r["text"] as? String else { return ["error": ref != nil && el == nil ? "unknown ref" : "bad args"] }
    AXUIElementSetAttributeValue(el, kAXFocusedAttribute as CFString, kCFBooleanTrue)
    if AXUIElementSetAttributeValue(el, kAXValueAttribute as CFString, t as CFString) != .success { return ["error": "set failed"] }
  case "type":
    let text = r["text"] as? String ?? ""
    if ref != nil && el == nil { return ["error": "unknown ref"] }
    // Insert at the caret through accessibility: no dependence on keyboard focus, and no input method in
    // the way (a Pinyin IME turns typed letters into candidates). With a ref, that field is focused first.
    // Without one, the text element that has focus in the observed app is used as it is (focusing a field
    // again can select all its text). Line breaks typed into a one-line field submit it, which inserting
    // them wouldn't, so such text goes through the keyboard. So do web pages: they take inserted text without
    // firing input events, so a React/Vue form keeps its old state while showing the text, and the value check
    // can't tell.
    // A field that a shortcut has just opened may take focus only a little later (Finder's name field
    // ~0.5 s after cmd+shift+n): typing before that lands in the file list, so wait briefly for one.
    // A password field gets text only by its ref, and only by the keyboard: insertText reads the value to see whether
    // it took, and the fixture's field answers AXSelectedText with success and ignores it.
    if let el, t?.secure == true {
      AXUIElementSetAttributeValue(el, kAXFocusedAttribute as CFString, kCFBooleanTrue)
    } else if let el {
      AXUIElementSetAttributeValue(el, kAXFocusedAttribute as CFString, kCFBooleanTrue)
      if insertText(el, text) { res["via"] = "ax"; break }
    } else if let why = secureFocus(except: nil) {
      return ["error": why]
    } else if let f = focusedText() ?? { var g: (el: AXUIElement, role: String)?; waitFor(0.6) { g = focusedText(); return g != nil }; return g }(),
              f.role == "AXTextArea" || !text.contains(where: { $0.isNewline || $0 == "\t" }),
              !inWebArea(f.el), insertText(f.el, text) {
      res["via"] = "ax"; break
    }
    focusTarget()
    // Keys land wherever focus is now: not in a password field the caller didn't name, and a password not anywhere
    // else (in the user name field next to it, where it would show).
    if let why = secureFocus(except: el) { return ["error": why] }
    if let el, t?.secure == true, !hasFocus(el) {
      return ["error": "not typed: the password field didn't take keyboard focus, so the text would land in another field. Nothing was typed. Press the field, then type again with its ref."]
    }
    res["via"] = "keyboard"
    for ch in text.utf16 {
      for down in [true, false] {
        let ev = CGEvent(keyboardEventSource: nil, virtualKey: 0, keyDown: down)
        var c = ch
        ev?.keyboardSetUnicodeString(stringLength: 1, unicodeString: &c)
        ev?.flags = []
        send(ev)
      }
    }
  case "key":
    // "return", "cmd+n", "cmd+shift+left" ...
    let (combo, bad) = parseCombo(r["key"] as? String ?? "")
    guard let c = combo else { return ["error": bad ?? "unknown key"] }
    if let why = keyRefusal(c) { return ["error": why] }
    focusTarget()
    let times = max(1, min(50, (r["repeat"] as? Int) ?? 1))
    for i in 0..<times { if i > 0 { usleep(30_000) }; postKey(c.key, flags: c.flags) }
  case "scroll":
    // Scroll wheel over the element (or the observed window). direction: down/up, amount in pages-ish lines.
    // A table's own frame spans all its rows (mostly off-screen): aim at the visible part of it.
    if ref != nil && el == nil { return ["error": "unknown ref"] }
    let win = currentWindow.flatMap(frame)
    var area = f ?? win
    if let e = el, let p = attr(e, kAXParentAttribute).map({ $0 as! AXUIElement }),
       (attr(p, kAXRoleAttribute) as? String) == "AXScrollArea", let pf = frame(p) { area = pf }
    if let w = win, let g = area { area = g.intersection(w).isNull ? w : g.intersection(w) }
    guard let area else { return ["error": "nothing to scroll"] }
    focusTarget()
    let lines = Int32(((r["amount"] as? Int) ?? 10)) * ((r["direction"] as? String) == "up" ? 1 : -1)
    let at = CGPoint(x: area.midX, y: area.midY)
    // The wheel goes to whatever window is there, which may be a denied app's covering the observed one.
    if let a = appAt(at).app, let why = refusedApp(a) { return ["error": why] }
    let saved = CGEvent(source: nil)?.location
    CGEvent(mouseEventSource: nil, mouseType: .mouseMoved, mouseCursorPosition: at, mouseButton: .left)?.post(tap: .cghidEventTap)
    usleep(30_000)
    let wheel = CGEvent(scrollWheelEvent2Source: nil, units: .line, wheelCount: 1, wheel1: lines, wheel2: 0, wheel3: 0)
    wheel?.location = at  // routed by its own position, not wherever the cursor is when it's delivered
    wheel?.post(tap: .cghidEventTap)
    // With its own position the wheel landed even with no wait at all (System Settings list, Safari page),
    // but apps that look at the live cursor position would scroll wherever it is put back to: scrolls are
    // rare, so keep a margin before restoring it (was 150 ms).
    usleep(100_000)
    if let saved { CGWarpMouseCursorPosition(saved) }
  case "find_text":
    let found = findText(r["query"] as? String ?? "")
    if let err = found["error"] { return ["error": err] }
    let hits = found["hits"] as? [String] ?? []
    res["note"] = hits.isEmpty ? "no text found" : hits.joined(separator: "\n")
      + ((found["truncated"] as? Bool) == true ? "\n(only the first \(hits.count) hits; use a more specific text)" : "")
  case "click_at":
    // Global point (top-left origin). Real click; the user's cursor is put back afterwards.
    guard let x = r["x"] as? Double, let y = r["y"] as? Double else { return ["error": "click_at needs x,y"] }
    let pt = CGPoint(x: x, y: y)
    // An open menu's item at the point is judged as it is now, and the window isn't raised for it: raising closes the
    // menu, and the click would land on whatever lies under it (on the fixture, a click_at on an open menu's item
    // answered ok and clicked the window below, at 290,168).
    let onMenu = appAt(pt).hit.flatMap(menuItemAt)
    if let item = onMenu, let why = menuRefusal(item) { return ["error": why] }
    // Same as web clicks: a click during activation gets lost.
    if onMenu == nil, focusTarget() { usleep(100_000) }
    // A point can be anywhere: on a denied app's window, or on an open menu's Lock Screen. ~1 ms (clickBlocked).
    let (owner, hit) = appAt(pt)
    if let a = owner, let why = refusedApp(a) { return ["error": why] }
    if let item = hit.flatMap(menuItemAt), let why = menuRefusal(item) { return ["error": why] }
    Overlay.shared.point(at: CGRect(x: x - 12, y: y - 12, width: 24, height: 24), click: true)
    let saved = CGEvent(source: nil)?.location
    clickAt(pt)
    if let saved { usleep(30_000); CGWarpMouseCursorPosition(saved) }
    res["target"] = "Point \(Int(x)),\(Int(y))"
  case "menu":
    guard let path = r["path"] as? [String] else { return ["error": "menu needs path"] }
    focusTarget()
    if let err = pressMenu(path) { return ["error": err] }
    res["target"] = "Menu " + path.joined(separator: " > ")
  case "open_app":
    var name = r["name"] as? String ?? ""
    if let why = refusedName(name) { return ["error": why] }
    let open = { (what: String) throws -> Bool in
      let p = Process()
      p.executableURL = URL(fileURLWithPath: "/usr/bin/open")
      p.arguments = ["-a", what]
      p.standardError = FileHandle.nullDevice  // the reply says it
      try p.run(); p.waitUntilExit()
      return p.terminationStatus == 0
    }
    do {
      if try !open(name) {
        // Its name in another language than the system's, perhaps. Checked like the name was, before it launches.
        guard let url = appBundle(translated: name) else { return ["error": "no app named \(name)"] }
        if let why = refusedBundle(url, shown: name) { return ["error": why] }
        guard try open(url.path) else { return ["error": "no app named \(name)"] }
        name = url.deletingPathExtension().lastPathComponent
      }
    } catch { return ["error": "\(error)"] }
    // `open` succeeds even when the app dies on launch, so wait until it is really running (Electron apps
    // take a few seconds) and say so if it never shows up.
    var up: NSRunningApplication?
    for _ in 0..<40 { if let a = runningApp(name) { up = a; break }; Thread.sleep(forTimeInterval: 0.2) }
    guard let a = up else { return ["error": "\(name) was launched but is not running (it quit on start or is still loading); retry once with open_app, then report it"] }
    if let why = refusedApp(a) { return ["error": why] }  // the name led to a denied app refusedName couldn't see
    // Later keystrokes in the same batch must go to this app, not the one observed before: wait until it
    // is in front with a window (a fresh launch shows one only after a moment; an app that opens none gets
    // 1.5 s). An app launched for a background process like this one may stay behind (Chess did), so bring
    // it forward ourselves. Then wait until the on-screen window list shows it in front too: an observe
    // without an app name goes by that list, and while it lags it would pick the previous app and bring
    // that one back. At most 2 s in all.
    let t0 = Date()
    waitFor(1.5) { isFrontmost(a) && frontWindow(a) != nil || frontWindow(a) != nil && Date().timeIntervalSince(t0) > 0.3 }
    currentApp = a
    currentWindow = frontWindow(a)
    bringForward()
    if currentWindow != nil {
      waitFor(max(0, 2 - Date().timeIntervalSince(t0))) { frontmostApp()?.processIdentifier == a.processIdentifier }
    }
  case "open_url":
    guard let u = URL(string: r["url"] as? String ?? "") else { return ["error": "bad url"] }
    // Wait until the app that handles the URL is in front, also in the on-screen window list (an observe
    // without an app name goes by that list and would otherwise bring the previous app back), at most 1.5 s;
    // then until its window shows something new (a new tab or page title), within the second this used to
    // sleep, so the next read doesn't see the old screen.
    let handlerURL = NSWorkspace.shared.urlForApplication(toOpen: u)
    if let h = handlerURL, let why = refusedBundle(h, shown: h.deletingPathExtension().lastPathComponent) { return ["error": why] }
    let handler = handlerURL.flatMap { Bundle(url: $0)?.bundleIdentifier }
    let appNow = { handler.flatMap { NSRunningApplication.runningApplications(withBundleIdentifier: $0).first } }
    let titleNow = { () -> String? in appNow().flatMap(frontWindow).flatMap { attr($0, kAXTitleAttribute) as? String } }
    let before = titleNow()
    let t0 = Date()
    NSWorkspace.shared.open(u)
    if handler == nil { Thread.sleep(forTimeInterval: 1.0) }
    waitFor(handler == nil ? 0 : 1.5) {
      guard let a = appNow() else { return false }
      return isFrontmost(a) && frontmostApp()?.processIdentifier == a.processIdentifier
    }
    waitFor(max(0, 1.0 - Date().timeIntervalSince(t0))) { titleNow().map { $0 != before } ?? false }
    // Later keystrokes in the same batch go to the browser, not the app observed before.
    if let a = appNow() { currentApp = a; currentWindow = frontWindow(a) }
  default: return ["error": "unknown action"]
  }
  res["ok"] = true
  return res
}

// MARK: - Overlay

final class OverlayView: NSView {
  var cursor: CGPoint?            // view coordinates
  var windowGlow: CGRect?
  var elementGlow: CGRect?
  var ripples: [(at: CGPoint, t: CGFloat)] = []
  let accent = NSColor(calibratedRed: 0.95, green: 0.55, blue: 0.2, alpha: 1)

  override func draw(_ dirty: NSRect) {
    if let w = windowGlow {
      for (i, a) in [(0, 0.9), (3, 0.35), (7, 0.15)] {
        accent.withAlphaComponent(a).setStroke()
        let p = NSBezierPath(roundedRect: w.insetBy(dx: CGFloat(-i), dy: CGFloat(-i)), xRadius: 12, yRadius: 12)
        p.lineWidth = 3; p.stroke()
      }
    }
    if let e = elementGlow {
      accent.withAlphaComponent(0.18).setFill()
      let p = NSBezierPath(roundedRect: e.insetBy(dx: -3, dy: -3), xRadius: 6, yRadius: 6)
      p.fill(); accent.setStroke(); p.lineWidth = 2; p.stroke()
    }
    for (r, t) in ripples where t > 0 {
      let rad = 8 + 26 * (1 - t)
      accent.withAlphaComponent(t * 0.8).setStroke()
      let p = NSBezierPath(ovalIn: CGRect(x: r.x - rad, y: r.y - rad, width: rad * 2, height: rad * 2))
      p.lineWidth = 3; p.stroke()
    }
    if let c = cursor {
      // Arrow cursor with its tip at c.
      let pts: [CGPoint] = [(0, 0), (0, -20), (5, -15), (9, -24), (12, -23), (8, -14), (15, -14)].map { CGPoint(x: c.x + $0.0, y: c.y + $0.1) }
      let path = NSBezierPath(); path.move(to: pts[0]); pts.dropFirst().forEach { path.line(to: $0) }; path.close()
      NSGraphicsContext.current?.saveGraphicsState()
      let sh = NSShadow(); sh.shadowBlurRadius = 4; sh.shadowColor = .black.withAlphaComponent(0.4); sh.set()
      accent.setFill(); path.fill()
      NSGraphicsContext.current?.restoreGraphicsState()
      NSColor.white.setStroke(); path.lineWidth = 1.5; path.stroke()
    }
  }
}

/// AXLINE_<name>, else OCU_<name>, its name up to 0.7, so old setups keep working (as core/src/env.ts does).
func setting(_ name: String) -> String? {
  let env = ProcessInfo.processInfo.environment
  return env["AXLINE_" + name] ?? env["OCU_" + name]
}

final class Overlay {
  static let shared = Overlay()
  let enabled = setting("OVERLAY") != "0"
  var window: NSWindow!
  var view: OverlayView!
  var primaryHeight: CGFloat = 0
  var origin: CGPoint = .zero   // overlay window origin in Cocoa global coords

  func setup() {
    guard enabled else { return }
    primaryHeight = NSScreen.screens.first?.frame.height ?? 0
    let union = NSScreen.screens.reduce(CGRect.null) { $0.union($1.frame) }
    origin = union.origin
    window = NSWindow(contentRect: union, styleMask: .borderless, backing: .buffered, defer: false)
    window.isOpaque = false
    window.backgroundColor = .clear
    window.ignoresMouseEvents = true
    window.level = .screenSaver
    window.hasShadow = false
    window.collectionBehavior = [.canJoinAllSpaces, .stationary, .fullScreenAuxiliary]
    view = OverlayView(frame: CGRect(origin: .zero, size: union.size))
    window.contentView = view
    window.orderFrontRegardless()
  }

  /// AX rect (top-left origin) -> overlay view rect (bottom-left origin).
  func toView(_ r: CGRect) -> CGRect {
    CGRect(x: r.minX - origin.x, y: primaryHeight - r.maxY - origin.y, width: r.width, height: r.height)
  }

  func onMain(_ f: @escaping () -> Void) { if enabled { DispatchQueue.main.async(execute: f) } }

  /// The helper outlives each action, so clear the highlight once things go quiet;
  /// otherwise it sits on a window the agent has long since left.
  var activity = 0
  func scheduleClear() {
    activity += 1
    let mine = activity
    DispatchQueue.main.asyncAfter(deadline: .now() + 1.5) {
      guard mine == self.activity else { return }
      self.view.windowGlow = nil; self.view.elementGlow = nil; self.view.cursor = nil
      self.view.needsDisplay = true
    }
  }

  // A glow refresh made every observe ~8 ms slower even with nothing to redraw (measured with Finder), so a
  // glow that is already lit is only refreshed (to push back the clear) once a second. Caller's thread only.
  var glowSent: (rect: CGRect, at: Date)?
  func glowWindow(_ axFrame: CGRect) {
    guard enabled else { return }
    let g = toView(axFrame)
    if let s = glowSent, s.rect == g, Date().timeIntervalSince(s.at) < 1 { return }
    glowSent = (g, Date())
    onMain {
      if self.view.windowGlow != g { self.view.windowGlow = g; self.view.elementGlow = nil; self.view.needsDisplay = true }
      self.scheduleClear()
    }
  }

  var flight: Timer?
  var owedRipple: CGPoint?  // click target of the flight in progress
  /// Fly the virtual cursor along a curve to the element, highlight it, and ripple there for a click.
  /// Returns at once: the action doesn't wait for the animation. A newer target takes over a flight still
  /// in progress (the earlier click still gets its ripple, where it happened).
  func point(at axFrame: CGRect, click: Bool = false) {
    let target = toView(axFrame)
    let end = CGPoint(x: target.midX, y: target.midY)
    onMain {
      self.flight?.invalidate()
      if let p = self.owedRipple { self.ripple(at: p) }
      self.owedRipple = click ? end : nil
      self.view.elementGlow = nil  // lit when the cursor arrives, so both land together
      let start = self.view.cursor ?? CGPoint(x: end.x - 160, y: end.y - 120)
      let dx = end.x - start.x, dy = end.y - start.y
      let dist = max(hypot(dx, dy), 1)
      // Control point pushed sideways from the midpoint gives the arc.
      let bend = min(dist * 0.3, 140)
      let ctrl = CGPoint(x: (start.x + end.x) / 2 - dy / dist * bend, y: (start.y + end.y) / 2 + dx / dist * bend)
      let duration = min(0.08 + Double(dist) / 4000, 0.22)
      let t0 = CACurrentMediaTime()
      self.flight = Timer.scheduledTimer(withTimeInterval: 1.0 / 120, repeats: true) { timer in
        let raw = min((CACurrentMediaTime() - t0) / duration, 1)
        let t = CGFloat(raw < 0.5 ? 4 * raw * raw * raw : 1 - pow(-2 * raw + 2, 3) / 2)  // ease in-out
        let u = 1 - t
        self.view.cursor = CGPoint(x: u * u * start.x + 2 * u * t * ctrl.x + t * t * end.x,
                                   y: u * u * start.y + 2 * u * t * ctrl.y + t * t * end.y)
        self.view.needsDisplay = true
        if raw >= 1 {
          timer.invalidate(); self.flight = nil
          self.view.elementGlow = target
          if let p = self.owedRipple { self.owedRipple = nil; self.ripple(at: p) }
          self.scheduleClear()
        }
      }
    }
  }

  var rippling: Timer?
  func ripple(at p: CGPoint) {  // main thread
    view.ripples.append((p, 1))
    guard rippling == nil else { return }
    rippling = Timer.scheduledTimer(withTimeInterval: 1.0 / 60, repeats: true) { timer in
      for i in self.view.ripples.indices { self.view.ripples[i].t -= 0.06 }
      self.view.ripples.removeAll { $0.t <= 0 }
      self.view.needsDisplay = true
      if self.view.ripples.isEmpty { timer.invalidate(); self.rippling = nil }
    }
  }
}

// MARK: - Main

// Without permission macOS returns empty trees, not errors. Ask once, which adds the launching app
// (terminal, DeepSeek Harness, ...) to System Settings > Accessibility, so the user only has to tick it.
if !AXIsProcessTrustedWithOptions([kAXTrustedCheckOptionPrompt.takeUnretainedValue() as String: true] as CFDictionary) {
  FileHandle.standardError.write("axline-mac: Accessibility permission missing for the app that launched axline\n".data(using: .utf8)!)
}
let noPermission = "Accessibility permission is missing for the app that launched axline (e.g. DeepSeek Harness or your terminal). Tick it in System Settings > Privacy & Security > Accessibility, then restart that app. Until then nothing can be read or pressed."

// A hung app would otherwise block each AX call for 6 s.
AXUIElementSetMessagingTimeout(systemWide, 1.0)

let app = NSApplication.shared
app.setActivationPolicy(.accessory)  // no Dock icon, never steals focus
Overlay.shared.setup()
followScreenLock()

Thread.detachNewThread {
  // Hosts built on Electron (DeepSeek Harness, VS Code...) set this for their child processes. Passed on
  // to an app we open, it makes Electron apps (WorkBuddy, Slack...) start as plain Node and quit at once.
  for k in ["ELECTRON_RUN_AS_NODE", "ELECTRON_NO_ATTACH_CONSOLE"] { unsetenv(k) }
  while let line = readLine() {
    guard let req = (try? JSONSerialization.jsonObject(with: Data(line.utf8))) as? [String: Any] else { continue }
    var res: [String: Any]
    switch req["cmd"] as? String {
    case "trust": res = ["trusted": AXIsProcessTrusted()]
    // quiet: a repeat read while waiting for the screen to settle; don't raise the window or redraw the glow.
    case "observe": res = observe(req["app"] as? String, quiet: (req["quiet"] as? Bool) == true)
    // max: longest image side in pixels (shrinks only).
    case "screenshot": res = screenshot(maxSide: (req["max"] as? NSNumber)?.intValue)
    // Decides only: never sends a key or presses an item.
    case "check_shortcut": res = checkShortcut(req)
    default: res = act(req)
    }
    res["id"] = req["id"] ?? NSNull()
    let data = try! JSONSerialization.data(withJSONObject: res)
    print(String(data: data, encoding: .utf8)!)
    fflush(stdout)
  }
  exit(0)
}
app.run()
