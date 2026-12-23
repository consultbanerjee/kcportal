// Apple Vision OCR for one image (accurate mode, English). Usage: swift vision_ocr.swift page.png
// Prints JSON: [{"text": "...", "confidence": 0.98}, ...] one entry per recognised line, top to bottom. Runs only on a Mac.
import Foundation
import Vision
import AppKit

guard CommandLine.arguments.count > 1, let img = NSImage(contentsOfFile: CommandLine.arguments[1]),
      let cg = img.cgImage(forProposedRect: nil, context: nil, hints: nil) else {
    FileHandle.standardError.write("cannot read image\n".data(using: .utf8)!); exit(1)
}
let req = VNRecognizeTextRequest()
req.recognitionLevel = .accurate
req.recognitionLanguages = ["en-US"]
req.usesLanguageCorrection = false   // no guessing: report what is printed, not what the language model expects
try VNImageRequestHandler(cgImage: cg, options: [:]).perform([req])
var out: [[String: Any]] = []
let obs = (req.results ?? []).sorted { $0.boundingBox.minY > $1.boundingBox.minY }
for o in obs { if let c = o.topCandidates(1).first { out.append(["text": c.string, "confidence": c.confidence]) } }
let data = try JSONSerialization.data(withJSONObject: out, options: [])
print(String(data: data, encoding: .utf8)!)
