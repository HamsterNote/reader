import ExpoModulesCore
import PDFKit
import UIKit
import os.log
import os.signpost

enum ReaderPdfDiagnostics {
  static func shouldLog(_ enabled: Bool) -> Bool {
    #if DEBUG
    return true
    #else
    return enabled
    #endif
  }

  static func log(_ message: @autoclosure () -> String, enabled: Bool) {
    if shouldLog(enabled) { NSLog("%@", message()) }
  }
}

private enum ReaderS14Capture {
  static let log = OSLog(subsystem: "com.hamsternote.reader", category: "S14")

  static func record(_ message: String) {
    let hostClockMs = CACurrentMediaTime() * 1000
    os_signpost(.event, log: log, name: "Reader S14", "hostClockMs=%{public}.3f %{public}@", hostClockMs, message)
    NSLog("reader-s14 hostClockMs=%.3f %@", hostClockMs, message)
  }
}

public class ReaderPdfModule: Module {
  public func definition() -> ModuleDefinition {
    Name("ReaderPdf")
    Function("capabilities") {
      return ["nativeLayout": true, "thumbnails": true, "textGeometry": true, "pageImage": true]
    }
    Function("logS14Capture") { (message: String) in
      ReaderS14Capture.record(message)
    }
    AsyncFunction("recognizePage") { (imageBase64: String) in
      try ReaderVisionOcr.recognize(imageBase64)
    }.runOnQueue(ReaderVisionOcr.queue)
    View(ReaderPdfView.self) {
      Events("onPdfEvent")
      Prop("configuration") { (view: ReaderPdfView, value: [String: Double]) in
        view.configuration = value
      }
      Prop("command") { (view: ReaderPdfView, value: [String: Any]?) in
        if let value = value { view.receive(value) }
      }
    }
  }
}

struct CanonicalBoundary {
  let offset: Int
  let rect: CGRect
}
struct CanonicalGlyph {
  let start: Int
  let end: Int
  let text: String
  let rect: CGRect
}
struct CanonicalPage {
  let text: String
  let boundaries: [CanonicalBoundary]
  let glyphs: [CanonicalGlyph]
}
struct PdfEndpoint: Equatable, Comparable {
  let page: Int
  let offset: Int
  static func < (a: Self, b: Self) -> Bool { a.page == b.page ? a.offset < b.offset : a.page < b.page }
  var json: [String: Any] { ["selectionId": "page-\(page)", "offset": offset] }
}
func pdfRect(_ value: Any?) -> CGRect {
  guard let v = value as? [String: Any] else { return .zero }
  return CGRect(x: (v["x"] as? Double) ?? 0, y: (v["y"] as? Double) ?? 0,
                width: (v["width"] as? Double) ?? 0, height: (v["height"] as? Double) ?? 0)
}
func jsonRect(_ r: CGRect) -> [String: Double] { ["x": r.minX, "y": r.minY, "width": r.width, "height": r.height] }
func jsonPoint(_ p: CGPoint) -> [String: Double] { ["x": p.x, "y": p.y] }

/** A page bitmap contains only PDF content; selection never enters this layer. */
final class ReaderPdfPageView: UIView {
  private let diagnosticsEnabled: Bool
  var page: PDFPage?
  var painted: ((CGRect) -> Void)?
  var zoomScale: CGFloat = 1
  private var pageDrawLogEmitted = false
  private let pageDrawLogLock = NSLock()
  init(frame: CGRect, diagnosticsEnabled: Bool) {
    self.diagnosticsEnabled = diagnosticsEnabled
    super.init(frame: frame)
  }
  required init?(coder: NSCoder) { return nil }

  private func logDiagnostic(_ message: @autoclosure () -> String) {
    ReaderPdfDiagnostics.log(message(), enabled: diagnosticsEnabled)
  }
  private func shouldLogFirstDraw() -> Bool {
    guard ReaderPdfDiagnostics.shouldLog(diagnosticsEnabled) else { return false }
    pageDrawLogLock.lock()
    defer { pageDrawLogLock.unlock() }
    guard !pageDrawLogEmitted else { return false }
    pageDrawLogEmitted = true
    return true
  }
  override class var layerClass: AnyClass { CATiledLayer.self }
  override func draw(_ rect: CGRect) {
    if shouldLogFirstDraw() {
      logDiagnostic("ReaderPdf draw pageOnce=1 bounds=\(bounds) scale=\(contentScaleFactor) zoom=\(zoomScale) rect=\(rect)")
    }
    guard let context = UIGraphicsGetCurrentContext(), let page = page else {
      logDiagnostic("ReaderPdf draw skipped context=\(UIGraphicsGetCurrentContext() != nil) page=\(page != nil)")
      return
    }
    context.setFillColor(UIColor.white.cgColor); context.fill(bounds)
    context.saveGState()
    context.translateBy(x: 0, y: bounds.height)
    context.scaleBy(x: 1, y: -1)
    // PDFPage.draw handles crop box origin and intrinsic rotation. Applying
    // page.transform(for:) here as well moves rotated/off-origin pages twice.
    page.draw(with: .cropBox, to: context)
    context.restoreGState()
    DispatchQueue.main.async { [weak self] in self?.painted?(rect) }
  }
}

