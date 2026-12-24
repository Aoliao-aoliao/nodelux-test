#!/usr/bin/env bash
# 跑一种扫描工具，结果全部打印出来（这里只管跑，逐条核对靠人看）。用法：scan.sh <工具名>
set -u
export PATH="$PATH:$(go env GOPATH)/bin"
go_install(){ go install "$1" >/dev/null 2>&1 || { echo "FAIL 装不上 $1"; exit 1; }; }
case $1 in
  govulncheck)
    go_install golang.org/x/vuln/cmd/govulncheck@latest; rc=0
    for os in linux windows darwin freebsd; do echo "== GOOS=$os"; GOOS=$os govulncheck ./... || rc=1; done
    exit $rc;;
  staticcheck)
    go_install honnef.co/go/tools/cmd/staticcheck@latest
    staticcheck -checks 'all,-ST1000,-ST1003,-ST1005,-ST1016,-ST1020,-ST1021,-ST1022' ./...; exit 0;;
  gosec)
    go_install github.com/securego/gosec/v2/cmd/gosec@latest
    gosec -fmt=json -out=gosec.json -quiet ./... >/dev/null 2>&1
    python3 - <<'PY'
import json, collections, os
d = json.load(open("gosec.json"))
c = collections.Counter(i["rule_id"] + " " + i["details"][:90] for i in d["Issues"])
for k, n in c.most_common(): print(n, k)
print("----")
root = os.getcwd() + "/"
for i in sorted(d["Issues"], key=lambda i: (i["rule_id"], i["file"], i["line"])):
    code = " ".join(l.split(":", 1)[-1].strip() for l in i["code"].splitlines())[:170]
    print(i["rule_id"], i["severity"], i["confidence"], i["file"].replace(root, "") + ":" + i["line"], "|", code)
PY
    exit 0;;
  semgrep)
    pip install -q semgrep >/dev/null 2>&1
    semgrep scan --quiet --metrics=off --json -o semgrep.json --max-target-bytes 3000000 --exclude node_modules --exclude web/dist --exclude web/docs --exclude web/site/files \
      --config p/golang --config p/gosec --config p/security-audit --config p/owasp-top-ten --config p/javascript --config p/typescript --config p/react --config p/secrets --config p/dockerfile --config p/github-actions --config p/xss --config p/command-injection --config p/jwt . 2>semgrep.err
    tail -5 semgrep.err
    python3 - <<'PY'
import json, collections
d = json.load(open("semgrep.json"))
r = d["results"]
c = collections.Counter(x["check_id"].split(".")[-1] for x in r)
for k, n in c.most_common(): print(n, k)
print("----")
for x in sorted(r, key=lambda x: (x["check_id"], x["path"], x["start"]["line"])):
    print(x["extra"]["severity"], x["check_id"].split(".")[-1], f'{x["path"]}:{x["start"]["line"]}', "|", " ".join(x["extra"]["lines"].split())[:170])
print("错误", len(d.get("errors", [])))
PY
    exit 0;;
  npm)
    cd frontend && npm audit --package-lock-only; npm audit --package-lock-only --json | python3 -c 'import json,sys; print(json.load(sys.stdin)["metadata"]["vulnerabilities"])'; exit 0;;
  trivy)
    curl -fsSL https://raw.githubusercontent.com/aquasecurity/trivy/main/contrib/install.sh | sudo sh -s -- -b /usr/local/bin >/dev/null 2>&1
    trivy --version | head -1
    echo "== 仓库文件"; trivy fs --quiet --scanners vuln,misconfig,secret --skip-dirs frontend/node_modules .
    make panel agents >/dev/null 2>&1
    for f in Dockerfile.release Dockerfile; do
      C=$(mktemp -d); cp bin/nodelux-panel deploy/entrypoint.sh "$C/"; cp -r bin/agents "$C/agents"; mkdir -p "$C/data"; touch "$C/data/.keep"
      if [ $f = Dockerfile.release ]; then cp $f "$C/Dockerfile"; docker build -q -t scan:test "$C" >/dev/null || exit 1
      else docker build -q -f Dockerfile -t scan:test . >/dev/null || exit 1; fi
      echo "== 镜像 $f"; trivy image --quiet --scanners vuln,secret scan:test
    done
    exit 0;;
  shellcheck)
    shellcheck --version | sed -n 2p
    shellcheck -S warning install.sh install-native.sh scripts/reset-password.sh deploy/entrypoint.sh scripts/build-images.sh internal/agentinstall/*.sh; exit 0;;
  *) echo "不认识的工具 $1"; exit 2;;
esac
