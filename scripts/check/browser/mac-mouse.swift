// 让系统的鼠标动起来，坐标是整个屏幕上的。用法：
//   mac-mouse move x y    mac-mouse tap x y    mac-mouse drag x1 y1 x2 y2 按下后停多久 松手前停多久（毫秒）
//   mac-mouse win Simulator   打印这个程序的窗口：左 上 宽 高
//   mac-mouse type 文字   用键盘打字（小写字母、数字、空格、减号、点、斜杠，\n 是回车）    mac-mouse key 键码 cmd shift   按一个键，后面是一起按住的键
import CoreGraphics
import Foundation
let s = CommandLine.arguments, a = s.dropFirst(2).compactMap { Double($0) }
func post(_ t: CGEventType, _ x: Double, _ y: Double) {
  let e = CGEvent(mouseEventSource: nil, mouseType: t, mouseCursorPosition: CGPoint(x: x, y: y), mouseButton: .left)!
  e.setIntegerValueField(.mouseEventClickState, value: 1)
  e.post(tap: .cghidEventTap)
}
func rest(_ ms: Double) { usleep(UInt32(ms * 1000)) }
if s[1] == "win" {
  for w in CGWindowListCopyWindowInfo([.optionOnScreenOnly, .excludeDesktopElements], kCGNullWindowID) as? [[String: Any]] ?? [] where w[kCGWindowOwnerName as String] as? String == s[2] {
    if let b = w[kCGWindowBounds as String] as? [String: Double], b["Height"]! > 200 { print(b["X"]!, b["Y"]!, b["Width"]!, b["Height"]!) }
  }
  exit(0)
}
func press(_ code: Int, _ mods: [String]) {
  for down in [true, false] {
    let e = CGEvent(keyboardEventSource: nil, virtualKey: CGKeyCode(code), keyDown: down)!
    e.flags = mods.reduce(CGEventFlags()) { $0.union($1 == "cmd" ? .maskCommand : .maskShift) }
    e.post(tap: .cghidEventTap); rest(45)
  }
}
let codes: [Character: Int] = ["a": 0, "s": 1, "d": 2, "f": 3, "h": 4, "g": 5, "z": 6, "x": 7, "c": 8, "v": 9, "b": 11, "q": 12, "w": 13, "e": 14, "r": 15, "y": 16, "t": 17, "1": 18, "2": 19, "3": 20, "4": 21, "6": 22, "5": 23, "9": 25, "7": 26, "-": 27, "8": 28, "0": 29, "o": 31, "u": 32, "i": 34, "p": 35, "\n": 36, "l": 37, "j": 38, "k": 40, "/": 44, "n": 45, "m": 46, ".": 47, " ": 49]
if s[1] == "type" { for c in s[2].replacingOccurrences(of: "\\n", with: "\n") { if let k = codes[c] { press(k, []); rest(60) } }; exit(0) }
if s[1] == "key" { press(Int(s[2])!, Array(s.dropFirst(3))); exit(0) }
if !CGPreflightPostEventAccess() { print("系统没给动鼠标的权限") }
for d in [4.0, 2.0, 0.0] { post(.mouseMoved, a[0] + d, a[1]); rest(60) }
if s[1] == "tap" { rest(150); post(.leftMouseDown, a[0], a[1]); rest(70); post(.leftMouseUp, a[0], a[1]) }
if s[1] == "drag" {
  rest(400); post(.leftMouseDown, a[0], a[1]); rest(a[4])
  for i in 1...40 { let k = Double(i) / 40; post(.leftMouseDragged, a[0] + (a[2] - a[0]) * k, a[1] + (a[3] - a[1]) * k); rest(15) }
  rest(a[5]); post(.leftMouseUp, a[2], a[3])
}