/** No PDFView, UITextView, UIMenu or system Selection participates. */
final class ReaderPdfView: ExpoView, UIScrollViewDelegate, UIGestureRecognizerDelegate {
  let onPdfEvent = EventDispatcher()
  var configuration: [String: Double] = [:]
  private let scroll = UIScrollView()
  private let content = UIView()
  private let overlay = CAShapeLayer()
  private var annotationLayers: [CAShapeLayer] = []
  private var annotations: [[String: Any]] = []
  private var slots: [Int: CGRect] = [:]
  private var ownedPreviews = Set<URL>()
  private var previewOrder: [URL] = []
  private let startHandle = CAShapeLayer(), endHandle = CAShapeLayer()
  private let lens = TextOnlyLens()
  private var document: PDFDocument?
  private var identity: [String: Any] = [:]
  private var sourceEpoch = UUID()
  private var seen = Set<String>()
  private var pages: [Int] = []
  private var frames: [Int: CGRect] = [:]
  private var crops: [String: [String: Double]] = [:]
  private var pageViews: [Int: ReaderPdfPageView] = [:]
  private var text: [Int: CanonicalPage] = [:]
  private var textTextures = NSCache<NSNumber, UIImage>()
  private var revision = 0
  private var firstDisplayed = false, restoreComplete = false
  private var s14VisibleTileLogged = false
  private var start: PdfEndpoint?, end: PdfEndpoint?
  private var activeRangeId: String?
  private var beforeDrag: (PdfEndpoint?, PdfEndpoint?)?
  private var beforeRangeId: String?
  private var fixed: PdfEndpoint?
  private var pointer: CGPoint?
  private var activeTouch = false
  private var timer: CADisplayLink?
  private var color = UIColor.systemYellow
  private var tool = "none"
  private let rectOverlay = CAShapeLayer()
  private let rectPreview = CAShapeLayer()
  private var rects: [[String: Any]] = []
  private var strokes: [[String: Any]] = []
  private var strokeLayers: [CAShapeLayer] = []
  private let inkPreview = CAShapeLayer()
  private var inkColor = UIColor(red:CGFloat(0xe5)/255,green:CGFloat(0x48)/255,
                                 blue:CGFloat(0x4d)/255,alpha:1)
  private var inkWidth: CGFloat = 3
  private var strokePage: Int?
  private var strokePoints: [CGPoint] = []
  private var drawingPage: Int?
  private var drawingOrigin: CGPoint?
  private var previewQueue = OperationQueue()
  private var previewCache = NSCache<NSString, UIImage>()
  private lazy var drag = ReaderSelectionPan(target: self, action: #selector(dragSelection(_:)))
  private lazy var rectPan = UIPanGestureRecognizer(target: self, action: #selector(drawRectangle(_:)))
  private lazy var inkPan = UIPanGestureRecognizer(target: self, action: #selector(drawInk(_:)))
  private var closing = false
  private var updatingGeometry = false

  required init(appContext: AppContext? = nil) {
    super.init(appContext: appContext)
    addSubview(scroll); scroll.addSubview(content)
    scroll.delegate = self; scroll.minimumZoomScale = 0.5; scroll.maximumZoomScale = 2
    scroll.contentInsetAdjustmentBehavior = .never
    scroll.backgroundColor = .secondarySystemBackground
    rectOverlay.fillColor = color.withAlphaComponent(0.15).cgColor
    rectOverlay.strokeColor = color.cgColor; rectOverlay.lineWidth = 1
    rectPreview.fillColor = color.withAlphaComponent(0.2).cgColor
    rectPreview.strokeColor = color.cgColor; rectPreview.lineWidth = 1; rectPreview.isHidden = true
    inkPreview.fillColor = UIColor.clear.cgColor
    inkPreview.strokeColor = inkColor.cgColor; inkPreview.lineWidth = inkWidth
    inkPreview.lineCap = .round; inkPreview.lineJoin = .round; inkPreview.isHidden = true
    content.layer.addSublayer(rectOverlay); content.layer.addSublayer(rectPreview); content.layer.addSublayer(inkPreview)
    content.layer.addSublayer(overlay); content.layer.addSublayer(startHandle); content.layer.addSublayer(endHandle)
    addSubview(lens); lens.isHidden = true
    overlay.fillColor = color.withAlphaComponent(0.35).cgColor
    for h in [startHandle,endHandle] { h.fillColor = color.cgColor }
    let hold = ReaderSelectionHold(target: self, action: #selector(longPress(_:)))
    hold.onAdditionalTouch = { [weak self] in self?.cancelSelection() }
    hold.minimumPressDuration = 0.45; hold.delegate = self; addGestureRecognizer(hold)
    drag.onAdditionalTouch = { [weak self] in self?.cancelSelection() }
    scroll.panGestureRecognizer.require(toFail:drag)
    drag.maximumNumberOfTouches = 1; drag.delegate = self; addGestureRecognizer(drag)
    rectPan.minimumNumberOfTouches = 1; rectPan.maximumNumberOfTouches = 1
    rectPan.delegate = self; addGestureRecognizer(rectPan)
    inkPan.minimumNumberOfTouches = 1; inkPan.maximumNumberOfTouches = 1
    inkPan.delegate = self; addGestureRecognizer(inkPan)
    // Single-finger drawing owns the touch only while a tool is on;
    // two-finger scroll/zoom still reaches UIScrollView unchanged.
    scroll.panGestureRecognizer.require(toFail: rectPan)
    scroll.panGestureRecognizer.require(toFail: inkPan)
    let tap = UITapGestureRecognizer(target: self, action: #selector(tapPage(_:))); addGestureRecognizer(tap)
    previewQueue.maxConcurrentOperationCount = 2; previewQueue.qualityOfService = .utility
    textTextures.countLimit = 5; textTextures.totalCostLimit = 16 * 1024 * 1024
    previewCache.totalCostLimit = 16 * 1024 * 1024; previewCache.countLimit = 24
    NotificationCenter.default.addObserver(self, selector: #selector(cancelSelection), name: UIApplication.willResignActiveNotification, object: nil)
    NotificationCenter.default.addObserver(self, selector: #selector(memoryWarning), name: UIApplication.didReceiveMemoryWarningNotification, object: nil)
  }
  private var diagnosticsEnabled: Bool { configuration["performanceDiagnostics"] == 1 }
  private func logDiagnostic(_ message: @autoclosure () -> String) {
    ReaderPdfDiagnostics.log(message(), enabled: diagnosticsEnabled)
  }
  deinit { for url in ownedPreviews { try? FileManager.default.removeItem(at:url) }; timer?.invalidate(); previewQueue.cancelAllOperations(); NotificationCenter.default.removeObserver(self) }
  override func touchesBegan(_ touches: Set<UITouch>, with event: UIEvent?) {
    if (event?.allTouches?.count ?? 0) > 1 { cancelSelection() }
    super.touchesBegan(touches,with:event)
  }
  override func didMoveToWindow() {
    super.didMoveToWindow()
    if window == nil { cancelSelection(); previewQueue.cancelAllOperations() }
  }
  override func layoutSubviews() {
    super.layoutSubviews()
    if updatingGeometry { setNeedsLayout(); return }
    guard scroll.frame != bounds else { return }
    let previous = viewportGeometry
    let anchor = previous.contentPoint(at: previous.center)
    updatingGeometry = true
    scroll.frame = bounds
    updateBottomInset()
    let viewport = viewportGeometry
    scroll.setContentOffset(viewport.offset(keeping: anchor, at: viewport.center), animated: false)
    updatingGeometry = false
    updateVisible()
  }
  private func emit(_ event: [String: Any]) {
    guard !closing else { return }
    onPdfEvent(identity.merging(event) { _, new in new })
  }
  private func error(_ code: String, _ request: String? = nil, _ message: String? = nil) {
    var event: [String: Any] = ["type": "error", "code": code]
    if let request = request { event["requestId"] = request }
    if let message = message { event["message"] = message }
    emit(event)
  }
  func receive(_ c: [String: Any]) {
    guard let type = c["type"] as? String, let request = c["requestId"] as? String else { return }
    if type == "open" {
      reset()
      closing = false
      for key in ["fileId", "paneId", "sessionId", "generation"] { identity[key] = c[key] }
      guard let source = c["source"] as? [String: String], source["fileId"] == identity["fileId"] as? String,
            let uri = source["localUri"], let url = URL(string: uri), url.isFileURL else { error("PERMISSION",request,"source localUri 无效"); return }
      // Only app-owned documents/caches; no arbitrary file or executable action.
      let roots = [FileManager.default.urls(for: .documentDirectory, in: .userDomainMask).first,
                   FileManager.default.urls(for: .cachesDirectory, in: .userDomainMask).first].compactMap { $0?.resolvingSymlinksInPath().path }
      let path = url.resolvingSymlinksInPath().path
      let exists = FileManager.default.fileExists(atPath: path)
      let readable = FileManager.default.isReadableFile(atPath: path)
      logDiagnostic("ReaderPdf open exists=\(exists) readable=\(readable)")
      guard roots.contains(where: { path.hasPrefix($0 + "/") }) else { error("PERMISSION",request,"PDF 路径不在应用容器内"); return }
      guard readable else { error("PERMISSION",request,"PDF 不可读"); return }
      guard let doc = PDFDocument(url: url) else {
        logDiagnostic("ReaderPdf document error=CORRUPT documentOpened=false pageCount=0 locked=false exists=\(exists) readable=\(readable)")
        error("CORRUPT",request,"PDFKit document=nil"); return
      }
      let openError = doc.isLocked ? "PASSWORD_REQUIRED" : (doc.pageCount > 0 ? "NONE" : "CORRUPT")
      logDiagnostic("ReaderPdf document error=\(openError) documentOpened=true pageCount=\(doc.pageCount) locked=\(doc.isLocked) exists=\(exists) readable=\(readable)")
      guard !doc.isLocked else { error("PASSWORD_REQUIRED",request,"PDF 已加密"); return }
      guard doc.pageCount > 0 else { error("CORRUPT",request,"PDF 页数为 0"); return }
      document = doc; pages = Array(1...doc.pageCount)
      seen.insert(request); emit(["type":"loaded", "pageCount":doc.pageCount]); layoutPages()
    } else {
      guard !closing, ["fileId","paneId","sessionId","generation"].allSatisfy({ String(describing: c[$0] ?? "") == String(describing: identity[$0] ?? "") }) else { return }
      if seen.contains(request) { return }; seen.insert(request)
      switch type {
      case "close": reset(); closing = true; return
      case "cancel": cancelSelection(); cancelRectangle(); cancelInk()
      case "restoreComplete":
        restoreComplete = true
        emit(["type":"restored", "pageNumber":visiblePage()]); emitReady()
      case "layout":
        guard let doc = document, let requested = c["pages"] as? [Int], Set(requested).count == requested.count,
              requested == requested.sorted(), requested.allSatisfy({ $0 > 0 && $0 <= doc.pageCount }) else { error("INVALID_TARGET",request); return }
        let values = c["crops"] as? [String: [String: Double]] ?? [:]
        guard values.values.allSatisfy({ v in
          let t = v["top"] ?? 0, b = v["bottom"] ?? 0, l = v["left"] ?? 0, r = v["right"] ?? 0
          return [t,b,l,r].allSatisfy({ $0.isFinite && $0 >= 0 && $0 < 1 }) && t+b < 1 && l+r < 1
        }) else { error("INVALID_TARGET",request); return }
        cancelSelection(); pages = requested; crops = values; layoutPages()
      case "scale":
        if let scale = c["value"] as? Double, scale.isFinite { setZoomKeepingCenter(CGFloat(min(2,max(0.5,scale)))) }
      case "navigate":
        guard let n = c["pageNumber"] as? Int, let frame = frames[n], let slot = slots[n] else { error("INVALID_TARGET",request); return }
        var y = slot.minY
        if let offset = c["offset"] as? Int {
          guard let b = text[n]?.boundaries.first(where: { $0.offset == offset }) else { error("MAPPING_NOT_READY",request); return }
          y = frame.minY + b.rect.minY
        } else if let percentage = c["verticalPercentage"] as? Double, percentage.isFinite {
          // Progress is measured within the complete page frame. Cropped
          // slots only define the visible layout, so using slot.height here
          // would reopen a saved position with a different denominator.
          y = slot.minY + frame.height * CGFloat(min(100, max(0, percentage))) / 100
        }
        navigate(to: y)
      case "text":
        let retain = Set(c["retain"] as? [Int] ?? [])
        let source = c["source"] as? String ?? "unknown"
        let clear = c["clear"] as? Bool == true
        for p in c["pages"] as? [[String: Any]] ?? [] {
          guard let n = p["pageNumber"] as? Int, pages.contains(n), let str = p["text"] as? String,
                let bs = p["boundaries"] as? [[String: Any]], let gs = p["glyphs"] as? [[String: Any]] else {
            logDiagnostic("ReaderPdf text rejected request=\(request) reason=invalid-payload")
            continue
          }
          logDiagnostic("ReaderPdf text received source=\(source) clear=\(clear) page=\(n) utf16=\(str.utf16.count) boundariesInput=\(bs.count) glyphsInput=\(gs.count)")
          let boundaries = bs.compactMap { b -> CanonicalBoundary? in
            guard let o = b["offset"] as? Int, o >= 0 && o <= str.utf16.count else { return nil }
            return CanonicalBoundary(offset:o,rect:pdfRect(b["rect"]))
          }
          guard boundaries.count == str.utf16.count + 1 else {
            logDiagnostic("ReaderPdf text rejected page=\(n) reason=MAPPING_NOT_READY utf16=\(str.utf16.count) boundaries=\(boundaries.count)")
            error("MAPPING_NOT_READY",request); continue
          }
          if str.isEmpty, !clear, text[n]?.text.isEmpty == false {
            logDiagnostic("ReaderPdf text ignored source=\(source) page=\(n) reason=empty-would-overwrite existingUtf16=\(text[n]?.text.utf16.count ?? 0)")
            continue
          }
          if let raw = p["textImage"] as? String, let base64 = raw.split(separator:",",maxSplits:1).last,
             let data = Data(base64Encoded:String(base64)), let image = UIImage(data:data) {
            textTextures.setObject(image,forKey:NSNumber(value:n),cost:Int(image.size.width*image.size.height*4))
          }
          text[n] = CanonicalPage(text:str,boundaries:boundaries,glyphs:gs.compactMap { g in
            guard let a = g["start"] as? Int, let b = g["end"] as? Int, let s = g["text"] as? String else { return nil }
            return CanonicalGlyph(start:a,end:b,text:s,rect:pdfRect(g["rect"]))
          })
          logDiagnostic("ReaderPdf text accepted source=\(source) page=\(n) canonicalReady=1 utf16=\(text[n]?.text.utf16.count ?? 0) boundaries=\(text[n]?.boundaries.count ?? 0) glyphs=\(text[n]?.glyphs.count ?? 0)")
        }
        if clear { text.removeAll() }
        text = text.filter { retain.contains($0.key) || pageViews[$0.key] != nil }
        logDiagnostic("ReaderPdf text retained pages=\(text.keys.sorted()) pageViews=\(pageViews.keys.sorted())")
        updateSelection()
      case "annotations":
        annotations = c["ranges"] as? [[String: Any]] ?? []
        // Missing key keeps the current rectangles: older senders only mirror ranges.
        if let values = c["rects"] as? [[String: Any]] { rects = values }
        updateAnnotations(); updateRects()
      case "tool":
        guard let value = c["tool"] as? String, ["none", "rectangle", "draw"].contains(value) else {
          error("INVALID_TARGET",request); return
        }
        setTool(value)
      case "ink":
        strokes = c["objects"] as? [[String: Any]] ?? []
        updateStrokes()
      case "inkStyle":
        if let hex = c["color"] as? String { inkColor = parseColor(hex) }
        if let width = c["width"] as? Double, width.isFinite, width > 0 { inkWidth = CGFloat(min(64,max(0.5,width))) }
        inkPreview.strokeColor = inkColor.cgColor
        updateInkPreview()
      case "selection":
        stopSelection(notify:false)
        if let r = c["range"] as? [String: Any] {
          activeRangeId = r["id"] as? String
          start = endpoint(r["start"]); end = endpoint(r["end"])
          if let style = r["markerStyle"] as? [String: String], let hex = style["backgroundColor"] { color = parseColor(hex) }
        } else { start = nil; end = nil; activeRangeId = nil }
        updateSelection()
        if c["showMenu"] as? Bool == true { sendSelection("end") }
      case "preview":
        guard let n = c["pageNumber"] as? Int, let p = document?.page(at:n-1), pages.contains(n) else { error("INVALID_TARGET",request); return }
        let width = min(512,max(32,c["width"] as? Double ?? 160))
        preview(p,n,width,request); return
      default: error("INVALID_TARGET",request); return
      }
    }
    emit(["type":"complete","requestId":request])
  }
  private func endpoint(_ v: Any?) -> PdfEndpoint? {
    guard let v = v as? [String: Any], let id = v["selectionId"] as? String, id.hasPrefix("page-"),
          let n = Int(id.dropFirst(5)), let offset = v["offset"] as? Int else { return nil }
    return PdfEndpoint(page:n,offset:offset)
  }
  private func reset() {
    updatingGeometry = true
    sourceEpoch = UUID()
    cancelSelection(); previewQueue.cancelAllOperations(); previewCache.removeAllObjects(); textTextures.removeAllObjects()
    pageViews.values.forEach { $0.superview?.removeFromSuperview() }; pageViews.removeAll()
    for url in ownedPreviews { try? FileManager.default.removeItem(at:url) }; ownedPreviews.removeAll(); previewOrder.removeAll()
    annotationLayers.forEach { $0.removeFromSuperlayer() }; annotationLayers = []; annotations = []; slots = [:]
    cancelRectangle(); rects = []; rectOverlay.path = nil
    cancelInk(); strokes = []; strokeLayers.forEach { $0.removeFromSuperlayer() }; strokeLayers = []
    document = nil; pages = []; frames = [:]; text = [:]; crops = [:]; seen = []
    start = nil; end = nil; firstDisplayed = false; restoreComplete = false; revision = 0
    s14VisibleTileLogged = false
    scroll.setZoomScale(1,animated:false)
    setUnzoomedContentSize(.zero)
    scroll.contentInset = .zero; scroll.contentOffset = .zero
    updatingGeometry = false
    updateSelection()
  }
  private func visualSize(_ page: PDFPage) -> CGSize {
    ReaderPdfPageMetrics.visualSize(page.bounds(for: .cropBox).size, rotation: page.rotation)
  }
  private var viewportGeometry: ReaderPdfViewport {
    ReaderPdfViewport(scale: scroll.zoomScale, contentOrigin: content.convert(CGPoint.zero, to: scroll),
                      contentSize: scroll.contentSize, size: scroll.bounds.size, offset: scroll.contentOffset,
                      finalSlot: pages.last.flatMap { slots[$0] })
  }
  private func contentToViewport(_ rect: CGRect) -> CGRect {
    viewportGeometry.viewportRect(rect).offsetBy(dx: bounds.minX, dy: bounds.minY)
  }
  private func updateBottomInset() {
    let inset = UIEdgeInsets(top: 0, left: 0, bottom: viewportGeometry.bottomInset, right: 0)
    if scroll.contentInset != inset { scroll.contentInset = inset }
  }
  private func setUnzoomedContentSize(_ size: CGSize) {
    // UIView.frame is only meaningful with an identity transform. This runs
    // only for document/crop changes and reset, never for zoom or viewport size.
    assert(scroll.zoomScale == 1 && content.transform.isIdentity)
    content.frame = CGRect(origin: .zero, size: size)
    // Seed UIScrollView at scale one. UIKit owns contentSize during zooming.
    scroll.contentSize = size
  }
  private func navigate(to y: CGFloat) {
    scroll.layoutIfNeeded()
    let viewport = viewportGeometry
    let target = viewport.offset(keeping: CGPoint(x: 0, y: y), at: .zero)
    scroll.setContentOffset(target, animated: false)
    updateVisible()
  }
  private func setZoomKeepingCenter(_ zoom: CGFloat) {
    let previous = viewportGeometry
    let anchor = previous.contentPoint(at: previous.center)
    updatingGeometry = true
    scroll.setZoomScale(zoom, animated:false)
    updateBottomInset()
    let viewport = viewportGeometry
    scroll.setContentOffset(viewport.offset(keeping: anchor, at: viewport.center), animated: false)
    updatingGeometry = false
    updateVisible()
  }
  private func layoutPages() {
    guard let doc = document else { return }
    let previous = viewportGeometry
    let anchor = previous.contentPoint(at: previous.center)
    let layout = ReaderPdfLayout(pages: pages.compactMap { n in
      guard let page = doc.page(at: n-1) else { return nil }
      return ReaderPdfPageMetrics(number: n, size: visualSize(page), crop: crops[String(n)] ?? crops["page-\(n)"] ?? [:])
    })
    updatingGeometry = true
    frames = layout.frames; slots = layout.slots
    scroll.setZoomScale(1, animated: false)
    setUnzoomedContentSize(layout.size)
    scroll.setZoomScale(previous.scale, animated: false)
    updateBottomInset()
    let viewport = viewportGeometry
    scroll.setContentOffset(viewport.offset(keeping: anchor, at: viewport.center), animated: false)
    for (n,v) in pageViews {
      if let f = frames[n], let slot = slots[n] {
        v.zoomScale = scroll.zoomScale
        v.contentScaleFactor = window?.screen.scale ?? UIScreen.main.scale
        v.superview?.frame = slot; v.frame = f.offsetBy(dx:-slot.minX,dy:-slot.minY)
      }
    }
    updatingGeometry = false
    updateVisible()
  }
  private func visiblePage() -> Int {
    viewportGeometry.page(atTopOf: pages.compactMap { n in slots[n].map { (number: n, rect: $0) } }) ?? 1
  }
  private func updateVisible() {
    guard !updatingGeometry, let doc = document else { return }
    let viewport = scroll.convert(scroll.bounds,to:content)
    let visible = pages.filter { slots[$0]?.intersects(viewport) == true }
    var keep = Set(visible)
    for n in visible { if let i = pages.firstIndex(of:n) { if i > 0 { keep.insert(pages[i-1]) }; if i+1 < pages.count { keep.insert(pages[i+1]) } } }
    for n in Array(pageViews.keys) where !keep.contains(n) { pageViews.removeValue(forKey:n)?.superview?.removeFromSuperview() }
    for view in pageViews.values { view.zoomScale = scroll.zoomScale }
    for n in keep where pageViews[n] == nil {
      guard let frame = frames[n], let slot = slots[n], let page = doc.page(at:n-1) else { continue }
      let wrapper = UIView(frame:slot); wrapper.clipsToBounds = true; wrapper.isUserInteractionEnabled = false
      let view = ReaderPdfPageView(frame: frame.offsetBy(dx: -slot.minX, dy: -slot.minY),
                                   diagnosticsEnabled: diagnosticsEnabled)
      view.page = page
      if let tiled = view.layer as? CATiledLayer {
        tiled.contentsScale = UIScreen.main.scale
        tiled.tileSize = CGSize(width: 1024, height: 1024)
      }
      view.zoomScale = scroll.zoomScale
      view.contentScaleFactor = window?.screen.scale ?? UIScreen.main.scale
      view.isUserInteractionEnabled = false
      let generation = sourceEpoch
      view.painted = { [weak self, weak view] drawnTile in
        guard let self = self, view?.superview != nil, generation == self.sourceEpoch,
              self.slots[n]?.intersects(self.scroll.convert(self.scroll.bounds,to:self.content)) == true else { return }
        if let view = view { self.recordS14VisibleTile(drawnTile, page: n, view: view) }
        if !self.firstDisplayed {
          self.firstDisplayed = true
          self.emit(["type":"displayed", "pageNumber":n])
          self.emitReady()
        }
      }
      wrapper.addSubview(view); content.insertSubview(wrapper,at:0); pageViews[n] = view; view.setNeedsDisplay()
    }
    let active = activePages()
    let retain = keep.union(active)
    text = text.filter { retain.contains($0.key) }
    for n in pages where !keep.contains(n) { textTextures.removeObject(forKey:NSNumber(value:n)) }
    let missing = retain.filter { text[$0] == nil || (keep.contains($0) && text[$0]?.text.isEmpty == false && textTextures.object(forKey:NSNumber(value:$0)) == nil) }.sorted()
    if !missing.isEmpty {
      // PDFKit exposes an empty string for scanned pages. Keep that distinct
      // from an invalid page: `missing` is derived only from validated pages.
      let availability: [String: String] = Dictionary(uniqueKeysWithValues: missing.compactMap { n in
        guard let page = doc.page(at: n - 1) else { return nil }
        return (String(n), (page.string?.isEmpty == false) ? "textLayer" : "noTextLayer")
      })
      emit(["type":"textNeeded","pages":missing,"retain":retain.sorted(),"textAvailability":availability])
    }
    revision += 1
    let current = visiblePage()
    let orderedVisible = visible.sorted { a, b in
      if a == current { return true }
      if b == current { return false }
      return a < b
    }
    let geometry: [[String: Any]] = orderedVisible.compactMap { n in
      guard let frame = frames[n], let page = doc.page(at:n-1) else { return nil }
      let origin = contentToViewport(frame).origin, scale = scroll.zoomScale
      return ["pageNumber":n,"width":frame.width,"height":frame.height,"rotation":page.rotation,
              "crop":crops[String(n)] ?? crops["page-\(n)"] ?? [:],"pageToViewport":[scale,0,0,scale,origin.x,origin.y],"geometryRevision":revision]
    }
    emit(["type":"geometry","pages":geometry,"geometryRevision":revision]); updateSelection(); updateAnnotations(); updateRects(); updateStrokes()
  }
  private func recordS14VisibleTile(_ rect: CGRect, page: Int, view: ReaderPdfPageView) {
    guard diagnosticsEnabled, !s14VisibleTileLogged, view.window != nil,
          let slot = slots[page] else { return }
    let viewport = scroll.convert(scroll.bounds, to: content)
    let tile = view.convert(rect, to: content).intersection(slot)
    guard tile.intersects(viewport) else { return }
    s14VisibleTileLogged = true
    ReaderS14Capture.record("reader-pdf-visible-tile-drawn renderer=pdfkit page=\(page)")
  }
  private func emitReady() { if firstDisplayed && restoreComplete { emit(["type":"ready","pageNumber":visiblePage()]) } }
  func viewForZooming(in scrollView: UIScrollView) -> UIView? { content }
  func scrollViewWillBeginDragging(_ scrollView: UIScrollView) { previewQueue.isSuspended = true }
  func scrollViewDidEndDragging(_ scrollView: UIScrollView, willDecelerate decelerate: Bool) { if !decelerate { previewQueue.isSuspended = false } }
  func scrollViewDidEndDecelerating(_ scrollView: UIScrollView) { previewQueue.isSuspended = false }
  func scrollViewDidScroll(_ scrollView: UIScrollView) { updateVisible() }
  func scrollViewDidEndZooming(_ scrollView: UIScrollView, with view: UIView?, atScale scale: CGFloat) {
    guard !updatingGeometry else { return }
    updatingGeometry = true
    updateBottomInset()
    scrollView.setContentOffset(viewportGeometry.clampedOffset(scrollView.contentOffset), animated: false)
    updatingGeometry = false
    updateVisible()
  }
  func scrollViewDidZoom(_ scrollView: UIScrollView) {
    guard !updatingGeometry else { return }
    // UIKit preserves the moving pinch focal point. Replacing it with the
    // pre-pinch viewport center at gesture end causes a visible jump.
    updatingGeometry = true
    updateBottomInset()
    updatingGeometry = false
    updateVisible()
  }
  private func activePages() -> Set<Int> {
    guard let s = start, let e = end else { return [] }
    return Set(pages.filter { $0 >= min(s.page,e.page) && $0 <= max(s.page,e.page) })
  }
  private func storedRects(_ annotation: [String: Any], _ n: Int) -> [CGRect] {
    guard let map = annotation["rectsBySelectionId"] as? [String: [[String: Any]]], let f = frames[n] else { return [] }
    return (map["page-\(n)"] ?? []).map { value in
      let r = pdfRect(value)
      if annotation["overlayRectType"] as? String == "percent" { return CGRect(x:r.minX*f.width/100,y:r.minY*f.height/100,width:r.width*f.width/100,height:r.height*f.height/100) }
      return r
    }
  }
  private func updateAnnotations() {
    annotationLayers.forEach { $0.removeFromSuperlayer() }; annotationLayers = []
    for a in annotations {
      let path = UIBezierPath()
      for n in pageViews.keys {
        guard let f = frames[n] else { continue }
        for r in storedRects(a,n) {
          let clipped = r.offsetBy(dx:f.minX,dy:f.minY).intersection(slots[n] ?? .zero)
          if !clipped.isNull { path.append(UIBezierPath(rect:clipped)) }
        }
      }
      let layer = CAShapeLayer(); layer.path = path.cgPath
      let style = a["markerStyle"] as? [String: String]
      layer.fillColor = parseColor(style?["backgroundColor"] ?? "#ffc107").withAlphaComponent(0.35).cgColor
      content.layer.insertSublayer(layer,below:overlay); annotationLayers.append(layer)
    }
  }
  private func setTool(_ value: String) {
    tool = value
    cancelRectangle(); cancelInk()
    if value != "none" { cancelSelection() }
  }
  private func cancelRectangle() {
    drawingPage = nil; drawingOrigin = nil
    rectPreview.path = nil; rectPreview.isHidden = true
    scroll.isScrollEnabled = true
  }
  private func cancelInk() {
    strokePage = nil; strokePoints = []
    inkPreview.path = nil; inkPreview.isHidden = true
    scroll.isScrollEnabled = true
  }
  /// The single scale-one conversion used by both tools: viewport point →
  /// scroll content point, then page-local by removing the page frame origin.
  private func contentPoint(_ g: UIGestureRecognizer) -> CGPoint {
    viewportGeometry.contentPoint(at: g.location(in: self))
  }
  private func pageLocal(_ point: CGPoint, page n: Int) -> CGPoint? {
    guard let f = frames[n] else { return nil }
    return CGPoint(x: min(max(0,point.x-f.minX),f.width), y: min(max(0,point.y-f.minY),f.height))
  }
  private func rectBetween(_ a: CGPoint, _ b: CGPoint) -> CGRect {
    CGRect(x:min(a.x,b.x), y:min(a.y,b.y), width:abs(b.x-a.x), height:abs(b.y-a.y))
  }
  private func emitRect(_ phase: String, page n: Int, rect: CGRect) {
    emit(["type":"rect","pageNumber":n,"rect":jsonRect(rect),"phase":phase,"geometryRevision":revision])
  }
  /** One-finger rectangle gesture. Never touches layout, zoom or navigation code. */
  @objc private func drawRectangle(_ g: UIPanGestureRecognizer) {
    if g.numberOfTouches > 1 { cancelRectangle(); return }
    guard tool == "rectangle" else { return }
    let point = contentPoint(g)
    if g.state == .began {
      guard let n = pages.first(where: { slots[$0]?.contains(point) == true }),
            let local = pageLocal(point, page: n), let f = frames[n] else { return }
      drawingPage = n; drawingOrigin = local
      cancelSelection(); scroll.isScrollEnabled = false
      let origin = CGPoint(x: local.x + f.minX, y: local.y + f.minY)
      rectPreview.path = UIBezierPath(rect: rectBetween(origin, origin)).cgPath
      rectPreview.isHidden = false
      return
    }
    guard let n = drawingPage, let origin = drawingOrigin, let local = pageLocal(point, page: n), let f = frames[n] else {
      cancelRectangle(); return
    }
    let rect = rectBetween(origin, local)
    switch g.state {
    case .changed:
      let origin = CGPoint(x: rect.minX + f.minX, y: rect.minY + f.minY)
      rectPreview.path = UIBezierPath(rect: rectBetween(origin, CGPoint(x: rect.maxX + f.minX, y: rect.maxY + f.minY))).cgPath
      rectPreview.isHidden = false
      emitRect("preview", page:n, rect:rect)
    case .ended:
      // Persisted rects are page-local scale-one px; the host validates again.
      if rect.width >= 2, rect.height >= 2 { emitRect("commit", page:n, rect:rect) }
      else { emitRect("cancel", page:n, rect:rect) }
      cancelRectangle()
    default:
      emitRect("cancel", page:n, rect:rect); cancelRectangle()
    }
  }
  /** Freehand gesture: collects page-local scale-one points, one stroke per touch. */
  @objc private func drawInk(_ g: UIPanGestureRecognizer) {
    if g.numberOfTouches > 1 { cancelInk(); return }
    guard tool == "draw" else { return }
    let point = contentPoint(g)
    if g.state == .began {
      guard let n = pages.first(where: { slots[$0]?.contains(point) == true }),
            let local = pageLocal(point, page: n) else { return }
      strokePage = n; strokePoints = [local]
      cancelSelection(); scroll.isScrollEnabled = false
      updateInkPreview()
      return
    }
    guard let n = strokePage else { return }
    if g.state == .changed {
      if let local = pageLocal(point, page: n) {
        let last = strokePoints.last
        if last == nil || hypot(local.x-last!.x,local.y-last!.y) >= 0.5 { strokePoints.append(local) }
      }
      updateInkPreview()
      return
    }
    if g.state == .ended, let local = pageLocal(point, page: n) {
      let last = strokePoints.last
      if last == nil || hypot(local.x-last!.x,local.y-last!.y) >= 0.5 { strokePoints.append(local) }
    }
    if g.state == .ended, strokePoints.count >= 2 {
      emit(["type":"stroke","pageNumber":n,"points":strokePoints.map { jsonPoint($0) },
            "phase":"commit","geometryRevision":revision])
    } else {
      emit(["type":"stroke","pageNumber":n,"points":[],"phase":"cancel","geometryRevision":revision])
    }
    cancelInk()
  }
  private func updateInkPreview() {
    guard let n = strokePage, let f = frames[n], strokePoints.count > 0 else {
      inkPreview.path = nil; inkPreview.isHidden = true; return
    }
    let path = UIBezierPath()
    for (index, point) in strokePoints.enumerated() {
      let target = CGPoint(x: point.x + f.minX, y: point.y + f.minY)
      if index == 0 { path.move(to:target) } else { path.addLine(to:target) }
    }
    inkPreview.path = path.cgPath
    inkPreview.lineWidth = inkWidth
    inkPreview.strokeColor = inkColor.cgColor
    inkPreview.isHidden = false
  }
  private func updateStrokes() {
    strokeLayers.forEach { $0.removeFromSuperlayer() }; strokeLayers = []
    for value in strokes {
      guard let n = value["pageNumber"] as? Int, let f = frames[n], let slot = slots[n],
            let raw = value["points"] as? [[String: Any]], raw.count >= 2 else { continue }
      let path = UIBezierPath()
      for (index, point) in raw.enumerated() {
        let target = CGPoint(x:(point["x"] as? Double ?? 0)+f.minX,
                             y:(point["y"] as? Double ?? 0)+f.minY)
        if index == 0 { path.move(to:target) } else { path.addLine(to:target) }
      }
      if value["closed"] as? Bool == true { path.close() }
      let layer = CAShapeLayer()
      layer.path = path.cgPath; layer.fillColor = UIColor.clear.cgColor
      layer.strokeColor = parseColor(value["color"] as? String ?? "#e5484d").cgColor
      layer.lineWidth = CGFloat(value["width"] as? Double ?? 3)
      layer.lineCap = .round; layer.lineJoin = .round
      let mask = CAShapeLayer(); mask.path = UIBezierPath(rect:slot).cgPath
      layer.mask = mask
      content.layer.insertSublayer(layer,below:overlay); strokeLayers.append(layer)
    }
  }
  private func updateRects() {
    let path = UIBezierPath()
    for value in rects {
      guard let n = value["pageNumber"] as? Int ?? (value["selectionId"] as? String).flatMap({ Int($0.dropFirst(5)) }),
            let f = frames[n], let slot = slots[n] else { continue }
      var r = pdfRect(value["rect"])
      if value["overlayRectType"] as? String == "percent" {
        r = CGRect(x:r.minX*f.width/100,y:r.minY*f.height/100,width:r.width*f.width/100,height:r.height*f.height/100)
      }
      let clipped = r.offsetBy(dx:f.minX,dy:f.minY).intersection(slot)
      if !clipped.isNull { path.append(UIBezierPath(rect:clipped)) }
    }
    rectOverlay.path = path.cgPath
  }
  private func boundaryPoint(_ e: PdfEndpoint) -> CGRect? {
    guard let f = frames[e.page], let b = text[e.page]?.boundaries.first(where: { $0.offset == e.offset }) else { return nil }
    return b.rect.offsetBy(dx:f.minX,dy:f.minY)
  }
  private func hit(_ point: CGPoint) -> PdfEndpoint? {
    let p = convert(point,to:content)
    guard let n = pages.first(where: { slots[$0]?.contains(p) == true }) else {
      logDiagnostic("ReaderPdf hit miss reason=outside-slot selfPoint=\(point) contentPoint=\(p)")
      return nil
    }
    guard let f = frames[n], let mapping = text[n] else {
      logDiagnostic("ReaderPdf hit miss page=\(n) reason=canonical-not-ready textPages=\(text.keys.sorted())")
      return nil
    }
    let local = CGPoint(x:p.x-f.minX,y:p.y-f.minY)
    logDiagnostic("ReaderPdf hit page=\(n) local=\(local) canonicalReady=1 utf16=\(mapping.text.utf16.count) boundaries=\(mapping.boundaries.count) glyphs=\(mapping.glyphs.count)")
    // Only actual line bounds can hit; never add a handle/finger compensation.
    let candidates = mapping.boundaries.filter { $0.rect.minY <= local.y && $0.rect.maxY >= local.y }
    if let b = candidates.min(by: { abs($0.rect.minX-local.x) < abs($1.rect.minX-local.x) }) {
      logDiagnostic("ReaderPdf hit boundary page=\(n) offset=\(b.offset)")
      return PdfEndpoint(page:n,offset:b.offset)
    }
    // OCR providers may return a box without reliable per-character width.
    // Keep the canonical glyph as a hit target and resolve its start boundary;
    // this preserves long-press selection even when boundary rectangles are
    // degenerate, while the stored canonical text remains the source of truth.
    guard let glyph = mapping.glyphs.first(where: { $0.rect.minY <= local.y && $0.rect.maxY >= local.y }) else {
      logDiagnostic("ReaderPdf hit miss page=\(n) reason=no-boundary-or-glyph local=\(local)")
      return nil
    }
    logDiagnostic("ReaderPdf hit glyph page=\(n) offset=\(glyph.start)")
    return PdfEndpoint(page:n,offset:glyph.start)
  }
  private func updateSelection() {
    let path = UIBezierPath()
    if let a = start, let b = end {
      let low = min(a,b), high = max(a,b)
      for n in activePages() {
        guard let f = frames[n], let p = text[n] else { continue }
        let from = n == low.page ? low.offset : 0, to = n == high.page ? high.offset : p.text.utf16.count
        for g in p.glyphs where g.end > from && g.start < to {
          let r = g.rect.offsetBy(dx:f.minX,dy:f.minY).intersection(slots[n] ?? .zero)
          if !r.isNull { path.append(UIBezierPath(rect:r)) }
        }
      }
    }
    CATransaction.begin(); CATransaction.setDisableActions(true)
    overlay.path = path.cgPath; overlay.fillColor = color.withAlphaComponent(0.35).cgColor
    for (endpoint, layer) in [(start,startHandle),(end,endHandle)] {
      if let e = endpoint, let r = boundaryPoint(e) {
        let size = CGFloat(configuration["handleSize"] ?? 0) / max(scroll.zoomScale,0.01)
        layer.path = UIBezierPath(ovalIn:CGRect(x:r.minX-size/2,y:r.maxY,width:size,height:size)).cgPath
      } else { layer.path = nil }
      layer.fillColor = color.cgColor
    }
    CATransaction.commit()
  }
  override func gestureRecognizerShouldBegin(_ recognizer: UIGestureRecognizer) -> Bool {
    // A drawing tool owns single-finger input; read-only mode keeps every
    // existing gesture unchanged.
    if recognizer === rectPan { return tool == "rectangle" }
    if recognizer === inkPan { return tool == "draw" }
    if tool != "none" { return false }
    if recognizer === drag {
      let point = recognizer.location(in:content)
      let radius = CGFloat(configuration["hitSize"] ?? 0)/2/max(scroll.zoomScale,0.01)
      return [start,end].compactMap { $0 }.contains { e in
        guard let r = boundaryPoint(e) else { return false }
        return hypot(point.x-r.minX,point.y-r.maxY-(CGFloat(configuration["handleSize"] ?? 0)/2/scroll.zoomScale)) <= radius
      }
    }
    return true
  }
  @objc private func longPress(_ g: UILongPressGestureRecognizer) {
    if g.numberOfTouches > 1 { cancelSelection(); return }
    if g.state == .began {
      let point = g.location(in:self)
      logDiagnostic("ReaderPdf longPress began point=\(point) contentPoint=\(convert(point,to:content))")
    }
    if g.state == .began, let e = hit(g.location(in:self)), let p = text[e.page], !p.text.isEmpty {
      beforeDrag = (start,end); beforeRangeId = activeRangeId; activeRangeId = nil
      // NSString is UTF-16, exactly the public canonical coordinate system.
      let string = p.text as NSString
      var lo = min(e.offset,max(0,string.length-1)), hi = min(lo+1,string.length)
      while lo > 0 && !CharacterSet.whitespacesAndNewlines.contains(UnicodeScalar(string.character(at:lo-1)) ?? UnicodeScalar(32)!) { lo -= 1 }
      while hi < string.length && !CharacterSet.whitespacesAndNewlines.contains(UnicodeScalar(string.character(at:hi)) ?? UnicodeScalar(32)!) { hi += 1 }
      start = PdfEndpoint(page:e.page,offset:lo); end = PdfEndpoint(page:e.page,offset:hi)
      fixed = start; scroll.isScrollEnabled = false
      activeTouch = (g as? ReaderSelectionHold)?.inputType == .direct
      pointer = g.location(in:self); updateSelection(); sendSelection("preview")
    } else if g.state == .began {
      logDiagnostic("ReaderPdf longPress no-selection canonicalPages=\(text.keys.sorted())")
    } else if g.state == .changed { move(g.location(in:self)) }
    else if g.state == .ended { finish(g.location(in:self)) }
    else if g.state == .cancelled || g.state == .failed { cancelSelection() }
  }
  @objc private func dragSelection(_ g: UIPanGestureRecognizer) {
    if g.numberOfTouches > 1 { cancelSelection(); return }
    if g.state == .began {
      beforeDrag = (start,end); beforeRangeId = activeRangeId; let point = g.location(in:content)
      guard let s = start, let e = end, let a = boundaryPoint(s), let b = boundaryPoint(e) else { return }
      fixed = abs(point.x-a.minX)+abs(point.y-a.maxY) < abs(point.x-b.minX)+abs(point.y-b.maxY) ? e : s
      scroll.isScrollEnabled = false; activeTouch = (g as? ReaderSelectionPan)?.inputType == .direct
    }
    if g.state == .began || g.state == .changed { move(g.location(in:self)) }
    else if g.state == .ended { finish(g.location(in:self)) }
    else if g.state == .cancelled || g.state == .failed { cancelSelection() }
  }
  private func move(_ point: CGPoint) {
    guard let f = fixed else { return }; pointer = point
    if let hit = hit(point), hit != f { start = min(f,hit); end = max(f,hit) }
    updateSelection(); updateLens(point); sendSelection("preview")
    if timer == nil { let link = CADisplayLink(target:self,selector:#selector(autoScroll)); timer = link; link.add(to:.main,forMode:.common) }
  }
  @objc private func autoScroll() {
    guard let p = pointer, fixed != nil else { timer?.invalidate(); timer = nil; return }
    let zone: CGFloat = 64
    let distance = p.y < zone ? p.y-zone : p.y > bounds.height-zone ? p.y-(bounds.height-zone) : 0
    let delta = (distance < 0 ? -1.0 : 1.0) * pow(min(1,abs(distance)/zone),2) * 14
    let y = viewportGeometry.clampedOffset(CGPoint(x: scroll.contentOffset.x, y: scroll.contentOffset.y+delta)).y
    if y != scroll.contentOffset.y { scroll.contentOffset.y = y; move(p) }
  }
  private func finish(_ point: CGPoint) {
    move(point); timer?.invalidate(); timer = nil; pointer = nil; fixed = nil; beforeDrag = nil
    scroll.isScrollEnabled = true; lens.isHidden = true; updateVisible(); sendSelection("end")
  }
  @objc private func cancelSelection() { stopSelection(notify:true) }
  private func stopSelection(notify: Bool) {
    if let previous = beforeDrag { start = previous.0; end = previous.1; activeRangeId = beforeRangeId }
    beforeDrag = nil; fixed = nil; pointer = nil; timer?.invalidate(); timer = nil
    lens.isHidden = true; scroll.isScrollEnabled = true; updateSelection(); if notify { emit(["type":"cancelled"]) }
  }
  private func sendSelection(_ phase: String) {
    guard let s = start, let e = end, s != e, let r = boundaryPoint(e) else { return }
    let anchor = contentToViewport(r)
    var event: [String: Any] = ["type":"selection","start":s.json,"end":e.json,"phase":phase,"geometryRevision":revision,"anchor":jsonRect(anchor)]
    if let id = activeRangeId { event["rangeId"] = id }
    emit(event)
  }
  private func updateLens(_ point: CGPoint) {
    guard activeTouch, let radius = configuration["lensRadius"], let distance = configuration["lensDistance"], let scale = configuration["magnification"] else { lens.isHidden = true; return }
    let safe = bounds.inset(by:safeAreaInsets), size = CGFloat(radius*2)
    var y = point.y-CGFloat(distance)
    if y-CGFloat(radius) < safe.minY { y = point.y+CGFloat(distance) }
    let x = max(safe.minX+CGFloat(radius),min(safe.maxX-CGFloat(radius),point.x))
    y = max(safe.minY+CGFloat(radius),min(safe.maxY-CGFloat(radius),y))
    lens.frame = CGRect(x:x-CGFloat(radius),y:y-CGFloat(radius),width:size,height:size)
    lens.layer.cornerRadius = CGFloat(radius); lens.isHidden = false
    lens.textures = pageViews.keys.compactMap { n in
      guard let image = textTextures.object(forKey:NSNumber(value:n)), let f = frames[n] else { return nil }
      return (image, contentToViewport(f))
    }
    lens.sample = point; lens.magnification = CGFloat(scale); lens.color = color
    lens.markerWidth = CGFloat(configuration["markerWidth"] ?? 0)
    lens.marker = hit(point).flatMap { boundaryPoint($0) }.map { contentToViewport($0) }
    lens.setNeedsDisplay()
  }
  @objc private func tapPage(_ g: UITapGestureRecognizer) {
    guard let doc = document else { return }
    let point = g.location(in:content)
    guard let n = pages.first(where: { slots[$0]?.contains(point) == true }), let frame = frames[n], let page = doc.page(at:n-1) else { return }
    let transform = page.transform(for:.cropBox)
    let visual = CGPoint(x:point.x-frame.minX,y:frame.height-(point.y-frame.minY))
    let user = visual.applying(transform.inverted())
    for a in annotations.reversed() {
      if let id = a["id"] as? String, storedRects(a,n).contains(where: { $0.offsetBy(dx:frame.minX,dy:frame.minY).contains(point) }) {
        emit(["type":"activate","rangeId":id]); return
      }
    }
    guard let annotation = page.annotation(at:user) else { return }
    if let action = annotation.action as? PDFActionGoTo {
      guard let targetPage = action.destination.page else { return }
      let target = doc.index(for:targetPage)+1
      if let slot = slots[target] { navigate(to: slot.minY) }
    } else if let action = annotation.action as? PDFActionURL, let url = action.url,
              ["https","http"].contains(url.scheme?.lowercased() ?? "") { emit(["type":"link","url":url.absoluteString]) }
  }
  private func preview(_ page: PDFPage, _ number: Int, _ width: Double, _ request: String) {
    let token = sourceEpoch, key = "\(number):\(width)" as NSString
    let destination = FileManager.default.temporaryDirectory.appendingPathComponent("reader-pdf-\(UUID().uuidString).png")
    previewQueue.addOperation { [weak self] in
      guard let self = self else { return }
      let size = self.visualSize(page)
      let image = self.previewCache.object(forKey:key) ?? page.thumbnail(of:CGSize(width:width,height:width*size.height/size.width),for:.cropBox)
      guard let data = image.pngData() else { DispatchQueue.main.async { self.error("RENDER_FAILED",request) }; return }
      do { try data.write(to:destination) } catch { DispatchQueue.main.async { self.error("RENDER_FAILED",request) }; return }
      DispatchQueue.main.async {
        guard token == self.sourceEpoch, !self.closing else { try? FileManager.default.removeItem(at:destination); return }
        self.ownedPreviews.insert(destination); self.previewOrder.append(destination)
        while self.previewOrder.count > 24 {
          let old = self.previewOrder.removeFirst(); self.ownedPreviews.remove(old); try? FileManager.default.removeItem(at:old)
        }
        self.previewCache.setObject(image,forKey:key,cost:Int(image.size.width*image.size.height*image.scale*image.scale*4))
        self.emit(["type":"complete","requestId":request,"uri":destination.absoluteString])
      }
    }
  }
  @objc private func memoryWarning() { previewCache.removeAllObjects(); textTextures.removeAllObjects(); updateVisible() }
}

/** Isolated canonical text rendering: no PDF/highlight/handle snapshots. */
final class TextOnlyLens: UIView {
  var textures: [(UIImage, CGRect)] = []
  var sample = CGPoint.zero
  var marker: CGRect?
  var magnification: CGFloat = 1
  var color = UIColor.systemYellow
  var markerWidth: CGFloat = 0
  override init(frame: CGRect) { super.init(frame:frame); backgroundColor = .white; clipsToBounds = true; isUserInteractionEnabled = false; layer.borderWidth = 1; layer.borderColor = UIColor.gray.cgColor }
  required init?(coder: NSCoder) { fatalError("init(coder:) has not been implemented") }
  override func draw(_ rect: CGRect) {
    guard let c = UIGraphicsGetCurrentContext() else { return }
    c.translateBy(x:bounds.midX,y:bounds.midY); c.scaleBy(x:magnification,y:magnification); c.translateBy(x:-sample.x,y:-sample.y)
    for (image,box) in textures where !box.isEmpty { image.draw(in:box) }
    if let box = marker { c.setFillColor(color.cgColor); c.fill(CGRect(x:box.minX,y:box.minY,width:markerWidth/magnification,height:box.height)) }
  }
}
private func parseColor(_ value: String) -> UIColor {
  let hex = value.replacingOccurrences(of:"#",with:"")
  if hex.count == 6, let n = UInt32(hex,radix:16) { return UIColor(red:CGFloat((n>>16)&255)/255,green:CGFloat((n>>8)&255)/255,blue:CGFloat(n&255)/255,alpha:1) }
  let channels = value.replacingOccurrences(of:"rgba(",with:"").replacingOccurrences(of:"rgb(",with:"").replacingOccurrences(of:")",with:"").split(separator:",").compactMap { Double($0.trimmingCharacters(in:.whitespaces)) }
  if channels.count >= 3 { return UIColor(red:CGFloat(channels[0]/255),green:CGFloat(channels[1]/255),blue:CGFloat(channels[2]/255),alpha:1) }
  return .systemYellow
}

final class ReaderSelectionPan: UIPanGestureRecognizer {
  var inputType: UITouch.TouchType?
  var onAdditionalTouch: (() -> Void)?
  override func touchesBegan(_ touches: Set<UITouch>, with event: UIEvent) {
    if (event.allTouches?.count ?? 0) > 1 { onAdditionalTouch?() }
    inputType = touches.first?.type
    super.touchesBegan(touches,with:event)
  }
}
final class ReaderSelectionHold: UILongPressGestureRecognizer {
  var inputType: UITouch.TouchType?
  var onAdditionalTouch: (() -> Void)?
  override func touchesBegan(_ touches: Set<UITouch>, with event: UIEvent) {
    if (event.allTouches?.count ?? 0) > 1 { onAdditionalTouch?() }
    inputType = touches.first?.type
    super.touchesBegan(touches,with:event)
  }
}
