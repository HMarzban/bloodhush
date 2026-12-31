cask "bloodhush" do
  version "__VERSION__"
  sha256 "__DMG_SHA256__"

  url "https://github.com/__REPO__/releases/download/v#{version}/Bloodhush-macos-arm64.dmg"
  name "Bloodhush"
  desc "Private, 100% on-device voice dictation and transcription powered by TinyASR"
  homepage "https://github.com/__REPO__"

  depends_on arch: :arm64
  depends_on macos: ">= :sequoia"

  app "Bloodhush.app"

  uninstall quit: "app.bloodhush.desktop"

  zap trash: [
    "~/Library/Application Support/app.bloodhush.desktop",
    "~/Library/Caches/app.bloodhush.desktop",
    "~/Library/Preferences/app.bloodhush.desktop.plist",
    "~/Library/Saved Application State/app.bloodhush.desktop.savedState",
    "~/Library/WebKit/app.bloodhush.desktop",
  ]
end
