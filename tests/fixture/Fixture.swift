// AxlineFixture: a small AppKit app for axline's end-to-end tests (tests/e2e/run.ts). Every control reports what
// happened to it: the event is shown in the "status: …" label and appended as one line to the file named by
// AXLINE_FIXTURE_LOG. A test acts through the helper and then reads the log, so it checks what the app saw, not
// only that the screen changed.
//
// The runner also controls the fixture through stdin, one JSON object per line, answered on stdout. These
// commands reset the controls between tests, hand focus to another app, and record whether an action took
// focus or moved the pointer. They never go through the UI, so the hook can't do the helper's work for it.
//
// Build: swiftc -o AxlineFixture.app/Contents/MacOS/AxlineFixture Fixture.swift (run.ts does this).
import AppKit
import WebKit

// MARK: - Events

let logPath = ProcessInfo.processInfo.environment["AXLINE_FIXTURE_LOG"]
let logFile: FileHandle? = {
  guard let p = logPath else { return nil }
  if !FileManager.default.fileExists(atPath: p) { FileManager.default.createFile(atPath: p, contents: nil) }
  let h = FileHandle(forWritingAtPath: p)
  h?.seekToEndOfFile()
  return h
}()
let status = NSTextField(labelWithString: "status: ready")
// Set while reset() puts controls back: programmatic changes fire some of the same notifications.
var muted = false

func emit(_ event: String) {
  if muted { return }
  let line = event.replacingOccurrences(of: "\n", with: " / ")
  status.stringValue = "status: " + line
  logFile?.write((line + "\n").data(using: .utf8)!)
}

// MARK: - Views

final class Flipped: NSView { override var isFlipped: Bool { true } }

func button(_ title: String, _ frame: NSRect, _ action: Selector, type: NSButton.ButtonType = .momentaryPushIn) -> NSButton {
  let b = NSButton(frame: frame)
  b.title = title
  b.setButtonType(type)
  if type == .momentaryPushIn { b.bezelStyle = .rounded }
  b.target = handler
  b.action = action
  return b
}

final class Node: NSObject {
  let name: String
  let children: [Node]?
  init(_ name: String, _ children: [Node]? = nil) { self.name = name; self.children = children }
}

// Fake folders for the browser (column view), like a file list.
let folders = Node("/", [
  Node("Documents", [Node("Report.txt"), Node("Notes.txt"), Node("Projects", [Node("Alpha.txt"), Node("Beta.txt")])]),
  Node("Music", [Node("Song.mp3")]),
  Node("Pictures", [Node("Photo.jpg")]),
  Node("Readme.txt"),
])

// 20 groups of 9 leaves: 200 rows when expanded, like the table.
let groups = (1...20).map { g in Node("Group \(g)", (1...9).map { Node("Leaf \(g).\($0)") }) }

let page = """
<!doctype html>
<html><head><meta charset="utf-8"><title>Fixture Page</title></head>
<body style="font: 14px -apple-system">
<h1>Fixture page</h1>
<p><a href="#next" onclick="send('web link clicked'); return false;">Next page</a></p>
<p><button onclick="send('web button pressed')">Web Button</button></p>
<p><input aria-label="Web input" placeholder="Web input" oninput="send('web input = ' + this.value)"></p>
<script>function send(m) { window.webkit.messageHandlers.axline.postMessage(m) }</script>
</body></html>
"""

