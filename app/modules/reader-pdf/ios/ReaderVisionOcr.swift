import Foundation
import ImageIO
import Vision

enum ReaderVisionOcr {
  static let queue = DispatchQueue(label: "com.hamsternote.reader.vision", qos: .userInitiated)

  private enum Failure: LocalizedError {
    case invalidImage, inputTooLarge, recognitionFailed

    var errorDescription: String? {
      switch self {
      case .invalidImage: return "OCR requires a valid PNG page image."
      case .inputTooLarge: return "OCR page image exceeds the size limit."
      case .recognitionFailed: return "Vision could not recognize this page."
      }
    }
  }

  static func recognize(_ base64: String) throws -> [[String: Any]] {
    let byteLimit = 16 * 1024 * 1024
    guard base64.utf8.count <= (byteLimit + 2) / 3 * 4 else { throw Failure.inputTooLarge }
    guard let data = Data(base64Encoded: base64),
          data.starts(with: [137, 80, 78, 71, 13, 10, 26, 10]),
          let source = CGImageSourceCreateWithData(data as CFData, nil),
          let properties = CGImageSourceCopyPropertiesAtIndex(source, 0, nil) as? [CFString: Any],
          let width = properties[kCGImagePropertyPixelWidth] as? Int, width > 0,
          let height = properties[kCGImagePropertyPixelHeight] as? Int, height > 0
    else { throw Failure.invalidImage }
    guard data.count <= byteLimit, width <= 16_777_216 / height else {
      throw Failure.inputTooLarge
    }
    let orientation = (properties[kCGImagePropertyOrientation] as? UInt32)
      .flatMap(CGImagePropertyOrientation.init(rawValue:)) ?? .up

    let request = VNRecognizeTextRequest()
    request.recognitionLevel = .accurate
    request.usesLanguageCorrection = true
    do {
      let supported = try request.supportedRecognitionLanguages()
      let english = supported.contains("en-US") ? "en-US" : "en"
      request.recognitionLanguages = ["zh-Hans", "zh-Hant", english]
      try VNImageRequestHandler(data: data, orientation: orientation).perform([request])
    } catch {
      throw Failure.recognitionFailed
    }

    // Vision reports boxes in the oriented image, with a lower-left origin.
    return (request.results ?? []).enumerated().compactMap { index, observation in
      guard let text = observation.topCandidates(1).first?.string, !text.isEmpty else { return nil }
      let box = observation.boundingBox
      return [
        "id": "line-\(index)",
        "content": text,
        "polygon": [[box.minX, 1 - box.maxY], [box.maxX, 1 - box.maxY],
                    [box.maxX, 1 - box.minY], [box.minX, 1 - box.minY]]
      ]
    }
  }
}
