// 让系统的鼠标动起来，坐标是整个屏幕上的。用法：
//   mac-mouse move x y    mac-mouse tap x y    mac-mouse drag x1 y1 x2 y2 按下后停多久 松手前停多久（毫秒）
//   mac-mouse win Simulator   打印这个程序的窗口：左 上 宽 高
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
if !CGPreflightPostEventAccess() { print("系统没给动鼠标的权限") }
for d in [4.0, 2.0, 0.0] { post(.mouseMoved, a[0] + d, a[1]); rest(60) }
if s[1] == "tap" { rest(150); post(.leftMouseDown, a[0], a[1]); rest(70); post(.leftMouseUp, a[0], a[1]) }
if s[1] == "drag" {
  rest(400); post(.leftMouseDown, a[0], a[1]); rest(a[4])
  for i in 1...40 { let k = Double(i) / 40; post(.leftMouseDragged, a[0] + (a[2] - a[0]) * k, a[1] + (a[3] - a[1]) * k); rest(15) }
  rest(a[5]); post(.leftMouseUp, a[2], a[3])
}
