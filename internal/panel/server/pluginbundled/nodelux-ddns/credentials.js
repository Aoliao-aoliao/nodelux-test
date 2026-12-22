"use strict";

// Cloudflare Token 只经 ctx.secrets 加密保存；页面与接口只看得到末 4 位
function createCredentialStore(secrets) {
  return {
    status: async (name) => (await secrets.status(name)) || { configured: false, last4: null },
    reveal: (name) => secrets.get(name),
    save: (name, value) => secrets.set(name, value),
    clear: (name) => secrets.delete(name)
  };
}

module.exports = { createCredentialStore };