final class Handler: NSObject, NSTextFieldDelegate, NSTextViewDelegate, NSTableViewDataSource, NSTableViewDelegate,
  NSOutlineViewDataSource, NSOutlineViewDelegate, NSBrowserDelegate, NSTabViewDelegate, WKScriptMessageHandler,
  WKNavigationDelegate {
  var window: NSWindow!
  var checkbox: NSButton!
  var radios: [NSButton] = []
  var popup: NSPopUpButton!
  var slider: NSSlider!
  var field: NSTextField!
  var secure: NSSecureTextField!
  var textView: NSTextView!
  var table: NSTableView!
  var outline: NSOutlineView!
  var browser: NSBrowser!
  var tabs: NSTabView!
  var web: WKWebView!
  var popover: NSPopover!
  var popoverAnchor: NSButton!
  var contextMenu: NSMenu!
  var contextLabel: NSTextField!
  var cover: NSWindow?
  var markItem: NSMenuItem!
  var sheet: NSWindow?
  var sheetField: NSTextField?
  var alertUp = false
  var pageLoaded: [() -> Void] = []
  var exportLabel: NSTextField!
  var continueButton: NSButton!
  var exportRun = 0  // bumped by every start and by reset, so a reset cancels a pending finish

  // Buttons and the like.
  @objc func pressed(_ b: NSButton) { emit("button \(b.title) pressed") }
  @objc func checked(_ b: NSButton) { emit("checkbox \(b.title) \(b.state == .on ? "on" : "off")") }
  @objc func radio(_ b: NSButton) { emit("radio \(b.title) selected") }
  @objc func picked(_ p: NSPopUpButton) { emit("popup Color = \(p.titleOfSelectedItem ?? "")") }
  @objc func slid(_ s: NSSlider) { emit("slider Volume = \(Int(s.doubleValue.rounded()))") }
  @objc func submitted(_ f: NSTextField) { emit("field Name submitted \(f.stringValue)") }

  // Text.
  func controlTextDidChange(_ n: Notification) {
    guard let f = n.object as? NSTextField else { return }
    // The secret itself is never written anywhere: the suite checks that it doesn't show up in the helper's replies.
    if f === secure { emit("secure field Password changed (\(f.stringValue.count) characters)") }
    else if f === field { emit("field Name = \(f.stringValue)") }
    else if f === sheetField { emit("sheet field = \(f.stringValue)") }
  }
  func textDidChange(_ n: Notification) { emit("text area Notes = \(textView.string)") }

  // Table: 200 rows.
  func numberOfRows(in t: NSTableView) -> Int { 200 }
  func cellView(_ t: NSTableView, _ text: String) -> NSView {
    let id = NSUserInterfaceItemIdentifier("cell")
    let v = t.makeView(withIdentifier: id, owner: nil) as? NSTableCellView ?? {
      let c = NSTableCellView()
      c.identifier = id
      let l = NSTextField(labelWithString: "")
      l.translatesAutoresizingMaskIntoConstraints = false
      c.addSubview(l)
      c.textField = l
      NSLayoutConstraint.activate([l.leadingAnchor.constraint(equalTo: c.leadingAnchor, constant: 4),
                                   l.centerYAnchor.constraint(equalTo: c.centerYAnchor)])
      return c
    }()
    v.textField?.stringValue = text
    return v
  }
  func tableView(_ t: NSTableView, viewFor col: NSTableColumn?, row: Int) -> NSView? { cellView(t, "Row \(row + 1)") }
  func tableViewSelectionDidChange(_ n: Notification) {
    let rows = table.selectedRowIndexes.map { "Row \($0 + 1)" }
    emit(rows.isEmpty ? "table selection cleared" : "table selected \(rows.joined(separator: ", "))")
  }
  @objc func tableOpened(_ t: NSTableView) { if t.clickedRow >= 0 { emit("table opened Row \(t.clickedRow + 1)") } }
  var lastFirstRow = 1
  var scrollDebounce: DispatchWorkItem?
  // Scrolling moves the clip view many times; report where it came to rest.
  @objc func tableScrolled(_ n: Notification) {
    scrollDebounce?.cancel()
    let w = DispatchWorkItem { [self] in
      let first = table.rows(in: table.visibleRect).location + 1
      if first != lastFirstRow { lastFirstRow = first; emit("table scrolled to Row \(first)") }
    }
    scrollDebounce = w
    DispatchQueue.main.asyncAfter(deadline: .now() + 0.25, execute: w)
  }

  // Outline.
  func outlineView(_ o: NSOutlineView, numberOfChildrenOfItem item: Any?) -> Int { (item as? Node)?.children?.count ?? groups.count }
  func outlineView(_ o: NSOutlineView, child i: Int, ofItem item: Any?) -> Any { (item as? Node)?.children?[i] ?? groups[i] }
  func outlineView(_ o: NSOutlineView, isItemExpandable item: Any) -> Bool { (item as? Node)?.children != nil }
  func outlineView(_ o: NSOutlineView, viewFor col: NSTableColumn?, item: Any) -> NSView? { cellView(o, (item as! Node).name) }
  func outlineViewSelectionDidChange(_ n: Notification) {
    let names = outline.selectedRowIndexes.compactMap { (outline.item(atRow: $0) as? Node)?.name }
    emit(names.isEmpty ? "outline selection cleared" : "outline selected \(names.joined(separator: ", "))")
  }
  func outlineViewItemDidExpand(_ n: Notification) { emit("outline expanded \((n.userInfo?["NSObject"] as? Node)?.name ?? "?")") }
  func outlineViewItemDidCollapse(_ n: Notification) { emit("outline collapsed \((n.userInfo?["NSObject"] as? Node)?.name ?? "?")") }
  @objc func outlineOpened(_ o: NSOutlineView) {
    if let n = o.item(atRow: o.clickedRow) as? Node { emit("outline opened \(n.name)") }
  }

  // Browser (column view).
  func rootItem(for b: NSBrowser) -> Any? { folders }
  func browser(_ b: NSBrowser, numberOfChildrenOfItem item: Any?) -> Int { (item as? Node)?.children?.count ?? 0 }
  func browser(_ b: NSBrowser, child i: Int, ofItem item: Any?) -> Any { (item as! Node).children![i] }
  func browser(_ b: NSBrowser, isLeafItem item: Any?) -> Bool { (item as? Node)?.children == nil }
  func browser(_ b: NSBrowser, objectValueForItem item: Any?) -> Any? { (item as? Node)?.name }
  @objc func browsed(_ b: NSBrowser) { emit("browser selected \(b.path())") }
  @objc func browserOpened(_ b: NSBrowser) { emit("browser opened \(b.path())") }
  /// A fresh browser in place of the current one. After the helper's fallback click reached it while the
  /// fixture was in the background, an NSBrowser took every later click, wherever it landed, for one on the
  /// item first clicked (3 of 3 tries), and setPath("/") didn't clear that. Tests mustn't inherit it.
  func renewBrowser() {
    let old = browser!
    browser = makeBrowser()
    browser.frame = old.frame
    old.superview?.replaceSubview(old, with: browser)
  }

  func tabView(_ t: NSTabView, didSelect item: NSTabViewItem?) { emit("tab \(item?.label ?? "") selected") }

  // Web view: the page posts its events here.
  func userContentController(_ c: WKUserContentController, didReceive m: WKScriptMessage) { emit(m.body as? String ?? "") }
  func webView(_ w: WKWebView, didFinish n: WKNavigation!) { let done = pageLoaded; pageLoaded = []; done.forEach { $0() } }

  // Menus.
  @objc func ping(_ i: NSMenuItem) { emit("menu \(i.title)") }
  @objc func mark(_ i: NSMenuItem) { i.state = i.state == .on ? .off : .on; emit("menu \(i.title) \(i.state == .on ? "on" : "off")") }
  @objc func context(_ i: NSMenuItem) { emit("context \(i.title)") }

  // Sheet, alert, popover.
  @objc func showSheet(_ b: NSButton) {
    let s = NSWindow(contentRect: NSRect(x: 0, y: 0, width: 360, height: 140), styleMask: [.titled], backing: .buffered, defer: false)
    let v = Flipped(frame: s.contentRect(forFrameRect: s.frame))
    v.addSubview(NSTextField(labelWithString: "Rename the item"))
    v.subviews[0].frame = NSRect(x: 20, y: 16, width: 320, height: 20)
    let f = NSTextField(frame: NSRect(x: 20, y: 44, width: 320, height: 24))
    f.setAccessibilityLabel("Sheet Name")
    f.delegate = self
    v.addSubview(f)
    let ok = button("OK", NSRect(x: 250, y: 90, width: 90, height: 30), #selector(sheetDone(_:)))
    ok.keyEquivalent = "\r"
    let cancel = button("Cancel", NSRect(x: 150, y: 90, width: 90, height: 30), #selector(sheetDone(_:)))
    cancel.keyEquivalent = "\u{1b}"
    v.addSubview(ok); v.addSubview(cancel)
    s.contentView = v
    sheet = s; sheetField = f
    emit("sheet opened")
    window.beginSheet(s)
  }
  @objc func sheetDone(_ b: NSButton) {
    emit("sheet \(b.title)" + (b.title == "OK" ? " \(sheetField?.stringValue ?? "")" : ""))
    closeSheet()
  }
  func closeSheet() { if let s = sheet { window.endSheet(s); s.orderOut(nil) }; sheet = nil; sheetField = nil }

  // A modal alert, run from the button's action as many apps do: the press only returns once the alert is gone.
  @objc func showAlert(_ b: NSButton) {
    let a = NSAlert()
    a.messageText = "Delete all rows?"
    a.informativeText = "This can't be undone."
    a.addButton(withTitle: "Delete")
    a.addButton(withTitle: "Cancel")
    emit("alert opened")
    alertUp = true
    let r = a.runModal()
    alertUp = false
    switch r {
    case .alertFirstButtonReturn: emit("alert Delete")
    case .alertSecondButtonReturn: emit("alert Cancel")
    default: break  // abortModal from reset()
    }
  }

  @objc func showPopover(_ b: NSButton) {
    emit("popover opened")
    popover.show(relativeTo: b.bounds, of: b, preferredEdge: .maxY)
  }
  @objc func popoverPressed(_ b: NSButton) { emit("popover button pressed") }

  /// A slow step, for wait (plan 11): "Exporting…" while it runs, then "Export done" and Continue enabled.
  /// Settling after the press would stop at the first change ("Exporting…"); the rest needs a wait. 2 s leaves
  /// the wait something to wait for after the runner's setup (a few hundred ms) and keeps the suite quick.
  static let exportDelay = 2.0
  @objc func startExport(_ b: NSButton) {
    exportRun += 1
    let run = exportRun
    exportLabel.stringValue = "Exporting…"
    continueButton.isEnabled = false
    emit("export started")
    DispatchQueue.main.asyncAfter(deadline: .now() + Handler.exportDelay) { [self] in
      guard run == exportRun else { return }
      exportLabel.stringValue = "Export done"
      continueButton.isEnabled = true
      emit("export finished")
    }
  }
  @objc func closePopover(_ b: NSButton) { popover.performClose(nil); emit("popover closed") }

  /// Put every control back to its starting state, close whatever is open, and show `tab`.
  func reset(tab: String?, reloadWeb: Bool, done: @escaping () -> Void) {
    muted = true
    if alertUp { NSApp.abortModal() }
    closeSheet()
    cover?.orderOut(nil); cover = nil
    if popover.isShown { popover.close() }
    NSApp.mainMenu?.cancelTracking()
    contextMenu.cancelTracking()
    popup.menu?.cancelTracking()
    checkbox.state = .off
    for (i, r) in radios.enumerated() { r.state = i == 0 ? .on : .off }
    popup.selectItem(at: 0)
    slider.doubleValue = 50
    window.makeFirstResponder(nil)
    field.stringValue = ""
    secure.stringValue = ""
    textView.string = ""
    markItem.state = .off
    exportRun += 1
    exportLabel.stringValue = "export: idle"
    continueButton.isEnabled = false
    table.deselectAll(nil)
    table.scrollRowToVisible(0)
    scrollDebounce?.cancel()
    lastFirstRow = 1
    outline.expandItem(nil, expandChildren: true)
    outline.deselectAll(nil)
    outline.scrollRowToVisible(0)
    renewBrowser()
    parkPointer()
    tabs.selectTabViewItem(at: max(0, tabs.tabViewItems.firstIndex { $0.label == tab } ?? 0))
    window.makeKeyAndOrderFront(nil)
    window.orderFrontRegardless()
    status.stringValue = "status: ready"
    let finish = { muted = false; done() }
    if reloadWeb { pageLoaded.append(finish); web.loadHTMLString(page, baseURL: nil) } else { finish() }
  }
}

let handler = Handler()

func makeBrowser() -> NSBrowser {
  let b = NSBrowser(frame: NSRect(x: 0, y: 0, width: 600, height: 580))
  b.delegate = handler
  b.maxVisibleColumns = 3
  b.target = handler; b.action = #selector(Handler.browsed(_:))
  b.doubleAction = #selector(Handler.browserOpened(_:))
  return b
}

/// A pointer that already rests where the helper is about to click can't show whether the helper put it back.
/// When it is over the fixture's window, move it to an empty corner of the window; anywhere else, it is the
/// user's and stays where it is.
func parkPointer() {
  let w = handler.window!
  guard w.frame.contains(NSEvent.mouseLocation) else { return }
  let spot = w.convertPoint(toScreen: w.contentView!.convert(NSPoint(x: 170, y: 640), to: nil))
  let primary = NSScreen.screens.first?.frame.height ?? 0
  CGWarpMouseCursorPosition(CGPoint(x: spot.x, y: primary - spot.y))
}

// MARK: - Window

func buildWindow() {
  let h = handler
  let w = NSWindow(contentRect: NSRect(x: 0, y: 0, width: 1000, height: 700), styleMask: [.titled, .closable, .miniaturizable],
                   backing: .buffered, defer: false)
  w.title = "AxlineFixture"
  w.isRestorable = false
  h.window = w
  let v = Flipped(frame: NSRect(x: 0, y: 0, width: 1000, height: 700))
  w.contentView = v

  status.frame = NSRect(x: 20, y: 10, width: 960, height: 20)
  v.addSubview(status)

  v.addSubview(button("Alpha", NSRect(x: 16, y: 40, width: 100, height: 30), #selector(Handler.pressed(_:))))
  v.addSubview(button("Beta", NSRect(x: 120, y: 40, width: 100, height: 30), #selector(Handler.pressed(_:))))
  let off = button("Disabled", NSRect(x: 224, y: 40, width: 100, height: 30), #selector(Handler.pressed(_:)))
  off.isEnabled = false
  v.addSubview(off)

  h.checkbox = button("Agree", NSRect(x: 20, y: 80, width: 200, height: 20), #selector(Handler.checked(_:)), type: .switch)
  v.addSubview(h.checkbox)
  for (i, t) in ["Small", "Medium", "Large"].enumerated() {
    let r = button(t, NSRect(x: 20 + i * 100, y: 110, width: 95, height: 20), #selector(Handler.radio(_:)), type: .radio)
    h.radios.append(r)
    v.addSubview(r)
  }

  h.popup = NSPopUpButton(frame: NSRect(x: 18, y: 140, width: 150, height: 26), pullsDown: false)
  h.popup.addItems(withTitles: ["Red", "Green", "Blue"])
  h.popup.setAccessibilityLabel("Color")
  h.popup.target = h; h.popup.action = #selector(Handler.picked(_:))
  v.addSubview(h.popup)

  h.slider = NSSlider(value: 50, minValue: 0, maxValue: 100, target: h, action: #selector(Handler.slid(_:)))
  h.slider.frame = NSRect(x: 20, y: 176, width: 300, height: 24)
  h.slider.setAccessibilityLabel("Volume")
  v.addSubview(h.slider)

  h.field = NSTextField(frame: NSRect(x: 20, y: 210, width: 300, height: 24))
  h.field.placeholderString = "Name"
  h.field.setAccessibilityLabel("Name")
  h.field.delegate = h
  h.field.target = h; h.field.action = #selector(Handler.submitted(_:))
  h.field.cell?.sendsActionOnEndEditing = false
  v.addSubview(h.field)

  h.secure = NSSecureTextField(frame: NSRect(x: 20, y: 244, width: 300, height: 24))
  h.secure.placeholderString = "Password"
  h.secure.setAccessibilityLabel("Password")
  h.secure.delegate = h
  v.addSubview(h.secure)

  let scroll = NSScrollView(frame: NSRect(x: 20, y: 278, width: 300, height: 90))
  scroll.hasVerticalScroller = true
  scroll.borderType = .bezelBorder
  h.textView = NSTextView(frame: NSRect(x: 0, y: 0, width: 300, height: 90))
  h.textView.isRichText = false
  h.textView.setAccessibilityLabel("Notes")
  h.textView.delegate = h
  scroll.documentView = h.textView
  v.addSubview(scroll)

  v.addSubview(button("Show Sheet", NSRect(x: 16, y: 380, width: 104, height: 30), #selector(Handler.showSheet(_:))))
  v.addSubview(button("Show Alert", NSRect(x: 122, y: 380, width: 104, height: 30), #selector(Handler.showAlert(_:))))
  h.popoverAnchor = button("Show Popover", NSRect(x: 228, y: 380, width: 110, height: 30), #selector(Handler.showPopover(_:)))
  v.addSubview(h.popoverAnchor)

  let ctx = NSTextField(labelWithString: "Right-click me")
  ctx.frame = NSRect(x: 20, y: 424, width: 300, height: 20)
  h.contextMenu = NSMenu(title: "Context")
  for t in ["Context One", "Context Two"] { h.contextMenu.addItem(withTitle: t, action: #selector(Handler.context(_:)), keyEquivalent: "").target = h }
  ctx.menu = h.contextMenu
  h.contextLabel = ctx
  v.addSubview(ctx)

  // The slow step (startExport). Plain push buttons: AXPress reaches them, so no fallback click is ever sent.
  v.addSubview(button("Start Export", NSRect(x: 16, y: 456, width: 120, height: 30), #selector(Handler.startExport(_:))))
  h.continueButton = button("Continue", NSRect(x: 140, y: 456, width: 100, height: 30), #selector(Handler.pressed(_:)))
  h.continueButton.isEnabled = false
  v.addSubview(h.continueButton)
  h.exportLabel = NSTextField(labelWithString: "export: idle")
  h.exportLabel.frame = NSRect(x: 20, y: 494, width: 300, height: 20)
  v.addSubview(h.exportLabel)

  // Popover content.
  let pv = Flipped(frame: NSRect(x: 0, y: 0, width: 220, height: 110))
  let pl = NSTextField(labelWithString: "Popover text")
  pl.frame = NSRect(x: 16, y: 12, width: 190, height: 20)
  pv.addSubview(pl)
  pv.addSubview(button("Popover Button", NSRect(x: 12, y: 38, width: 196, height: 30), #selector(Handler.popoverPressed(_:))))
  pv.addSubview(button("Close Popover", NSRect(x: 12, y: 72, width: 196, height: 30), #selector(Handler.closePopover(_:))))
  let pc = NSViewController()
  pc.view = pv
  h.popover = NSPopover()
  h.popover.contentViewController = pc
  h.popover.contentSize = pv.frame.size
  h.popover.behavior = .applicationDefined  // stays up while the fixture is in the background

  // Tabs on the right: one list-like control per tab.
  h.tabs = NSTabView(frame: NSRect(x: 350, y: 40, width: 630, height: 640))
  h.tabs.delegate = h
  let inner = NSRect(x: 0, y: 0, width: 600, height: 580)
  func listScroll(_ t: NSTableView) -> NSScrollView {
    let s = NSScrollView(frame: inner)
    s.hasVerticalScroller = true
    s.documentView = t
    return s
  }

  h.table = NSTableView(frame: inner)
  let col = NSTableColumn(identifier: .init("name")); col.title = "Name"; col.width = 560
  h.table.addTableColumn(col)
  h.table.dataSource = h; h.table.delegate = h
  h.table.allowsMultipleSelection = true
  h.table.setAccessibilityLabel("Rows")
  h.table.target = h; h.table.doubleAction = #selector(Handler.tableOpened(_:))
  let ts = listScroll(h.table)
  ts.contentView.postsBoundsChangedNotifications = true
  NotificationCenter.default.addObserver(h, selector: #selector(Handler.tableScrolled(_:)), name: NSView.boundsDidChangeNotification, object: ts.contentView)

  h.outline = NSOutlineView(frame: inner)
  let ocol = NSTableColumn(identifier: .init("name")); ocol.title = "Name"; ocol.width = 560
  h.outline.addTableColumn(ocol)
  h.outline.outlineTableColumn = ocol
  h.outline.dataSource = h; h.outline.delegate = h
  h.outline.setAccessibilityLabel("Groups")
  h.outline.target = h; h.outline.doubleAction = #selector(Handler.outlineOpened(_:))

  h.browser = makeBrowser()

  let cfg = WKWebViewConfiguration()
  cfg.websiteDataStore = .nonPersistent()  // nothing written to the user's Library
  cfg.userContentController.add(h, name: "axline")
  h.web = WKWebView(frame: inner, configuration: cfg)
  h.web.navigationDelegate = h

  let panes: [(String, NSView)] = [("Table", ts), ("Outline", listScroll(h.outline)), ("Browser", h.browser), ("Web", h.web)]
  for (label, view) in panes {
    let item = NSTabViewItem(identifier: label)
    item.label = label
    let holder = Flipped(frame: NSRect(x: 0, y: 0, width: 610, height: 590))
    view.frame = NSRect(x: 5, y: 5, width: 600, height: 580)
    holder.addSubview(view)
    item.view = holder
    h.tabs.addTabViewItem(item)
  }
  v.addSubview(h.tabs)

  // Top left of the main screen, fully visible.
  let vf = NSScreen.screens.first?.visibleFrame ?? NSRect(x: 0, y: 0, width: 1440, height: 900)
  w.setFrameTopLeftPoint(NSPoint(x: vf.minX + 20, y: vf.maxY - 20))
}

func buildMenus() {
  let bar = NSMenu()
  func top(_ title: String, _ items: [NSMenuItem]) {
    let m = NSMenu(title: title)
    items.forEach(m.addItem)
    let i = NSMenuItem(title: title, action: nil, keyEquivalent: "")
    i.submenu = m
    bar.addItem(i)
  }
  func item(_ t: String, _ a: Selector?, _ k: String = "", _ mods: NSEvent.ModifierFlags = .command, target: AnyObject? = handler) -> NSMenuItem {
    let i = NSMenuItem(title: t, action: a, keyEquivalent: k)
    i.keyEquivalentModifierMask = mods
    i.target = target
    return i
  }
  top("AxlineFixture", [item("Quit AxlineFixture", #selector(NSApplication.terminate(_:)), "q", target: nil)])
  top("Edit", [item("Undo", Selector(("undo:")), "z", target: nil), .separator(),
               item("Cut", #selector(NSText.cut(_:)), "x", target: nil), item("Copy", #selector(NSText.copy(_:)), "c", target: nil),
               item("Paste", #selector(NSText.paste(_:)), "v", target: nil), item("Select All", #selector(NSText.selectAll(_:)), "a", target: nil)])
  let more = NSMenu(title: "More")
  more.addItem(item("Deep Item", #selector(Handler.ping(_:))))
  let moreItem = NSMenuItem(title: "More", action: nil, keyEquivalent: "")
  moreItem.submenu = more
  handler.markItem = item("Toggle Mark", #selector(Handler.mark(_:)), "j", [.command, .shift])
  let disabled = item("Unavailable", nil)
  disabled.isEnabled = false
  // Stand-ins for Finder's Empty Trash items, with their shortcuts (shift+cmd+delete, and with option the one that
  // doesn't ask), one titled in Chinese because the helper must refuse them by shortcut, whatever the language.
  // Pressing these only logs, so the suite can also press them through the override. Nobody sends their keys.
  // Not a copy of an Apple menu shortcut: an item here with ctrl+cmd+q reported that shortcut only until the Apple
  // menu was first read; after that its AXMenuItemCmdChar was gone (the system's Lock Screen keeps it, macOS 26.7),
  // so a test on it passed alone and failed after any Apple menu test.
  let emptyBin = item("Empty Bin", #selector(Handler.ping(_:)), "\u{8}", [.command, .shift])
  let emptyNow = item("立即清倒废纸篓", #selector(Handler.ping(_:)), "\u{8}", [.command, .shift, .option])
  top("Actions", [item("Ping", #selector(Handler.ping(_:)), "k"), handler.markItem, moreItem, disabled, emptyBin, emptyNow])
  NSApp.mainMenu = bar
}

// MARK: - Test hook (stdin)

/// What happened to focus and the pointer between `watch` and `report`. The user may be using the Mac at the
/// same time, so input is told apart by where it came from: events the helper posts carry its pid as their
/// source; anything else is the user's (hardware events carry 0, a remote control app its own pid). The pointer is also sampled every 5 ms, because the helper puts it back
/// about 30 ms after a click, and a look before and after would miss the move.
final class Watch {
  var helperPid: Int64 = -1
  var frontBefore = "", activations: [String] = []
  var start = NSPoint.zero, maxOffset: CGFloat = 0
  var posted: [String: Int] = [:]  // kind of event -> how many the helper posted
  var userInput = 0
  var timer: Timer?
  var observer: NSObjectProtocol?
  var monitors: [Any] = []
  static func name(_ a: NSRunningApplication?) -> String {
    guard let a else { return "none" }
    return a.processIdentifier == getpid() ? "fixture" : (a.localizedName ?? a.bundleIdentifier ?? "pid \(a.processIdentifier)")
  }
  func begin(helperPid pid: Int64) {
    end()
    helperPid = pid
    frontBefore = Watch.name(NSWorkspace.shared.frontmostApplication)
    activations = []; posted = [:]; userInput = 0
    start = NSEvent.mouseLocation; maxOffset = 0
    observer = NSWorkspace.shared.notificationCenter.addObserver(forName: NSWorkspace.didActivateApplicationNotification, object: nil, queue: .main) { [weak self] n in
      self?.activations.append(Watch.name(n.userInfo?[NSWorkspace.applicationUserInfoKey] as? NSRunningApplication))
    }
    // Mouse events going to other apps need no permission to watch; keys only show up when they come here.
    let kinds: NSEvent.EventTypeMask = [.mouseMoved, .leftMouseDown, .rightMouseDown, .leftMouseDragged, .scrollWheel, .keyDown]
    if let g = NSEvent.addGlobalMonitorForEvents(matching: kinds, handler: { [weak self] e in self?.seen(e) }) { monitors.append(g) }
    if let l = NSEvent.addLocalMonitorForEvents(matching: kinds, handler: { [weak self] e in self?.seen(e); return e }) { monitors.append(l) }
    let t = Timer(timeInterval: 0.005, repeats: true) { [weak self] _ in self?.sample() }
    RunLoop.main.add(t, forMode: .common)  // also during menu tracking and modal alerts
    timer = t
  }
  func seen(_ e: NSEvent) {
    let src = e.cgEvent?.getIntegerValueField(.eventSourceUnixProcessID) ?? 0
    let kind: String
    switch e.type {
    case .mouseMoved, .leftMouseDragged: kind = "move"
    case .leftMouseDown: kind = "click"
    case .rightMouseDown: kind = "right-click"
    case .scrollWheel: kind = "wheel"
    default: kind = "key"
    }
    if src == helperPid { posted[kind, default: 0] += 1 } else { userInput += 1 }
  }
  func sample() {
    let p = NSEvent.mouseLocation
    maxOffset = max(maxOffset, hypot(p.x - start.x, p.y - start.y))
  }
  func end() {
    timer?.invalidate(); timer = nil
    if let o = observer { NSWorkspace.shared.notificationCenter.removeObserver(o) }
    observer = nil
    monitors.forEach(NSEvent.removeMonitor)
    monitors = []
  }
  func report() -> [String: Any] {
    sample()
    let p = NSEvent.mouseLocation
    end()
    let frontAfter = Watch.name(NSWorkspace.shared.frontmostApplication)
    let pointerPosted = ["move", "click", "right-click", "wheel"].contains { posted[$0] != nil }
    var r: [String: Any] = ["front_before": frontBefore, "front_after": frontAfter, "activations": activations,
      "took_focus": activations.contains("fixture") || (frontBefore != "fixture" && frontAfter == "fixture"),
      // A move with no hardware input at all can only be the helper's (a warp posts no event).
      "pointer_moved": pointerPosted || (maxOffset > 0.5 && userInput == 0),
      "pointer_max": Int(maxOffset.rounded()), "posted": posted, "user_input": userInput]
    if userInput == 0 { r["pointer_back"] = hypot(p.x - start.x, p.y - start.y) <= 0.5 }
    return r
  }
}
let watch = Watch()

/// A window of the fixture's own over a control, for the test that a click the helper can't aim at its target is
/// refused. Floating, like an inspector panel, so raising the main window (as the helper does before a click) leaves
/// it on top. Logs the clicks it gets: none should come. Also the panel that screenshots must show over the window.
final class CoverView: NSView {
  override func draw(_ r: NSRect) { NSColor.systemOrange.setFill(); r.fill() }
  override func mouseDown(with e: NSEvent) { emit("cover clicked") }
}
func coverUp(_ r: NSRect) {
  let w = NSWindow(contentRect: r, styleMask: [.borderless], backing: .buffered, defer: false)
  w.level = .floating
  w.isReleasedWhenClosed = false
  w.contentView = CoverView(frame: NSRect(origin: .zero, size: r.size))
  w.orderFrontRegardless()
  handler.cover = w
}

/// Other apps' windows above the fixture's window, by owner name. The runner stops when there are any: a
/// click the helper sends without bringing the fixture forward would land in them, in the user's apps.
/// Windows from the Dock's level up (menu bar, overlays), invisible ones and the Dock's own (it puts one up
/// for a moment while an app hides) don't count.
func coveredBy() -> [String] {
  let list = CGWindowListCopyWindowInfo([.optionOnScreenOnly, .excludeDesktopElements], kCGNullWindowID) as? [[String: Any]] ?? []
  let mine = handler.window.windowNumber
  var over: [String] = []
  let f = handler.window.frame
  let primary = NSScreen.screens.first?.frame.height ?? 0
  let ours = CGRect(x: f.minX, y: primary - f.maxY, width: f.width, height: f.height)  // window list: top-left origin
  for w in list {
    if (w[kCGWindowNumber as String] as? Int) == mine { break }
    let layer = w[kCGWindowLayer as String] as? Int ?? 0
    guard layer >= 0, layer < Int(CGWindowLevelForKey(.dockWindow)),
          (w[kCGWindowOwnerPID as String] as? Int32) != getpid(), (w[kCGWindowAlpha as String] as? Double ?? 1) > 0,
          !["Dock", "Window Server"].contains(w[kCGWindowOwnerName as String] as? String ?? ""),
          let b = w[kCGWindowBounds as String] as? [String: CGFloat],
          CGRect(x: b["X"] ?? 0, y: b["Y"] ?? 0, width: b["Width"] ?? 0, height: b["Height"] ?? 0).intersects(ours) else { continue }
    over.append(w[kCGWindowOwnerName as String] as? String ?? "?")
  }
  return over
}

/// Order the window above the other apps' without activating, and give the window server a moment to show it.
func onTop(_ done: @escaping ([String]) -> Void) {
  handler.window.orderFrontRegardless()
  poll(0.5, { coveredBy().isEmpty }) { _ in done(coveredBy()) }
}

func reply(_ id: Any, _ body: [String: Any]) {
  var b = body
  b["id"] = id
  let d = try! JSONSerialization.data(withJSONObject: b)
  FileHandle.standardOutput.write(d + Data("\n".utf8))
}

/// Wait on the main run loop (without blocking it) until `ok()` or the timeout, then call `done`.
func poll(_ timeout: TimeInterval, _ ok: @escaping () -> Bool, _ done: @escaping (Bool) -> Void) {
  let end = Date().addingTimeInterval(timeout)
  func step() {
    if ok() { return done(true) }
    if Date() > end { return done(false) }
    DispatchQueue.main.asyncAfter(deadline: .now() + 0.01, execute: step)
  }
  step()
}

func command(_ req: [String: Any]) {
  let id = req["id"] ?? NSNull()
  switch req["cmd"] as? String {
  case "hello":
    reply(id, ["pid": Int(getpid()), "bundle": Bundle.main.bundleIdentifier ?? "", "active": NSApp.isActive,
               "window": handler.window.isVisible])
  case "reset":
    handler.reset(tab: req["tab"] as? String, reloadWeb: (req["web"] as? Bool) == true) { reply(id, ["ok": true]) }
  case "yield":
    // Give focus to whichever app the system picks next, so a test can see whether an action takes it back.
    // NSApp.deactivate() did nothing once the helper had activated the fixture (macOS 26); hiding hands focus
    // on, and the window comes back without taking it.
    let gone = { !NSApp.isActive && Watch.name(NSWorkspace.shared.frontmostApplication) != "fixture" }
    if gone() { return onTop { reply(id, ["ok": true, "front": Watch.name(NSWorkspace.shared.frontmostApplication), "covered_by": $0]) } }
    NSApp.hide(nil)
    poll(1.0, gone) { _ in
      NSApp.unhideWithoutActivation()
      poll(1.0, { handler.window.isVisible && gone() }) { ok in onTop { reply(id, ["ok": ok, "front": Watch.name(NSWorkspace.shared.frontmostApplication), "covered_by": $0]) } }
    }
  case "focus":
    // Setup for tests of typing without a ref: put keyboard focus in a field without the helper's help.
    let h = handler
    switch req["name"] as? String {
    case "Name": h.window.makeFirstResponder(h.field)
    case "Password": h.window.makeFirstResponder(h.secure)
    case "Notes": h.window.makeFirstResponder(h.textView)
    case "Web input":
      h.window.makeFirstResponder(h.web)
      h.web.evaluateJavaScript("document.querySelector('input').focus()")
    default: return reply(id, ["error": "no such field"])
    }
    reply(id, ["ok": true])
  case "cover":
    let v: NSView = handler.contextLabel, f = handler.window.frame
    switch req["name"] as? String {
    // Only this label: the test needs a control whose press is a real click.
    case "Right-click me": coverUp(v.window!.convertToScreen(v.convert(v.bounds, to: nil)).insetBy(dx: -10, dy: -6))
    // Half inside the window, half sticking out at the bottom.
    case "bottom edge": coverUp(NSRect(x: f.midX - 100, y: f.minY - 40, width: 200, height: 80))
    default: return reply(id, ["error": "no such control"])
    }
    let c = handler.cover!.frame, primary = NSScreen.screens.first?.frame.height ?? 0
    // Only once the window server shows it (within a frame or two): a screenshot right after the reply missed it.
    let number = CGWindowID(handler.cover!.windowNumber), t0 = Date()
    let shown = { (CGWindowListCopyWindowInfo([.optionOnScreenOnly], kCGNullWindowID) as? [[String: Any]] ?? [])
      .contains { ($0[kCGWindowNumber as String] as? Int).map(CGWindowID.init) == number } }
    poll(1.0, shown) { ok in
      reply(id, ["ok": ok, "after_ms": Int(Date().timeIntervalSince(t0) * 1000),
                 "frame": [c.minX, primary - c.maxY, c.width, c.height]])  // top-left origin, as the helper's
    }
  case "watch":
    watch.begin(helperPid: (req["helper"] as? NSNumber)?.int64Value ?? -1)
    reply(id, ["ok": true, "front": watch.frontBefore])
  case "report": reply(id, watch.report())
  case "quit": reply(id, ["ok": true]); DispatchQueue.main.async { NSApp.terminate(nil) }
  default: reply(id, ["error": "unknown command"])
  }
}

// MARK: - Main

let app = NSApplication.shared
app.setActivationPolicy(.regular)
buildMenus()
buildWindow()
handler.reset(tab: nil, reloadWeb: true) {}
// Shown without activating: the user keeps focus until a test (or the helper) takes it.
handler.window.orderFrontRegardless()
Thread.detachNewThread {
  while let line = readLine() {
    guard let req = (try? JSONSerialization.jsonObject(with: Data(line.utf8))) as? [String: Any] else { continue }
    DispatchQueue.main.async { command(req) }
  }
  // The runner went away: don't stay behind.
  DispatchQueue.main.async { NSApp.terminate(nil) }
}
app.run()
