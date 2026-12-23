// 旧浏览器：先补上页面要用、它却没有的几个小功能；实在太旧的提示升级，免得人对着空白页不知道怎么回事。
// 这个文件原样给浏览器，只用最老的写法（没有箭头函数、let、模板字符串），不然旧浏览器连提示都显示不出来。
(function () {
  "use strict";
  function add(target, name, fn) {
    if (target && !target[name]) {
      Object.defineProperty(target, name, { value: fn, writable: true, configurable: true });
    }
  }
  function at(n) {
    n = Number(n) || 0;
    n = n < 0 ? Math.ceil(n) + this.length : Math.floor(n);
    return this[n];
  }
  add(Array.prototype, "at", at);
  add(String.prototype, "at", at);
  add(Object, "hasOwn", function (o, k) {
    return Object.prototype.hasOwnProperty.call(o, k);
  });
  add(window.AbortSignal && AbortSignal.prototype, "throwIfAborted", function () {
    if (this.aborted) {
      throw this.reason || new DOMException("Aborted", "AbortError");
    }
  });
  // 画不了圆角就画方角
  add(window.CanvasRenderingContext2D && CanvasRenderingContext2D.prototype, "roundRect", function (x, y, w, h) {
    this.rect(x, y, w, h);
  });

  // iPhone 点进字号小于 16 像素的输入框会把整个页面放大，填完还得自己缩回来。加上这一句就不放大，两根手指照样能缩放；
  // 安卓上会连手动缩放一起关掉，所以只给 iPhone、iPad 加
  var view = document.querySelector('meta[name="viewport"]');
  if (view && (/iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1))) {
    view.setAttribute("content", view.getAttribute("content") + ", maximum-scale=1");
  }

  var KEY = "nlx-old-browser";
  // 颜色靠 color-mix 调；首页列表里长短两种写法靠 :has 二选一。少一样页面就没颜色，或者两种写法叠在一起
  if (window.CSS && CSS.supports && CSS.supports("color", "color-mix(in srgb, red, red)") && CSS.supports("selector(:has(a))")) {
    return;
  }
  function show() {
    try {
      if (sessionStorage.getItem(KEY)) {
        return;
      }
    } catch (e) {}
    var box = document.createElement("div");
    box.setAttribute("role", "alert");
    box.style.cssText =
      "position:fixed;left:0;right:0;bottom:0;z-index:2147483647;padding:12px 16px;background:#7c2d12;color:#fff;font:14px/1.7 sans-serif;text-align:center";
    box.innerHTML =
      "浏览器版本太旧，页面可能显示不全、点不动。请升级：iPhone、iPad、Mac 升级系统（Safari 16.2 以上），Chrome、Edge 111 以上，火狐 121 以上。" +
      ' <button type="button" style="margin-left:8px;padding:2px 12px;border:1px solid #fff;border-radius:6px;background:transparent;color:#fff;font:inherit">知道了</button>';
    box.getElementsByTagName("button")[0].onclick = function () {
      box.parentNode.removeChild(box);
      try {
        sessionStorage.setItem(KEY, "1");
      } catch (e) {}
    };
    document.body.appendChild(box);
  }
  if (document.body) {
    show();
  } else {
    document.addEventListener("DOMContentLoaded", show);
  }
})();
