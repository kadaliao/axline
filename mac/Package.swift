// swift-tools-version:5.9
import PackageDescription
let package = Package(
  name: "axline-mac",
  platforms: [.macOS(.v13)],
  targets: [.executableTarget(name: "axline-mac", path: "Sources/axline-mac")]
)
