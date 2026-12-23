"""官方 Python SDK（1.x 和 2.x 都用这一个文件）。从标准输入一行行收指令，从标准输出一行行回结果。

第一行 {"url", "token"} 或 {"url", "oauth": 客户端名}；之后每行 {"op": "list" | "call" | "ping" | "close", ...}。
要在浏览器里授权时输出 {"open": 地址}；1.x 还要从标准输入收一行 {"callback": 跳回来的地址}。
"""
import json
import sys
import time
from contextlib import asynccontextmanager
from importlib.metadata import version
from urllib.parse import parse_qs, urlsplit

import anyio

V2 = version("mcp").startswith("2.")
OAUTH = None


def say(**x):
    print(json.dumps(x, ensure_ascii=False), flush=True)


async def hear():
    line = await anyio.to_thread.run_sync(sys.stdin.readline)
    return json.loads(line) if line.strip() else {"op": "close"}


def why(e):
    """把异常组拆开，取最里面的话。"""
    out = []

    def walk(x):
        if isinstance(x, BaseExceptionGroup):
            for y in x.exceptions:
                walk(y)
        else:
            out.append(f"{type(x).__name__}: {x}")

    walk(e)
    return " / ".join(dict.fromkeys(out))[:900]


@asynccontextmanager
async def connect_v2(cmd):
    from mcp import Client
    from mcp.client.oauth import BearerAuth, BrowserAuth

    async def show(url):
        say(open=url)

    auth = BearerAuth(cmd["token"]) if cmd.get("token") else BrowserAuth(cmd["oauth"], open_url=show)
    async with Client(cmd["url"], auth=auth) as c:
        yield c, {"protocol": c.protocol_version, "server": c.server_info.model_dump(mode="json") if c.server_info else None, "instructions": c.instructions}


@asynccontextmanager
async def connect_v1(cmd):
    import httpx
    from mcp import ClientSession
    from mcp.client.auth import OAuthClientProvider
    from mcp.client.streamable_http import streamable_http_client
    from mcp.shared.auth import OAuthClientMetadata

    class Mem:
        tokens = info = None

        async def get_tokens(self): return self.tokens
        async def set_tokens(self, tokens): self.tokens = tokens
        async def get_client_info(self): return self.info
        async def set_client_info(self, client_info): self.info = client_info

    async def show(url):
        say(open=url)

    async def back():
        q = parse_qs(urlsplit((await hear())["callback"]).query)
        return q["code"][0], q["state"][0]

    global OAUTH
    if not cmd.get("token"):
        OAUTH = OAuthClientProvider(cmd["url"], OAuthClientMetadata(client_name=cmd["oauth"], redirect_uris=["http://localhost:18176/callback"],
                                    grant_types=["authorization_code", "refresh_token"], response_types=["code"]), Mem(), show, back)
    kw = {"auth": OAUTH} if OAUTH else {"headers": {"Authorization": "Bearer " + cmd["token"]}}
    async with httpx.AsyncClient(timeout=httpx.Timeout(30, read=300), **kw) as h:
        async with streamable_http_client(cmd["url"], http_client=h) as (r, w, *_):
            async with ClientSession(r, w) as s:
                i = await s.initialize()
                yield s, {"protocol": i.protocolVersion, "server": i.serverInfo.model_dump(mode="json"), "instructions": i.instructions}


async def main():
    cmd = await hear()
    opened = False
    try:
        async with (connect_v2 if V2 else connect_v1)(cmd) as (s, info):
            opened = True
            say(ok=info)
            while (q := await hear())["op"] != "close":
                try:
                    if q["op"] == "list":
                        r = await s.list_tools()
                        say(ok=[t.model_dump(mode="json", by_alias=True, exclude_none=True) for t in r.tools])
                    elif q["op"] == "expire":  # 1.x 自己记着令牌几点到期，到点才刷新：把它拨到已经到期
                        if OAUTH:
                            OAUTH.context.token_expiry_time = time.time() - 10
                        say(ok=True)
                    elif q["op"] == "ping":
                        await s.send_ping()
                        say(ok=True)
                    else:
                        r = (await s.call_tool(q["name"], q["args"])).model_dump(mode="json", by_alias=True)
                        say(ok={"isError": bool(r.get("isError")), "text": "\n".join(c.get("text") or "" for c in r["content"]), "structured": r.get("structuredContent")})
                except Exception as e:
                    say(err=why(e))
    except BaseException as e:
        say(err=why(e), dead=opened)


anyio.run(main)
