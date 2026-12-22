"use strict";

// 业务错误：code 给接口 / 工具，message 直接给人看
class DdnsError extends Error {
  constructor(code, message, status) {
    super(message);
    this.code = code;
    this.status = status || 400;
  }
}

module.exports = { DdnsError };
