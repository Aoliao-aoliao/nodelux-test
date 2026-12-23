// 让系统的鼠标从一点按住、拖到另一点再松开。用法：mac-drag x1 y1 x2 y2 按下后停多久 松手前停多久（毫秒）；只给两个数就只是移过去
import CoreGraphics
import Foundation
let a = CommandLine.arguments.dropFirst().compactMap { Double($0) }
func post(_ t: CGEventType, _ x: Double, _ y: Double) {
  let e = CGEvent(mouseEventSource: nil, mouseType: t, mouseCursorPosition: CGPoint(x: x, y: y), mouseButton: .left)!
  e.setIntegerValueField(.mouseEventClickState, value: 1)
  e.post(tap: .cghidEventTap)
}
func rest(_ ms: Double) { usleep(UInt32(ms * 1000)) }
if !CGPreflightPostEventAccess() { print("系统没给动鼠标的权限") }
for d in [4.0, 2.0, 0.0] { post(.mouseMoved, a[0] + d, a[1]); rest(60) }
if a.count >= 6 {
  rest(400); post(.leftMouseDown, a[0], a[1]); rest(a[4])
  for i in 1...40 { let k = Double(i) / 40; post(.leftMouseDragged, a[0] + (a[2] - a[0]) * k, a[1] + (a[3] - a[1]) * k); rest(15) }
  rest(a[5]); post(.leftMouseUp, a[2], a[3])
}
