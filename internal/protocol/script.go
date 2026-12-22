package protocol

// ScriptRunner 交给 bash -c / sh -c 的一行命令：先把脚本从标准输入整段读进来，再换成空输入执行。
// 脚本里会读标准输入的命令（ssh、ffmpeg、read…）就不会把后面的脚本内容吃掉；没读到结尾标记说明没传完，一行都不执行。
// 里面不能有单引号、反斜杠和换行：经 SSH 执行时整条放在单引号里。
const ScriptRunner = `__nlx=$(cat); case $__nlx in *` + scriptEnd + `) ;; *) exit 125;; esac; exec </dev/null; eval "unset __nlx;${__nlx%` + scriptEnd + `}"`

const scriptEnd = "NLX_SCRIPT_END"

// ScriptInput 配合 ScriptRunner 从标准输入送进去的内容。
func ScriptInput(script string) string { return script + "\n" + scriptEnd }
