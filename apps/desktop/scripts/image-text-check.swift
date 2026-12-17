import Foundation
import Vision
let data = FileHandle.standardInput.readDataToEndOfFile()
let request = VNRecognizeTextRequest()
request.recognitionLevel = .accurate
request.usesLanguageCorrection = false
request.recognitionLanguages = ["zh-Hans", "en-US"]
request.minimumTextHeight = 0.006
request.usesCPUOnly = true
do {
  try VNImageRequestHandler(data: data).perform([request])
  let lines = (request.results ?? []).compactMap { observation -> [String: Any]? in
    guard let text = observation.topCandidates(1).first else { return nil }
    return ["text": text.string, "confidence": text.confidence]
  }
  let output = try JSONSerialization.data(withJSONObject: lines)
  FileHandle.standardOutput.write(output)
} catch {
  FileHandle.standardError.write(Data("Image text inspection failed".utf8))
  exit(1)
}
