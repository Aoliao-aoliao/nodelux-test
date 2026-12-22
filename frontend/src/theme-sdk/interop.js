// 共享库（站点前台也在用的 UMD 小库）在 SDK 里的接法：第一次用到时才执行，拿到它的 module.exports。
export function lazyModule(factory) {
  let mod = null;
  return () => {
    if (!mod) {
      mod = {
        exports: {},
      };
      factory(mod.exports, mod);
    }
    return mod.exports;
  };
}

// 把 module.exports 包成 ES 模块的样子：整体放在 default 上，自有属性也平铺一份
export function asModule(exports) {
  const out = exports != null ? Object.create(Object.getPrototypeOf(exports)) : {};
  if (!exports || !exports.__esModule) {
    Object.defineProperty(out, "default", {
      value: exports,
      enumerable: true,
    });
  }
  if ((exports && typeof exports === "object") || typeof exports === "function") {
    for (const key of Object.getOwnPropertyNames(exports)) {
      if (!Object.prototype.hasOwnProperty.call(out, key)) {
        const desc = Object.getOwnPropertyDescriptor(exports, key);
        Object.defineProperty(out, key, {
          get: () => exports[key],
          enumerable: !desc || desc.enumerable,
        });
      }
    }
  }
  return out;
}

// 类实例字段（和 class 字段语义一样：可枚举、可写、可配置）
export function defineField(obj, key, value) {
  const name = typeof key !== "symbol" ? `${key}` : key;
  if (name in obj) {
    return Object.defineProperty(obj, name, {
      enumerable: true,
      configurable: true,
      writable: true,
      value,
    });
  }
  obj[name] = value;
  return value;
}
