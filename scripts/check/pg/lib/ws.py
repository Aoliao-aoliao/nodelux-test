"""测试共用：带 Cookie 的 WebSocket（像浏览器一样发 Origin）、网页终端。"""
import ssl, time, websocket


class WS:
    def __init__(s, pan, path, origin=None, base=None):
        base = base or pan.b
        ck = "; ".join(f"{c.name}={c.value}" for c in pan.cj)
        s.err = ""
        try:
            s.c = websocket.create_connection(base.replace("http", "ws", 1) + path, origin=origin or base, cookie=ck or None, timeout=15, sslopt={"cert_reqs": ssl.CERT_NONE})
        except Exception as e:
            s.c, s.err = None, str(e)[:300]

    def frames(s, sec):
        n, end = 0, time.time() + sec
        while s.c and time.time() < end:
            try:
                s.c.settimeout(max(.2, end - time.time())); d = s.c.recv(); n += bool(d)
                if not d and not s.c.connected:
                    break
            except websocket.WebSocketTimeoutException:
                break
            except Exception as e:
                s.err = str(e)[:200]; break
        return n

    def alive(s):
        try:
            s.c.ping(); s.c.settimeout(5); s.c.recv(); return True
        except websocket.WebSocketTimeoutException:
            return True
        except Exception as e:
            s.err = str(e)[:200]; return False


class Term(WS):
    """网页终端：先交一次性密码再打开，敲的命令有输出才算真的通了（said）。节点的 SSH 是 sshd.sh 起的那个。"""

    def __init__(s, pan, sid):
        s.auth = pan.post(f"/api/admin/v1/ai/webssh/servers/{sid}/session-ssh", {"ssh": {"host": "127.0.0.1", "port": 2222, "username": "term", "password": "term-pw-1"}, "ttlSec": 1800})
        super().__init__(pan, f"/api/admin/v1/ai/webssh/servers/{sid}/ws?cols=80&rows=24"); s.text = ""
        s.said = s.until("$", 25) and s.run(3)

    def until(s, word, sec):
        end = time.time() + sec
        while s.c and time.time() < end:
            if word in s.text:
                return True
            try:
                s.c.settimeout(max(.2, end - time.time())); d = s.c.recv()
                s.text += d if isinstance(d, str) else d.decode("utf-8", "replace")
                if not d and not s.c.connected:
                    s.err = s.err or "对方关掉了"; break
            except websocket.WebSocketTimeoutException:
                break
            except Exception as e:
                s.err = str(e)[:200]; break
        return word in s.text

    def run(s, k, sec=10):
        """敲一条算术命令，等到算出来的结果。"""
        s.text = ""
        try:
            s.c.send(f"echo TERM-$(({k}+4))-ok\n")
        except Exception as e:
            s.err = str(e)[:200]; return False
        return s.until(f"TERM-{k + 4}-ok", sec)
